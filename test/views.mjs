// Flat and globe views, against brute force with h3-js: cluster every cell,
// then merge by comparing every pair of clusters.
//
//   node test/views.mjs
import assert from 'node:assert/strict';
import * as h3 from 'h3-js';
import { cellToLatLng, ClusterIndex } from '../src/index.js';

let seed = 7;
const rnd = () => {
  // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const toRad = (d) => d * (Math.PI / 180);
const toVec = (lat, lng) => [Math.cos(toRad(lat)) * Math.cos(toRad(lng)), Math.cos(toRad(lat)) * Math.sin(toRad(lng)), Math.sin(toRad(lat))];
const plus = (a, b) => a.map((x, i) => x + b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalize = (v) => {
  const norm = Math.sqrt(dot(v, v));
  return norm > 0 ? v.map((x) => x / norm) : null;
};
const chord = (a, b) => Math.hypot(...normalize(a).map((x, i) => x - normalize(b)[i]));
const hex = (c) => c.toString(16);
const edgeKm = (res) => h3.getHexagonEdgeLengthAvg(res, 'km');
const EARTH_RADIUS_KM = 6371.007180918475;
const EDGE = 7 ** -0.25;
const MAX_LAT = 85.0511287798066;

// Uniform points, and dense spots at several scales: a city, a pentagon, the
// antimeridian, both poles.
const coords = [];
for (let i = 0; i < 4000; i++) coords.push((Math.asin(2 * rnd() - 1) * 180) / Math.PI, rnd() * 360 - 180);
const spots = [[37.77, -122.42], h3.cellToLatLng(h3.getPentagons(9)[3]), [-17, 180], [90, 0], [-90, 0]];
for (const [lat, lng] of spots) {
  for (const spread of [1, 1e-2, 1e-4, 1e-5]) {
    for (let i = 0; i < 400; i++) {
      const la = lat + gauss() * spread;
      const ln = lng + gauss() * spread;
      coords.push(Math.max(-90, Math.min(90, la)), ln > 180 ? ln - 360 : ln);
    }
  }
}
const N = coords.length / 2;

/**
 * Clusters of `cells` by parent, and by group if `gids` gives one to each
 * cell; each cell has its center's unit vector.
 */
function group(cells, vectors, parentOf, gids) {
  const clusters = new Map();
  cells.forEach((cell, i) => {
    const parent = parentOf(cell, i);
    const g = gids ? gids[i] : 0;
    const key = `${g}:${parent}`;
    const c = clusters.get(key) ?? { cell: parent, group: g, count: 0, sum: [0, 0, 0], ids: [] };
    c.count++;
    c.ids.push(i);
    c.sum = plus(c.sum, vectors[i]);
    clusters.set(key, c);
  });
  return [...clusters.values()];
}

/**
 * Greedy merge, largest first: `near(a, b)` says if b merges into a. Clusters
 * of 2 to `minPoints - 1` become their points inside the view, in cell order.
 */
function merge(nodes, near, inside, { cells, vectors, minPoints = 2, gids }) {
  nodes.sort((a, b) => b.count - a.count || a.group - b.group || (BigInt(`0x${a.cell}`) < BigInt(`0x${b.cell}`) ? -1 : 1));
  const used = new Set();
  const out = [];
  for (const s of nodes) {
    if (used.has(s)) continue;
    used.add(s);
    const g = { cell: s.cell, group: s.group, count: s.count, sum: s.sum, members: [s.cell], groups: [s.group], ids: [...s.ids] };
    for (const o of nodes) {
      if (used.has(o) || !near(s, o)) continue;
      used.add(o);
      g.count += o.count;
      g.sum = plus(g.sum, o.sum);
      g.members.push(o.cell);
      g.groups.push(o.group);
      g.ids.push(...o.ids);
    }
    if (g.count > 1 && g.count < minPoints) {
      // Cells of one resolution: their hex strings sort like their numbers.
      const gid = (i) => (gids ? gids[i] : 0);
      const ids = g.ids.sort((a, b) => gid(a) - gid(b) || (cells[a] === cells[b] ? a - b : cells[a] < cells[b] ? -1 : 1));
      for (const i of ids) {
        if (inside(vectors[i])) out.push({ cell: cells[i], group: gid(i), count: 1, sum: vectors[i], members: [cells[i]], groups: [gid(i)], ids: [i], point: true });
      }
    } else if (inside(g.sum)) out.push(g);
  }
  return out;
}

// ------------------------------------------------------------- flat views

const mod1 = (x) => x - Math.floor(x);
const project = (lat, lng) => {
  const sin = Math.sin(toRad(Math.max(-MAX_LAT, Math.min(MAX_LAT, lat))));
  return [lng / 360 + 0.5, 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
};
const center = ([x, y, z]) => [(Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI, (Math.atan2(y, x) * 180) / Math.PI];

/** Whether clusters `s` and `o` merge, at distance `d` with a merge radius `r`. */
const within = (s, o, d, r, separation) => (s.group === o.group ? d <= r : separation !== Infinity && d <= r / separation);

function referenceView(cells, vectors, lats, fine, [south, west, north, east], zoom, radius, minPoints, gids, separation = Infinity) {
  const r = radius / (256 * 2 ** zoom);
  const resolution = (cosLat) => {
    const max = EDGE * r * 2 * Math.PI * EARTH_RADIUS_KM * Math.max(cosLat, Math.cos(toRad(MAX_LAT)));
    for (let res = 0; res < fine; res++) if (edgeKm(res) <= max) return res;
    return fine;
  };
  const coarse = resolution(1);
  // The first cell of each coarse cell, in cell order, decides its resolution.
  // With groups, each group's own first cell.
  const first = new Map();
  const coarseKey = (cell, i) => `${gids ? gids[i] : 0}:${h3.cellToParent(cell, coarse)}`;
  cells.forEach((cell, i) => {
    const key = coarseKey(cell, i);
    const f = first.get(key);
    if (f === undefined || cell < cells[f]) first.set(key, i);
  });
  const clusters = group(cells, vectors, (cell, i) => {
    const res = resolution(Math.cos(toRad(lats[first.get(coarseKey(cell, i))])));
    return h3.cellToParent(cell, res);
  }, gids);

  const width = (east < west ? east - west + 360 : east - west) / 360;
  const left = west / 360 + 0.5;
  const [top, bottom] = [project(north, 0)[1], project(south, 0)[1]];
  const inside = ([x, y], pad) =>
    (width + 2 * pad >= 1 || mod1(x - left + pad) <= width + 2 * pad) && y >= top - pad && y <= bottom + pad;
  const around = width + 8 * r >= 1;
  const nodes = clusters.map((c) => ({ ...c, at: project(...center(c.sum)) })).filter((c) => inside(c.at, 4 * r));
  const near = (s, o) => {
    let dx = Math.abs(mod1(s.at[0] - left + 4 * r) - mod1(o.at[0] - left + 4 * r));
    if (around) dx = Math.min(dx, 1 - dx);
    return within(s, o, Math.hypot(dx, s.at[1] - o.at[1]), r, separation);
  };
  return merge(nodes, near, (sum) => inside(project(...center(sum)), 0), { cells, vectors, minPoints, gids });
}

// ------------------------------------------------------------ globe views

// Angles compared as squared chords between unit vectors.
const chord2 = (angle) => (2 * Math.sin(angle / 2)) ** 2;
const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

function referenceGlobe(cells, vectors, fine, lat, lng, view, radius, minPoints, gids, separation = Infinity) {
  const [v, r] = [toRad(view), toRad(radius)];
  const padded = Math.min(v + 4 * r, Math.PI);
  const at = toVec(lat, lng);
  let res = 0;
  while (res < fine && edgeKm(res) > EDGE * r * EARTH_RADIUS_KM) res++;
  const nodes = group(cells, vectors, (cell) => h3.cellToParent(cell, res), gids)
    .map((c) => ({ ...c, at: normalize(c.sum) }))
    .filter((c) => c.at && (padded >= Math.PI || dist2(c.at, at) <= chord2(padded)));
  const near = (s, o) => {
    const d2 = dist2(s.at, o.at);
    return s.group === o.group ? d2 <= chord2(r) : separation !== Infinity && d2 <= chord2(r / separation);
  };
  return merge(nodes, near, (sum) => {
    const c = normalize(sum);
    return c !== null && dist2(c, at) <= chord2(v);
  }, { cells, vectors, minPoints, gids });
}

// The renderers' globe sizes, as their sources compute them, and the visible
// angle found by bisection on the perspective projection.
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const globeRadiusPx = {
  // maplibre-gl 5 getGlobeRadiusPixels; deck.gl 9 GlobeViewport (256 * scale, scale = 2^zoom / (π cos lat))
  maplibre: (z, lat) => (512 * 2 ** z) / (2 * Math.PI) / Math.cos(toRad(Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)))),
  // mapbox-gl 3 globe pixelSpaceConversion with getProjectionInterpolationT (range [3, 5], 1024 px)
  mapbox: (z, lat, size) => {
    const shift = Math.log2(Math.min(1024, size) / 1024);
    const t = smoothstep(3 + shift, 5 + shift, z);
    const ref = 1 / Math.cos(toRad(45));
    const at = 1 / Math.cos(toRad(Math.max(-MAX_LAT, Math.min(MAX_LAT, lat))));
    return ((512 * 2 ** z) / (2 * Math.PI)) * ((1 - t) * ref + t * at);
  },
};
globeRadiusPx['deck.gl'] = globeRadiusPx.maplibre;

function globeAngles({ lat, zoom, width, height, radius = 40, renderer = 'maplibre', fov = 36.87 }) {
  const R = globeRadiusPx[renderer](zoom, lat, Math.max(width, height));
  const cam = (0.5 * height) / Math.tan(toRad(fov) / 2);
  const onScreen = (a) => (cam * R * Math.sin(a)) / (cam + R - R * Math.cos(a));
  const horizon = Math.acos(R / (R + cam));
  const target = Math.hypot(width, height) / 2;
  let [lo, hi] = [0, horizon];
  if (onScreen(horizon) > target) {
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2;
      if (onScreen(mid) < target) lo = mid;
      else hi = mid;
    }
  }
  return { view: (hi * 180) / Math.PI, merge: (Math.min(radius / R, Math.PI) * 180) / Math.PI };
}

// ------------------------------------------------------------------ checks

function same(got, ref, label, index, values) {
  if (values) assert.deepEqual(got.groups, ref.map((c) => values[c.group]), `${label}: groups`);
  else assert.equal(got.groups, undefined, `${label}: groups`);
  assert.deepEqual(Array.from(got.cells, hex), ref.map((c) => c.cell), `${label}: cells`);
  assert.deepEqual(Array.from(got.counts), ref.map((c) => c.count), `${label}: counts`);
  assert.equal(got.centers.length, 2 * ref.length);
  assert.equal(got.memberOffsets.length, ref.length + 1, label);
  ref.forEach((c, i) => {
    // Rounding in sums grows with the count, and points that cancel out
    // (far apart, at low zoom) make the sum short: so does its direction.
    const d = chord(toVec(got.centers[2 * i], got.centers[2 * i + 1]), c.sum);
    const tolerance = 1e-13 * Math.max(10, c.count / Math.sqrt(dot(c.sum, c.sum)));
    assert.ok(d < tolerance, `${label}: center of ${c.cell} is off by ${d} rad`);
    const members = got.memberCells.slice(got.memberOffsets[i], got.memberOffsets[i + 1]);
    const memberGroups = got.memberGroups?.slice(got.memberOffsets[i], got.memberOffsets[i + 1]);
    const pairs = (cells, groups) => cells.map((cell, t) => `${groups ? groups[t] : ''}:${cell}`).sort();
    assert.deepEqual(pairs(Array.from(members, hex), memberGroups), pairs(c.members, values && c.groups.map((g) => values[g])), `${label}: members of ${c.cell}`);
    assert.equal(hex(members[0]), c.cell, `${label}: first member of ${c.cell}`);
    const props = got.properties[i];
    assert.deepEqual(props.ids.slice().sort((a, b) => a - b), c.ids.slice().sort((a, b) => a - b), `${label}: properties of ${c.cell}`);
    assert.equal(props.n, c.count, `${label}: properties of ${c.cell}`);
    assert.equal(props.max, Math.max(...c.ids.map(weight)), `${label}: properties of ${c.cell}`);
    const leaves = index.leaves(got, i, Infinity);
    assert.equal(leaves.length, c.count, `${label}: leaves of ${c.cell}`);
    if (i < 50) {
      assert.deepEqual(Array.from(leaves).sort((a, b) => a - b), c.ids.slice().sort((a, b) => a - b), `${label}: leaves of ${c.cell}`);
      // Pages of 7: the same leaves, in the same order.
      const pages = [];
      for (let offset = 0; offset < c.count + 7; offset += 7) pages.push(...index.leaves(got, i, 7, offset));
      assert.deepEqual(pages, Array.from(leaves), `${label}: pages of leaves of ${c.cell}`);
      if (!c.point) {
        const copy = structuredClone({ counts: got.counts, cells: got.cells, memberCells: got.memberCells, memberOffsets: got.memberOffsets, memberGroups: got.memberGroups });
        assert.deepEqual(index.leaves(copy, i, Infinity), leaves, `${label}: leaves of ${c.cell}, from a copy`);
      }
    }
    if (i < 20) {
      // A point shown alone may share its cell with others of its cluster.
      const inside = members.reduce((n, cell, t) => n + (memberGroups ? index.members(cell, memberGroups[t]) : index.members(cell)).length, 0);
      if (c.point) assert.ok(inside >= 1, `${label}: members of the cell of point ${c.ids[0]}`);
      else assert.equal(inside, c.count, `${label}: members of the member cells of ${c.cell}`);
    }
  });
}

/**
 * `clusterView` for a view as the references take it: [south, west, north,
 * east] and a zoom with 256-pixel tiles, here [west, south, east, north] and
 * 512-pixel tiles; every other view as MapLibre's [[west, south], [east, north]].
 */
let flatCalls = 0;
function flat(index, [south, west, north, east], zoom, radius) {
  const bounds = flatCalls++ % 2 ? [west, south, east, north] : [[west, south], [east, north]];
  return index.clusterView(bounds, zoom - 1, radius);
}

// Map windows of 1280 x 800 pixels around each spot, and some odd ones.
const views = [];
for (const [lat, lng] of [...spots, [65, 20], [0, -179.9]]) {
  for (const zoom of [0, 1, 2.5, 4, 7, 10, 13, 17, 21]) {
    const d = 360 / (256 * 2 ** zoom);
    const h = 400 * d * Math.max(0.1, Math.cos(toRad(lat)));
    const w = Math.min(640 * d, 180);
    views.push([[Math.max(-90, lat - h), lng - w, Math.min(90, lat + h), lng + w], zoom]);
  }
}
for (const zoom of [0, 1, 3, 5]) {
  views.push([[-90, -180, 90, 180], zoom], [[-60, 170, 60, -170], zoom], [[-60, 530, 60, 550], zoom]);
  views.push([[-60, -175, 60, 175], zoom], [[80, -30, 90, 30], zoom], [[-85, -400, 85, 400], zoom]);
}

// Globes: 40 and 90 pixel radii at each zoom, seen from each spot.
const globes = [];
for (const [lat, lng] of [...spots, [65, 20], [0, -179.9], [89.9, 45]]) {
  for (const zoom of [0, 1, 2.5, 4, 7, 10, 13, 17, 21]) {
    const d = 360 / (256 * 2 ** zoom);
    for (const px of [40, 90]) globes.push([lat, lng, Math.min(180, 700 * d), px * d]);
  }
  globes.push([lat, lng, 180, 5], [lat, lng, 30, 0.5]);
}

// Properties of each cluster: its points or cells, and their maximum weight.
const weight = (i) => (i * 7919) % 1009;
const properties = {
  map: (i) => ({ n: 1, ids: [i], max: weight(i) }),
  reduce: (acc, props) => {
    acc.n += props.n;
    acc.ids.push(...props.ids);
    acc.max = Math.max(acc.max, props.max);
  },
};

const stats = { views: 0, shown: 0, merges: 0, globes: 0, globeShown: 0, globeMerges: 0, globeViews: 0, minViews: 0, alone: 0 };
for (const [fine, kind] of [[15, 'cells'], [8, 'cells'], [0, 'cells'], [15, 'points'], [6, 'points']]) {
  const cells = Array.from({ length: N }, (_, i) => h3.latLngToCell(coords[2 * i], coords[2 * i + 1], fine));
  let lats;
  let vectors;
  let index;
  if (kind === 'cells') {
    // Cell centers: test/cells.mjs checks them against h3-js, which is less
    // precise close to the poles.
    lats = cells.map((c) => cellToLatLng(c)[0]);
    vectors = cells.map((c) => toVec(...cellToLatLng(c)));
    index = new ClusterIndex(cells, properties);
  } else {
    lats = cells.map((_, i) => coords[2 * i]);
    vectors = cells.map((_, i) => toVec(coords[2 * i], coords[2 * i + 1]));
    index = ClusterIndex.fromLatLngs(coords, { res: fine, ...properties });
  }

  for (const [bounds, zoom] of views) {
    for (const radius of [40, 90]) {
      const label = `${kind} res ${fine}, view ${bounds} z${zoom} r${radius}`;
      const want = referenceView(cells, vectors, lats, fine, bounds, zoom, radius);
      same(flat(index, bounds, zoom, radius), want, label, index);
      stats.views++;
      stats.shown += want.length;
      stats.merges += want.reduce((n, c) => n + c.members.length - 1, 0);
    }
  }
  for (const [lat, lng, view, radius] of globes) {
    const label = `${kind} res ${fine}, globe ${lat},${lng} view ${view} radius ${radius}`;
    const want = referenceGlobe(cells, vectors, fine, lat, lng, view, radius);
    same(index.clusterGlobe(lat, lng, view, radius), want, label, index);
    stats.globes++;
    stats.globeShown += want.length;
    stats.globeMerges += want.reduce((n, c) => n + c.members.length - 1, 0);
  }
  // minPoints: clusters of 2 to minPoints - 1 are shown as their points.
  const withMinPoints = (minPoints) => kind === 'cells'
    ? new ClusterIndex(cells, { ...properties, minPoints })
    : ClusterIndex.fromLatLngs(coords, { res: fine, ...properties, minPoints });
  {
    // 1 and 2 change nothing.
    const one = withMinPoints(1);
    for (const [bounds, zoom] of views.filter((_, v) => v % 4 === 0)) {
      const [got, plain] = [flat(one, bounds, zoom, 40), flat(index, bounds, zoom, 40)];
      for (const key of ['cells', 'counts', 'centers', 'memberCells', 'memberOffsets', 'properties']) {
        assert.deepEqual(Array.from(got[key]), Array.from(plain[key]), `${kind} res ${fine}, minPoints 1, view ${bounds} z${zoom}: ${key}`);
      }
    }
  }
  for (const minPoints of [4, 30]) {
    const small = withMinPoints(minPoints);
    for (const [bounds, zoom] of views.filter((_, v) => v % (minPoints < 10 ? 2 : 4) === 0)) {
      const label = `${kind} res ${fine}, minPoints ${minPoints}, view ${bounds} z${zoom}`;
      const want = referenceView(cells, vectors, lats, fine, bounds, zoom, 40, minPoints);
      same(flat(small, bounds, zoom, 40), want, label, small);
      stats.minViews++;
      stats.alone += want.filter((c) => c.point).length;
    }
    for (const [lat, lng, view, radius] of globes.filter((_, g) => g % 3 === 0)) {
      const label = `${kind} res ${fine}, minPoints ${minPoints}, globe ${lat},${lng} view ${view} radius ${radius}`;
      const want = referenceGlobe(cells, vectors, fine, lat, lng, view, radius, minPoints);
      same(small.clusterGlobe(lat, lng, view, radius), want, label, small);
      stats.minViews++;
      stats.alone += want.filter((c) => c.point).length;
    }
  }
  for (const [lat, lng] of [...spots, [65, 20], [0, -179.9]]) {
    for (const zoom of [-2, 0, 1.5, 3, 4, 5, 7, 10, 14, 20]) {
      for (const view of [
        { lat, lng, zoom, width: 1280, height: 800 },
        { lat, lng, zoom, width: 1280, height: 800, renderer: 'mapbox', radius: 60 },
        { lat, lng, zoom, width: 400, height: 700, renderer: 'mapbox' },
        { lat, lng, zoom, width: 1280, height: 800, renderer: 'deck.gl', fov: 60 },
      ]) {
        const label = `${kind} res ${fine}, globe view ${JSON.stringify(view)}`;
        const got = index.clusterGlobeView(view);
        const want = globeAngles(view);
        assert.ok(Math.abs(got.viewRadius - want.view) < 1e-9 * Math.max(1, want.view), `${label}: view ${got.viewRadius} != ${want.view}`);
        assert.ok(Math.abs(got.mergeRadius - want.merge) < 1e-12 * Math.max(1, want.merge), `${label}: merge ${got.mergeRadius} != ${want.merge}`);
        const plain = index.clusterGlobe(lat, lng, got.viewRadius, got.mergeRadius);
        for (const key of ['cells', 'counts', 'centers', 'memberCells', 'memberOffsets', 'properties']) {
          assert.deepEqual(Array.from(got[key]), Array.from(plain[key]), `${label}: ${key}`);
        }
        stats.globeViews++;
      }
    }
  }
}
assert.ok(stats.merges > 0 && stats.globeMerges > 0 && stats.alone > 0);

// Dimensions: after each change of filters, views match brute force on the
// points or cells kept, with their positions in the whole input.
const filterStats = { changes: 0, views: 0, kept: 0 };
const magnitude = Array.from({ length: N }, () => Math.round(rnd() * 900) / 100);
const kind = Array.from({ length: N }, (_, i) => (weight(i) % 3 === 0 ? 'b' : 'a'));
for (const [fine, type, minPoints] of [[15, 'cells', 2], [8, 'cells', 4], [15, 'points', 2], [6, 'points', 4]]) {
  const cells = Array.from({ length: N }, (_, i) => h3.latLngToCell(coords[2 * i], coords[2 * i + 1], fine));
  const options = { ...properties, minPoints };
  const index = type === 'cells' ? new ClusterIndex(cells, options) : ClusterIndex.fromLatLngs(coords, { res: fine, ...options });
  const lats = type === 'cells' ? cells.map((c) => cellToLatLng(c)[0]) : cells.map((_, i) => coords[2 * i]);
  const vectors = type === 'cells'
    ? cells.map((c) => toVec(...cellToLatLng(c)))
    : cells.map((_, i) => toVec(coords[2 * i], coords[2 * i + 1]));
  const mag = index.dimension((i) => magnitude[i]);
  const cat = index.dimension((i) => kind[i]);
  const filters = { mag: () => true, cat: () => true };
  const steps = [
    () => { mag.filterRange(3, Infinity); filters.mag = (i) => magnitude[i] >= 3; },
    () => { mag.filterRange(4.5, 8); filters.mag = (i) => magnitude[i] >= 4.5 && magnitude[i] < 8; },
    () => { mag.filterRange(2, 6); filters.mag = (i) => magnitude[i] >= 2 && magnitude[i] < 6; },
    () => { cat.filterFunction((v) => v === 'a'); filters.cat = (i) => kind[i] === 'a'; },
    () => { mag.filterFunction((v) => v < 1 || v > 8.5); filters.mag = (i) => magnitude[i] < 1 || magnitude[i] > 8.5; },
    () => { mag.filterRange(8.9, 9); filters.mag = (i) => magnitude[i] >= 8.9 && magnitude[i] < 9; },
    () => { mag.filterAll(); filters.mag = () => true; },
    () => { cat.dispose(); filters.cat = () => true; },
  ];
  for (const [s, step] of steps.entries()) {
    step();
    filterStats.changes++;
    const kept = cells.flatMap((_, i) => (filters.mag(i) && filters.cat(i) ? [i] : []));
    filterStats.kept += kept.length;
    const pick = (list) => kept.map((i) => list[i]);
    const back = (ref) => ref.map((c) => ({ ...c, ids: c.ids.map((i) => kept[i]) }));
    const sub = [pick(cells), pick(vectors), pick(lats)];
    for (const [bounds, zoom] of views.filter((_, v) => (v + s) % 6 === 0)) {
      const label = `${type} res ${fine}, filter step ${s}, view ${bounds} z${zoom}`;
      const want = back(referenceView(sub[0], sub[1], sub[2], fine, bounds, zoom, 40, minPoints));
      same(flat(index, bounds, zoom, 40), want, label, index);
      filterStats.views++;
    }
    for (const [lat, lng, view, radius] of globes.filter((_, g) => (g + s) % 8 === 0)) {
      const label = `${type} res ${fine}, filter step ${s}, globe ${lat},${lng} view ${view} radius ${radius}`;
      const want = back(referenceGlobe(sub[0], sub[1], fine, lat, lng, view, radius, minPoints));
      same(index.clusterGlobe(lat, lng, view, radius), want, label, index);
      filterStats.views++;
    }
    // cluster(res): the kept inputs grouped by parent.
    const res = Math.min(3, fine);
    const groups = index.cluster(res);
    const want = new Map();
    for (const i of kept) want.set(h3.cellToParent(cells[i], res), (want.get(h3.cellToParent(cells[i], res)) ?? 0) + 1);
    assert.deepEqual(new Map(Array.from(groups.cells, (c, m) => [hex(c), groups.counts[m]])), want, `${type} res ${fine}, filter step ${s}: cluster`);
    groups.properties.forEach((p, m) => assert.equal(p.n, groups.counts[m], `${type} res ${fine}, filter step ${s}: cluster properties`));
  }
}

// Groups: views match brute force with candidates by cell and group, and
// merges between groups within radius / separation. Groups follow a wavy
// line, with others scattered among them, and two of them in the same
// places at the dense spot by San Francisco.
const groupStats = { views: 0, apart: 0, across: 0 };
const zone = Array.from({ length: N }, (_, i) => {
  const [lat, lng] = [coords[2 * i], coords[2 * i + 1]];
  if (weight(i) % 7 === 0) return 7;
  if (Math.abs(lat - 37.77) < 3 && Math.abs(lng + 122.42) < 3 && i % 2) return null;
  return lat > 20 * Math.sin(lng / 20) ? 'north' : 'south';
});
const zoneValues = [...new Set(zone)];
const gids = zone.map((v) => zoneValues.indexOf(v));
for (const [fine, type, minPoints] of [[15, 'cells', 2], [8, 'cells', 4], [15, 'points', 2], [6, 'points', 4]]) {
  const cells = Array.from({ length: N }, (_, i) => h3.latLngToCell(coords[2 * i], coords[2 * i + 1], fine));
  const options = { ...properties, minPoints, group: (i) => zone[i] };
  const index = type === 'cells' ? new ClusterIndex(cells, options) : ClusterIndex.fromLatLngs(coords, { res: fine, ...options });
  assert.deepEqual(index.groups, zoneValues);
  const lats = type === 'cells' ? cells.map((c) => cellToLatLng(c)[0]) : cells.map((_, i) => coords[2 * i]);
  const vectors = type === 'cells'
    ? cells.map((c) => toVec(...cellToLatLng(c)))
    : cells.map((_, i) => toVec(coords[2 * i], coords[2 * i + 1]));
  for (const [s, separation] of [1, 2.5, Infinity].entries()) {
    const options = separation === Infinity && s % 2 ? undefined : { separation };
    for (const [bounds, zoom] of views.filter((_, v) => (v + s) % 2 === 0)) {
      const label = `${type} res ${fine}, groups, separation ${separation}, view ${bounds} z${zoom}`;
      const want = referenceView(cells, vectors, lats, fine, bounds, zoom, 40, minPoints, gids, separation);
      const [south, west, north, east] = bounds;
      same(index.clusterView([west, south, east, north], zoom - 1, 40, options), want, label, index, zoneValues);
      groupStats.views++;
      groupStats.across += want.filter((c) => new Set(c.groups).size > 1).length;
    }
    for (const [lat, lng, view, radius] of globes.filter((_, g) => (g + s) % 3 === 0)) {
      const label = `${type} res ${fine}, groups, separation ${separation}, globe ${lat},${lng} view ${view} radius ${radius}`;
      const want = referenceGlobe(cells, vectors, fine, lat, lng, view, radius, minPoints, gids, separation);
      same(index.clusterGlobe(lat, lng, view, radius, options), want, label, index, zoneValues);
      groupStats.views++;
    }
    // clusterGlobeView takes separation in the view.
    const view = { lat: 30, lng: -100, zoom: 2, width: 1280, height: 800, separation };
    const got = index.clusterGlobeView(view);
    const plain = index.clusterGlobe(30, -100, got.viewRadius, got.mergeRadius, { separation });
    for (const key of ['cells', 'counts', 'centers', 'groups', 'memberGroups']) {
      assert.deepEqual(Array.from(got[key]), Array.from(plain[key]), `${type} res ${fine}, groups, globe view: ${key}`);
    }
  }
  // Without separation, no cluster has more than one group; the same view
  // without groups merges more.
  const world = index.clusterView([-180, -85, 180, 85], 1, 60);
  for (let i = 0; i < world.counts.length; i++) {
    const own = world.memberGroups.slice(world.memberOffsets[i], world.memberOffsets[i + 1]);
    assert.ok(own.every((g) => g === world.groups[i]), `${type} res ${fine}, groups: one group per cluster`);
  }
  const ungrouped = type === 'cells' ? new ClusterIndex(cells) : ClusterIndex.fromLatLngs(coords, { res: fine });
  assert.ok(world.counts.length > ungrouped.clusterView([-180, -85, 180, 85], 1, 60).counts.length);
  groupStats.apart += world.counts.length;

  // Filters and cluster(res): by group and parent, in group then cell order.
  const mag = index.dimension((i) => magnitude[i]);
  mag.filterRange(3, 7);
  const kept = cells.flatMap((_, i) => (magnitude[i] >= 3 && magnitude[i] < 7 ? [i] : []));
  const pick = (list) => kept.map((i) => list[i]);
  const back = (ref) => ref.map((c) => ({ ...c, ids: c.ids.map((i) => kept[i]) }));
  for (const [bounds, zoom] of views.filter((_, v) => v % 5 === 0)) {
    const label = `${type} res ${fine}, groups, filtered, view ${bounds} z${zoom}`;
    const want = back(referenceView(pick(cells), pick(vectors), pick(lats), fine, bounds, zoom, 40, minPoints, pick(gids), 2));
    const [south, west, north, east] = bounds;
    same(index.clusterView([west, south, east, north], zoom - 1, 40, { separation: 2 }), want, label, index, zoneValues);
    groupStats.views++;
  }
  const res = Math.min(2, fine);
  const parents = index.cluster(res);
  const want = new Map();
  for (const i of kept) {
    const key = `${String(zone[i])}:${h3.cellToParent(cells[i], res)}`;
    want.set(key, (want.get(key) ?? 0) + 1);
  }
  const got = Array.from(parents.cells, (c, m) => [`${String(parents.groups[m])}:${hex(c)}`, parents.counts[m]]);
  assert.deepEqual(new Map(got), want, `${type} res ${fine}, groups: cluster`);
  assert.equal(got.length, want.size);
  const order = Array.from(parents.cells, (c, m) => [zoneValues.indexOf(parents.groups[m]), c]);
  assert.ok(order.every((x, m) => m === 0 || order[m - 1][0] < x[0] || (order[m - 1][0] === x[0] && order[m - 1][1] < x[1])), 'cluster: group then cell order');
  // members of a cell: of one group, or of all.
  const cell = h3.cellToParent(cells[kept[0]], res);
  const all = index.members(cell);
  const byGroup = zoneValues.flatMap((g) => Array.from(index.members(cell, g)));
  assert.deepEqual(byGroup.sort((a, b) => a - b), Array.from(all).sort((a, b) => a - b));
  assert.equal(index.members(cell, 'nowhere').length, 0);
}
assert.ok(groupStats.across > 0, 'some clusters merge groups');

// fromGeoJSON: group(properties, index).
{
  const fc = { type: 'FeatureCollection', features: Array.from({ length: 200 }, (_, i) => ({ type: 'Feature', properties: { country: i % 3 ? 'FR' : 'BE' }, geometry: { type: 'Point', coordinates: [2 + (i % 10) * 0.01, 50 + Math.floor(i / 10) * 0.01] } })) };
  const seen = [];
  const geo = ClusterIndex.fromGeoJSON(fc, { group: (p, i) => (seen.push(i), p.country) });
  assert.deepEqual(geo.groups, ['BE', 'FR']);
  assert.equal(seen.length, 200);
  const view = geo.clusterView([0, 49, 4, 51], 3, 60);
  assert.deepEqual(new Map(view.groups.map((g, i) => [g, view.counts[i]])), new Map([['BE', 67], ['FR', 133]]));
  const one = geo.clusterView([0, 49, 4, 51], 3, 60, { separation: 1.5 });
  assert.deepEqual(Array.from(one.counts), [200]);
  const leaves = geo.leaves(view, view.groups.indexOf('BE'), Infinity);
  assert.ok(Array.from(leaves).every((i) => fc.features[i].properties.country === 'BE'));
}

// Errors and edge cases.
const index = new ClusterIndex([h3.latLngToCell(0, 0, 9)]);
const throws = (fn, re) => assert.throws(fn, (e) => re.test(String(e)));
throws(() => index.clusterView([0, 0, 1], 3), /bounds must be \[west, south, east, north\]/);
throws(() => index.clusterView('0,0,1,1', 3), /bounds/);
throws(() => index.clusterView([[0, 0], [1]], 3), /bounds/);
throws(() => index.clusterView([0, 1, 1, 0], 3), /south <= north/);
throws(() => index.clusterView([[0, 1], [1, 0]], 3), /south <= north/);
throws(() => index.clusterView([NaN, 0, 1, 1], 3), /bounds/);
throws(() => index.clusterView([0, 0, 1, 1], 31), /zoom/);
throws(() => index.clusterView([0, 0, 1, 1], -6), /zoom/);
throws(() => index.clusterView([0, 0, 1, 1], 3, 0.5), /radius/);
throws(() => index.clusterGlobe(91, 0, 10, 1), /lat/);
throws(() => index.clusterGlobe(0, NaN, 10, 1), /lat/);
throws(() => index.clusterGlobe(0, 0, 0, 1), /viewRadius/);
throws(() => index.clusterGlobe(0, 0, 181, 1), /viewRadius/);
throws(() => index.clusterGlobe(0, 0, 10, 0), /mergeRadius/);
throws(() => index.clusterGlobe(0, 0, 10, NaN), /mergeRadius/);
const at = { lat: 0, lng: 0, zoom: 3, width: 800, height: 600 };
throws(() => index.clusterGlobeView(), /view must be an object/);
throws(() => index.clusterGlobeView({ ...at, lat: undefined }), /view.lat/);
throws(() => index.clusterGlobeView({ ...at, zoom: 31 }), /view.zoom/);
throws(() => index.clusterGlobeView({ ...at, width: 0 }), /width/);
throws(() => index.clusterGlobeView({ ...at, radius: 0.5 }), /view.radius/);
throws(() => index.clusterGlobeView({ ...at, radius: 'big' }), /view.radius/);
throws(() => index.clusterGlobeView({ ...at, fov: 180 }), /view.fov/);
throws(() => index.clusterGlobeView({ ...at, renderer: 'cesium' }), /view.renderer/);
throws(() => index.clusterGlobeView({ ...at, renderer: 'toString' }), /view.renderer/);
assert.equal('properties' in index.clusterView([-180, -90, 180, 90], 0), false);
assert.equal('properties' in index.clusterGlobe(0, 0, 180, 10), false);
throws(() => new ClusterIndex([], { minPoints: 0 }), /minPoints/);
throws(() => ClusterIndex.fromLatLngs([], { minPoints: 2.5 }), /minPoints/);
throws(() => ClusterIndex.fromGeoJSON([], { minPoints: '3' }), /minPoints/);
throws(() => new ClusterIndex([], { group: 'country' }), /options.group must be a function/);
throws(() => ClusterIndex.fromGeoJSON([], { group: 1 }), /options.group/);
throws(() => index.clusterView([0, 0, 1, 1], 3, 40, { separation: 0.5 }), /separation must be a number >= 1/);
throws(() => index.clusterView([0, 0, 1, 1], 3, 40, { separation: NaN }), /separation/);
throws(() => index.clusterView([0, 0, 1, 1], 3, 40, 2), /options must be an object/);
throws(() => index.clusterGlobe(0, 0, 10, 1, { separation: '2' }), /separation/);
throws(() => index.clusterGlobeView({ ...at, separation: 0 }), /view.separation/);
throws(() => index.members(h3.latLngToCell(0, 0, 9), 'FR'), /no groups/);
{
  const world = index.clusterView([-180, -90, 180, 90], 0);
  throws(() => index.leaves(world, 1), /cluster 1 is not in clusters/);
  throws(() => index.leaves(world, -1), /cluster -1/);
  throws(() => index.leaves(world, 0, -1), /limit/);
  throws(() => index.leaves(world, 0, 10, 0.5), /offset/);
  throws(() => index.leaves(null, 0), /clusters must be/);
  assert.deepEqual(Array.from(index.leaves(world, 0)), [0]);
  assert.deepEqual(Array.from(index.leaves(world, 0, 0)), []);
  assert.deepEqual(Array.from(index.leaves(world, 0, 10, 5)), []);
  assert.deepEqual(Array.from(index.leaves(index.cluster(3), 0)), [0]);
}
{
  // Dimensions: GeoJSON features, missing values, errors.
  const point = (lng, lat, props) => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [lng, lat] } });
  const quakes = [point(2, 48, { mag: 5 }), point(2.001, 48.001, { mag: 3 }), point(2.002, 48, { mag: NaN }), point(40, 10, { mag: 6 })];
  const geo = ClusterIndex.fromGeoJSON(quakes, { map: (p) => ({ max: p.mag }), reduce: (acc, p) => void (acc.max = Math.max(acc.max, p.max)) });
  const world = () => geo.clusterView([-180, -85, 180, 85], 3);
  assert.deepEqual(Array.from(world().counts), [3, 1]);
  const mag = geo.dimension((i) => quakes[i].properties.mag);
  mag.filterRange(4, Infinity);
  const kept = world();
  assert.deepEqual(Array.from(kept.counts), [1, 1]);
  const byMag = (a, b) => a.properties.mag - b.properties.mag;
  assert.deepEqual(geo.features(kept).sort(byMag), [quakes[0], quakes[3]]);
  assert.deepEqual(kept.properties.map((p) => p.max).sort(), [5, 6]);
  mag.filterRange(0, 10); // the missing magnitude is left out
  assert.deepEqual(Array.from(world().counts), [2, 1]);
  assert.deepEqual(Array.from(geo.leaves(world(), 0, Infinity)).sort(), [0, 1]);
  assert.deepEqual(Array.from(geo.members(world().cells[0])).sort(), [0, 1]);
  mag.filterRange(7, 8);
  assert.deepEqual(Array.from(world().counts), []);
  assert.deepEqual(Array.from(geo.cluster(0).counts), []);
  mag.filterAll();
  assert.deepEqual(Array.from(world().counts), [3, 1]);
  mag.filterFunction((v) => !(v >= 4));
  assert.deepEqual(Array.from(world().counts), [2]);
  assert.deepEqual(Array.from(geo.leaves(world(), 0)).sort(), [1, 2]); // a function sees missing values
  mag.dispose();
  mag.dispose();
  assert.deepEqual(Array.from(world().counts), [3, 1]);
  throws(() => mag.filterAll(), /disposed/);
  throws(() => geo.dimension(), /function/);
  const dims = Array.from({ length: 32 }, () => geo.dimension(() => 1));
  throws(() => geo.dimension(() => 1), /at most 32/);
  dims[5].dispose();
  geo.dimension(() => 1).filterRange(2, 3);
  assert.deepEqual(Array.from(world().counts), []);
  throws(() => dims[0].filterRange(1), /lo and hi/);
  throws(() => dims[0].filterFunction(1), /function/);
  const none = new ClusterIndex([]).dimension(() => 1);
  none.filterRange(0, 1).filterFunction(() => false).filterAll();
}
const empty = new ClusterIndex([], properties);
assert.deepEqual(empty.clusterGlobe(0, 0, 180, 10).properties, []);
assert.deepEqual(Array.from(empty.clusterView([-180, -90, 180, 90], 0).memberOffsets), [0]);
assert.deepEqual(Array.from(empty.clusterGlobe(0, 0, 180, 10).memberOffsets), [0]);

console.log(`clusterView matches brute force (${stats.views} views, ${stats.shown} clusters, ${stats.merges} merges).`);
console.log(`clusterGlobe matches brute force (${stats.globes} views, ${stats.globeShown} clusters, ${stats.globeMerges} merges).`);
console.log(`minPoints matches brute force (${stats.minViews} views, ${stats.alone} points shown alone).`);
console.log(`clusterGlobeView matches the renderers' globe sizes (${stats.globeViews} views).`);
console.log(`groups match brute force (${groupStats.views} views, ${groupStats.across} clusters across groups).`);
console.log(`dimensions match brute force (${filterStats.changes} filter changes, ${filterStats.views} views, ${filterStats.kept} inputs kept).`);
