// Circles of the categories of a cluster, packed around its center, on
// screen: one dot per category, its area in proportion to the category's
// count, the whole cluster's size from its total.
//
// The layout is fixed for a given set of counts, with no search: the
// categories go around a ring in their own order, from the top, clockwise,
// each touching the next, with the largest in the middle if that is smaller;
// small categories fill the gaps between the large ones.
// The same category stays on the same side of its clusters, and a small
// change of the counts moves the dots a little.

/** Radius of a whole cluster, in pixels, from its number of points: 8 for 1, 20 for 100, 32 for 10,000. */
const SIZE = (total) => 8 + 6 * Math.log10(total);

/** Angle, at the center of a ring, between circles `a` and `b` from it that touch. */
function angle(a, b, ra, rb) {
  const cos = (a * a + b * b - (ra + rb) * (ra + rb)) / (2 * a * b);
  return Math.acos(Math.min(1, Math.max(-1, cos)));
}

/**
 * Angles of the circles `ring` of radii `r` around a hole of `hole`, from
 * the first: each one as close as it can be to those before it, not only
 * to the last one (a small circle between two large ones lets them touch).
 * Returns the angle that the ring needs to close, in `angles[ring.length]`.
 */
/** Angles from one circle to those before it, for `turn`. */
let pairs = new Float64Array(16);

function turn(ring, r, hole, angles) {
  if (pairs.length < ring.length) pairs = new Float64Array(2 * ring.length);
  const k = ring.length;
  let need = 0;
  for (let t = 0; t < k; t++) {
    const c = ring[t];
    let at = 0;
    for (let s = 0; s < t; s++) {
      const b = ring[s];
      pairs[s] = angle(hole + r[b], hole + r[c], r[b], r[c]);
      at = Math.max(at, angles[s] + pairs[s]);
    }
    angles[t] = at;
    // Back to the earlier ones, the other way around.
    for (let s = 0; s < t; s++) need = Math.max(need, at - angles[s] + pairs[s]);
  }
  angles[k] = need;
  return need;
}

function sizeOption(options, key, fallback) {
  const v = options?.[key];
  if (v === undefined) return fallback;
  if (typeof v !== 'number' || !(v >= 0) || !Number.isFinite(v)) throw new RangeError(`options.${key} must be a number >= 0`);
  return v;
}

/** On a ring, circles at least this fraction of the largest one; the others fill the gaps. */
const LARGE = 0.4;

/**
 * Smallest distance from the center, along the direction `ux`, `uy`, of a
 * circle of radius `ri` that does not overlap the circles `placed`.
 */
function settle(ux, uy, ri, placed, x, y, r) {
  let d = 0;
  for (let moved = true; moved; ) {
    moved = false;
    for (const j of placed) {
      const reach = ri + r[j];
      const along = ux * x[j] + uy * y[j];
      const across2 = x[j] * x[j] + y[j] * y[j] - along * along;
      if (across2 >= reach * reach) continue;
      const half = Math.sqrt(reach * reach - across2);
      if (d > along - half && d < along + half * (1 - 1e-12)) {
        d = along + half;
        moved = true;
      }
    }
  }
  return d;
}

/**
 * The circles `shown` of radii `r` around the circle `middle` (-1 for
 * none), centered: their positions and extent. The large ones go on a ring
 * in their order, from the top, clockwise; each small one, in the
 * direction of its place between them, as close to the center as it fits.
 */
