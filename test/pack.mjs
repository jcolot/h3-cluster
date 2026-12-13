// packCircles and packFeatures: circles that do not overlap, sized by their
// counts, inside their extent, touching when the ring is full.
//
//   node test/pack.mjs
import assert from 'node:assert/strict';
import { ClusterIndex, packCircles, packFeatures } from '../src/index.js';

let seed = 11;
const rnd = () => {
  // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const throws = (fn, re) => assert.throws(fn, (e) => re.test(String(e)));

/** Checks a pack of `counts`, and returns its closest gap between circles. */
function check(counts, options, label) {
  const pack = packCircles(counts, options);
  const { x, y, r, extent } = pack;
  const shown = [...counts.keys()].filter((c) => counts[c] > 0);
  const total = counts.reduce((a, b) => a + b, 0);
  const whole = (options?.size ?? ((n) => 8 + 6 * Math.log10(n)))(total);
  const min = options?.minRadius ?? 2.5;
  let closest = Infinity;
  for (let c = 0; c < counts.length; c++) {
    if (counts[c] === 0) {
      assert.equal(r[c], 0, `${label}: no circle for category ${c}`);
      continue;
    }
    // Areas in proportion to the counts, above the smallest radius.
    const want = Math.max(min, whole * Math.sqrt(counts[c] / total));
    assert.ok(Math.abs(r[c] - want) < 1e-9 * want, `${label}: radius of ${c}: ${r[c]} != ${want}`);
    assert.ok(Math.hypot(x[c], y[c]) + r[c] <= extent * (1 + 1e-12), `${label}: ${c} outside the extent`);
    for (const d of shown) {
      if (d <= c) continue;
      const gap = Math.hypot(x[c] - x[d], y[c] - y[d]) - r[c] - r[d];
      assert.ok(gap > -1e-7 * (r[c] + r[d]), `${label}: ${c} and ${d} overlap by ${-gap}`);
      closest = Math.min(closest, gap / (r[c] + r[d]));
    }
  }
  // Not much larger than the circles: at most twice the radius of their total area.
  const area = Math.sqrt(shown.reduce((a, c) => a + r[c] * r[c], 0));
  assert.ok(extent <= 2.2 * area + 1e-9, `${label}: extent ${extent} for circles of total radius ${area}`);
  // The same counts, the same pack.
  assert.deepEqual(packCircles(counts, options), pack, `${label}: deterministic`);
  return closest;
}

const stats = { packs: 0, touching: 0 };
for (let k = 1; k <= 12; k++) {
  for (let trial = 0; trial < 400; trial++) {
    const counts = Array.from({ length: k }, () => {
      const kind = rnd();
      if (kind < 0.15) return 0;
      if (kind < 0.3) return 1;
      return Math.floor(rnd() ** 4 * 1e5) + 1;
    });
    if (trial % 7 === 0) counts.fill(1000); // equal circles
    if (trial % 11 === 0) counts[0] = 1e6; // one large, small ones around
    const options = trial % 3 === 0 ? { size: (n) => 5 * Math.sqrt(n) ** 0.5, minRadius: 0 } : undefined;
    const closest = check(counts, options, `k=${k} [${counts}]`);
    stats.packs++;
    if (closest < 1e-4) stats.touching++;
  }
}
// Rings of 2 to 5 equal circles touch their neighbors, all of them.
for (let k = 2; k <= 5; k++) {
  const { x, y, r } = packCircles(new Array(k).fill(10));
  for (let c = 0; c < k; c++) {
    const d = (c + 1) % k;
    assert.ok(Math.abs(Math.hypot(x[c] - x[d], y[c] - y[d]) - r[c] - r[d]) < 1e-3, `ring of ${k}: ${c} and ${d} touch`);
  }
}
// Shapes: one circle in the middle; two side by side, the first on top; the
// largest in the middle from 6.
{
  const one = packCircles([0, 50, 0]);
  assert.deepEqual([one.x[1], one.y[1], one.extent], [0, 0, one.r[1]]);
  const two = packCircles([10, 10]);
  assert.ok(two.y[0] < 0 && two.y[1] > 0 && Math.abs(two.x[0]) < 1e-9, 'two: one above the other');
  const six = packCircles([5, 5, 100, 5, 5, 5]);
  assert.ok(Math.hypot(six.x[2], six.y[2]) < 1e-9 + six.extent - six.r[2] && Math.hypot(six.x[2], six.y[2]) < six.r[2] / 2, 'six around one: the largest in the middle');
  const empty = packCircles([0, 0]);
  assert.deepEqual([Array.from(empty.r), empty.extent], [[0, 0], 0]);
  assert.deepEqual(packCircles([]).extent, 0);
}
throws(() => packCircles(null), /counts must be/);
throws(() => packCircles([1, -1]), /counts\[1\]/);
throws(() => packCircles([1, NaN]), /counts\[1\]/);
throws(() => packCircles([1], { size: 3 }), /options.size/);
throws(() => packCircles([1], { size: () => NaN }), /options.size must return/);
throws(() => packCircles([1], { minRadius: -1 }), /minRadius/);

// packFeatures: a view of points of 3 categories, with counts by category as properties.
{
  const n = 3000;
  const coords = [];
  const category = [];
  for (let i = 0; i < n; i++) {
    coords.push(48 + rnd() * 4, 2 + rnd() * 6);
    category.push(rnd() < 0.7 ? 0 : rnd() < 0.8 ? 1 : 2);
  }
  const index = ClusterIndex.fromLatLngs(coords, {
    map: (i) => ({ cats: [0, 1, 2].map((c) => +(category[i] === c)) }),
    reduce: (acc, p) => p.cats.forEach((v, c) => (acc.cats[c] += v)),
  });
  const view = index.clusterView([2, 48, 8, 52], 6);
  const features = packFeatures(view, (i) => view.properties[i].cats, { iconRadius: 16 });
  const byCluster = Map.groupBy(features, (f) => f.properties.cluster_id);
  assert.equal(byCluster.size, view.counts.length);
  for (const [i, dots] of byCluster) {
    const cats = view.properties[i].cats;
    assert.equal(dots.length, cats.filter((v) => v > 0).length);
    assert.equal(dots.reduce((a, f) => a + f.properties.count, 0), view.counts[i]);
    const pack = packCircles(cats);
    for (const { properties: p, geometry } of dots) {
      assert.deepEqual(geometry.coordinates, [view.centers[2 * i + 1], view.centers[2 * i]]);
      assert.equal(p.point_count, view.counts[i]);
      assert.deepEqual([p.radius, p.offset, p.extent], [pack.r[p.category], [pack.x[p.category], pack.y[p.category]], pack.extent]);
      assert.equal(p.iconSize, p.radius / 16);
      // MapLibre multiplies icon-offset by icon-size: the offset in pixels.
      assert.ok(Math.abs(p.iconOffset[0] * p.iconSize - p.offset[0]) < 1e-9 && Math.abs(p.iconOffset[1] * p.iconSize - p.offset[1]) < 1e-9);
    }
  }
  throws(() => packFeatures(null, () => []), /clusters must be/);
  throws(() => packFeatures(view, null), /counts must be a function/);
  throws(() => packFeatures(view, (i) => view.properties[i].cats, { iconRadius: 0 }), /iconRadius/);
}

console.log(`packCircles: ${stats.packs} packs of 1 to 12 categories without overlaps (${stats.touching} with circles touching).`);