function layout(shown, r, middle) {
  const k = r.length;
  const [x, y] = [new Float64Array(k), new Float64Array(k)];
  const around = middle < 0 ? shown : shown.filter((c) => c !== middle);
  let largest = 0;
  for (const c of around) largest = Math.max(largest, r[c]);
  const ring = around.filter((c) => r[c] >= LARGE * largest);
  // The smallest hole for which the ring closes: each circle touches the
  // next, and the middle one if any. The angles shrink as the hole grows.
  const angles = new Float64Array(ring.length + 1);
  const FULL = 2 * Math.PI;
  let lo = middle < 0 ? 0 : r[middle];
  let hole = lo;
  let fLo = turn(ring, r, lo, angles) - FULL;
  if (fLo > 0) {
    // A hole as wide as the circles closes any ring; then regula falsi
    // (Illinois), which keeps the root between `lo` and `hi`, to a
    // ten-thousandth of a pixel.
    let hi = lo;
    for (const c of ring) hi += r[c];
    let fHi = turn(ring, r, hi, angles) - FULL;
    while (fHi > 0) {
      [lo, fLo] = [hi, fHi];
      hi *= 2;
      fHi = turn(ring, r, hi, angles) - FULL;
    }
    let side = 0;
    while (hi - lo > 1e-4 && fHi < 0) {
      const mid = Math.min(Math.max((lo * fHi - hi * fLo) / (fHi - fLo), lo + 1e-5), hi - 1e-5);
      const f = turn(ring, r, mid, angles) - FULL;
      if (f > 0) {
        [lo, fLo] = [mid, f];
        if (side === 1) fHi /= 2;
        side = 1;
      } else {
        [hi, fHi] = [mid, f];
        if (side === -1) fLo /= 2;
        side = -1;
      }
    }
    hole = hi;
  }
  // What the ring does not need is shared between its gaps.
  const gap = (FULL - turn(ring, r, hole, angles)) / ring.length;
  const theta = new Float64Array(k);
  const placed = middle < 0 ? [] : [middle];
  for (let t = 0; t < ring.length; t++) {
    const c = ring[t];
    theta[c] = -Math.PI / 2 + angles[t] + t * gap;
    x[c] = (hole + r[c]) * Math.cos(theta[c]);
    y[c] = (hole + r[c]) * Math.sin(theta[c]);
    placed.push(c);
  }
  // The small ones, between the large ones before and after them in order.
  const small = [];
  for (let t = 0; t < around.length; t++) {
    if (r[around[t]] >= LARGE * largest) continue;
    let [before, after, count, rank] = [t, t, 0, 0];
    while (r[around[before]] < LARGE * largest) before = (before + around.length - 1) % around.length;
    while (r[around[after]] < LARGE * largest) after = (after + 1) % around.length;
    for (let s = (before + 1) % around.length; s !== after; s = (s + 1) % around.length) {
      if (s === t) rank = count;
      count++;
    }
    const [a, b] = [theta[around[before]], theta[around[after]]];
    const span = before === after ? FULL : (((b - a) % FULL) + FULL) % FULL;
    theta[around[t]] = a + (span * (rank + 1)) / (count + 1);
    small.push(around[t]);
  }
  small.sort((c, d) => r[d] - r[c] || c - d);
  for (const c of small) {
    const [ux, uy] = [Math.cos(theta[c]), Math.sin(theta[c])];
    const d = settle(ux, uy, r[c], placed, x, y, r);
    [x[c], y[c]] = [d * ux, d * uy];
    placed.push(c);
  }
  // Centered on the box around the circles: uneven rings lean to one side.
  let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const c of shown) {
    left = Math.min(left, x[c] - r[c]);
    right = Math.max(right, x[c] + r[c]);
    top = Math.min(top, y[c] - r[c]);
    bottom = Math.max(bottom, y[c] + r[c]);
  }
  const [cx, cy] = [(left + right) / 2, (top + bottom) / 2];
  let extent = 0;
  for (const c of shown) {
    x[c] -= cx;
    y[c] -= cy;
    extent = Math.max(extent, Math.hypot(x[c], y[c]) + r[c]);
  }
  return { x, y, extent };
}

/**
 * Packs one circle per category of a cluster. `counts[c]` is the number of
 * points of category `c`; those of 0 get no circle.
 *
 * Options: `size(total)`, the radius in pixels of a circle of all the
 * points (default 8 + 6 log10(total)), shared by the categories in
 * proportion to their counts; `minRadius`, the smallest circle (default
 * 2.5 pixels).
 *
 * Returns, for each category, `x`, `y` (pixels from the cluster's center,
 * y down, like screens and MapLibre's offsets) and `r`, its radius (0 for
 * none); and `extent`, the radius of a circle around them all.
 */
export function packCircles(counts, options) {
  if (!counts || typeof counts.length !== 'number') throw new TypeError('counts must be an array of numbers');
  const size = options?.size ?? SIZE;
  if (typeof size !== 'function') throw new TypeError('options.size must be a function');
  const minRadius = sizeOption(options, 'minRadius', 2.5);
  const k = counts.length;
  const out = { x: new Float64Array(k), y: new Float64Array(k), r: new Float64Array(k), extent: 0 };
  let total = 0;
  const shown = [];
  for (let c = 0; c < k; c++) {
    const n = counts[c];
    if (typeof n !== 'number' || !(n >= 0) || !Number.isFinite(n)) throw new RangeError(`counts[${c}] must be a number >= 0`);
    if (n > 0) {
      total += n;
      shown.push(c);
    }
  }
  if (shown.length === 0) return out;
  const whole = size(total);
  if (!(whole >= 0) || !Number.isFinite(whole)) throw new RangeError('options.size must return a number >= 0');
  const { x, y, r } = out;
  for (const c of shown) r[c] = Math.max(minRadius, whole * Math.sqrt(counts[c] / total));
  if (shown.length === 1) {
    out.extent = r[shown[0]];
    return out;
  }

  // A ring of all the circles, or of all but the largest, in the middle:
  // the smaller of the two. Equal circles, from 6, leave room for one.
  const ring = layout(shown, r, -1);
  let best = ring;
  if (shown.length >= 3) {
    let middle = shown[0];
    for (const c of shown) if (r[c] > r[middle]) middle = c;
    const centered = layout(shown, r, middle);
    if (centered.extent <= ring.extent * (1 + 1e-9)) best = centered;
  }
  for (const c of shown) [x[c], y[c]] = [best.x[c], best.y[c]];
  out.extent = best.extent;
  return out;
}

/**
 * The clusters of a view as GeoJSON points, one per category of each
 * cluster, packed by `packCircles`. `counts(i)` gives the counts by
 * category of cluster `i`, usually from its properties.
 *
 * Each feature is at its cluster's center, with the properties `cluster_id`
 * (`i`), `point_count`, `category` (its index in the counts), `count`,
 * `radius` and `offset` ([x, y] in pixels), `extent` (the radius of the
 * whole pack); and for a symbol layer with a circle icon of `iconRadius`
 * pixels (default 32), `iconSize` and `iconOffset`, which MapLibre
 * multiplies by `icon-size`.
 */
export function packFeatures(clusters, counts, options) {
  const n = clusters?.counts?.length;
  if (n === undefined || !clusters.centers) throw new TypeError('clusters must be the result of a clustering method');
  if (typeof counts !== 'function') throw new TypeError('counts must be a function of the cluster');
  const iconRadius = sizeOption(options, 'iconRadius', 32);
  if (iconRadius === 0) throw new RangeError('options.iconRadius must be more than 0');
  const out = [];
  for (let i = 0; i < n; i++) {
    const byCategory = counts(i);
    const pack = packCircles(byCategory, options);
    const coordinates = [clusters.centers[2 * i + 1], clusters.centers[2 * i]];
    for (let c = 0; c < byCategory.length; c++) {
      const radius = pack.r[c];
      if (radius === 0) continue;
      const iconSize = radius / iconRadius;
      out.push({
        type: 'Feature',
        properties: {
          cluster_id: i,
          point_count: clusters.counts[i],
          category: c,
          count: byCategory[c],
          radius,
          offset: [pack.x[c], pack.y[c]],
          extent: pack.extent,
          iconSize,
          iconOffset: [pack.x[c] / iconSize, pack.y[c] / iconSize],
        },
        geometry: { type: 'Point', coordinates },
      });
    }
  }
  return out;
}
