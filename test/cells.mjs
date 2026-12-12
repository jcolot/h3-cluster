// Cell centers and grouping by parent, against h3-js.
//
//   node test/cells.mjs
import assert from 'node:assert/strict';
import * as h3 from 'h3-js';
import { cellToLatLng, cluster, ClusterIndex, latLngToCell } from '../src/index.js';

let seed = 11;
const rnd = () => {
  // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const rad = (d) => (d * Math.PI) / 180;
const vec = ([lat, lng]) => [Math.cos(rad(lat)) * Math.cos(rad(lng)), Math.cos(rad(lat)) * Math.sin(rad(lng)), Math.sin(rad(lat))];
const angle = (a, b) => {
  const [p, q] = [vec(a), vec(b)];
  return Math.atan2(Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]), p[0] * q[0] + p[1] * q[1] + p[2] * q[2]);
};
const big = (c) => BigInt(`0x${c}`);
const throws = (fn, re) => assert.throws(fn, (e) => re.test(String(e)));

// ------------------------------------------------------------ cell centers

// Every base cell, pentagons with their neighbors and children, random cells.
const cells = new Set(h3.getRes0Cells());
for (let res = 0; res <= 15; res++) {
  for (const p of h3.getPentagons(res)) {
    cells.add(p);
    for (const c of h3.gridDisk(p, 2)) cells.add(c);
    if (res <= 13) for (const c of h3.cellToChildren(p, Math.min(15, res + 2))) cells.add(c);
  }
  for (let n = 0; n < 3000; n++) cells.add(h3.latLngToCell((Math.asin(2 * rnd() - 1) * 180) / Math.PI, rnd() * 360 - 180, res));
  // Close to the poles, down to a few millimeters.
  for (let n = 0; n < 300; n++) {
    const lat = 90 - 10 ** (-8 * rnd()) * rnd();
    cells.add(h3.latLngToCell(n % 2 ? lat : -lat, rnd() * 360 - 180, res));
  }
}
let worst = 0;
let worstPole = 0;
for (const cell of cells) {
  const got = cellToLatLng(cell);
  const want = h3.cellToLatLng(cell);
  const d = angle(got, want);
  // h3-js gets the latitude from asin(x), whose rounding grows like
  // 1 / cos(lat) close to the poles. Here, the center is a normalized vector.
  const cos = Math.cos(rad(want[0]));
  assert.ok(d < 1e-12 + 1e-15 / cos, `${cell} (res ${h3.getResolution(cell)}): ${got} != ${want}, ${d} rad`);
  assert.deepEqual(cellToLatLng(big(cell)), got);
  if (cos > 1e-3) worst = Math.max(worst, d);
  else worstPole = Math.max(worstPole, d);
}
console.log(`cellToLatLng matches h3-js on ${cells.size} cells (worst ${worst.toExponential(1)} rad; ${worstPole.toExponential(1)} rad within 0.06° of a pole).`);

// ----------------------------------------------------------- latLngToCell

let located = 0;
let ties = 0;
const locate = (lat, lng, res) => {
  const want = h3.latLngToCell(lat, lng, res);
  assert.equal(latLngToCell(lat, lng, res), want, `latLngToCell(${lat}, ${lng}, ${res})`);
  located++;
};
for (let res = 0; res <= 15; res++) {
  const some = [...h3.getPentagons(res).flatMap((p) => h3.gridDisk(p, 2))];
  if (res <= 1) some.push(...h3.getRes0Cells().flatMap((c) => h3.cellToChildren(c, res)));
  for (let n = 0; n < 1500; n++) some.push(h3.latLngToCell((Math.asin(2 * rnd() - 1) * 180) / Math.PI, rnd() * 360 - 180, res));
  for (const cell of some) {
    const [lat, lng] = h3.cellToLatLng(cell);
    locate(lat, lng, res);
    for (const [vlat, vlng] of h3.cellToBoundary(cell)) {
      // 1% of the way from a vertex to the center: inside, close to two edges.
      locate(vlat + (lat - vlat) * 0.01, vlng + ((((lng - vlng + 540) % 360) - 180) * 0.01), res);
      // On the vertex: any of the cells that share it.
      const got = latLngToCell(vlat, vlng, res);
      const want = h3.latLngToCell(vlat, vlng, res);
      if (got !== want) {
        ties++;
        assert.ok(h3.gridDisk(want, 1).includes(got), `vertex ${vlat}, ${vlng} at res ${res}: ${got} is not next to ${want}`);
        const corner = h3.cellToBoundary(got).some(([a, b]) => Math.abs(a - vlat) < 1e-9 && Math.abs((((b - vlng + 540) % 360) - 180)) < 1e-9);
        assert.ok(corner, `vertex ${vlat}, ${vlng} at res ${res}: not a vertex of ${got}`);
      }
    }
  }
  for (let n = 0; n < 1000; n++) {
    locate((Math.asin(2 * rnd() - 1) * 180) / Math.PI, rnd() * 360 - 180, res);
    locate((n % 2 ? 1 : -1) * (90 - 10 ** (-10 * rnd())), rnd() * 360 - 180, res); // poles
    locate(rnd() * 180 - 90, (n % 2 ? 1 : -1) * (180 - 10 ** (-10 * rnd())), res); // antimeridian
  }
  for (const [lat, lng] of [[90, 0], [-90, 0], [0, 180], [0, -180], [10, 540], [45, -720.5], [0, 0]]) locate(lat, lng, res);
}
throws(() => latLngToCell(NaN, 0, 5), /finite/);
throws(() => latLngToCell(0, Infinity, 5), /finite/);
throws(() => latLngToCell(0, 0, 16), /res must be/);
console.log(`latLngToCell matches h3-js on ${located} points (and ${ties} cell vertices go to another of their cells).`);

// ---------------------------------------------------------------- clusters

const coords = [];
for (let n = 0; n < 20000; n++) coords.push((Math.asin(2 * rnd() - 1) * 180) / Math.PI, rnd() * 360 - 180);
for (const p of h3.getPentagons(4)) {
  const [lat, lng] = h3.cellToLatLng(p);
  for (let n = 0; n < 500; n++) coords.push(lat + (rnd() - 0.5) * 3, lng + (rnd() - 0.5) * 3);
}
const N = coords.length / 2;

/** Groups `cells` by parent with h3-js, in ascending cell order. */
function reference(cells, res) {
  const groups = new Map();
  for (const c of cells) {
    const parent = h3.cellToParent(c, res);
    const g = groups.get(parent) ?? { count: 0, sum: [0, 0, 0] };
    g.count++;
    g.sum = g.sum.map((x, i) => x + vec(h3.cellToLatLng(c))[i]);
    groups.set(parent, g);
  }
  const parents = [...groups.keys()].sort((a, b) => (big(a) < big(b) ? -1 : 1));
  return {
    cells: parents.map(big),
    counts: parents.map((p) => groups.get(p).count),
    centers: parents.flatMap((p) => {
      const [x, y, z] = groups.get(p).sum;
      return [(Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI, (Math.atan2(y, x) * 180) / Math.PI];
    }),
  };
}

const same = (got, want, label, tolerance = 1e-12) => {
  assert.deepEqual(Array.from(got.cells), Array.from(want.cells), `${label}: cells`);
  assert.deepEqual(Array.from(got.counts), Array.from(want.counts), `${label}: counts`);
  for (let n = 0; n < got.counts.length; n++) {
    const d = angle([got.centers[2 * n], got.centers[2 * n + 1]], [want.centers[2 * n], want.centers[2 * n + 1]]);
    assert.ok(d <= tolerance, `${label}: center ${n} off by ${d} rad`);
  }
};

let checked = 0;
for (const cellRes of [15, 9, 4, 0]) {
  const hex = Array.from({ length: N }, (_, n) => h3.latLngToCell(coords[2 * n], coords[2 * n + 1], cellRes));
  const u64 = BigUint64Array.from(hex, big);
  const index = new ClusterIndex(u64);
  assert.equal(index.length, N);
  assert.equal(index.resolution, cellRes);
  for (let res = 0; res <= cellRes; res++) {
    const label = `cells res ${cellRes}, cluster res ${res}`;
    const got = cluster(u64, res);
    if (res % 3 === 0 || res === cellRes) same(got, reference(hex, res), label);
    same(cluster(hex, res), got, `${label} (strings)`, 0);
    same(index.cluster(res), got, `${label} (ClusterIndex)`);
    checked++;
  }
}
same(cluster(BigUint64Array.from(['85283473fffffff'].map(big)), 3), cluster([big('85283473fffffff')], 3), 'bigint array', 0);

// Points: clusters of their cells at `res`, centered on the points.
for (const pointRes of [15, 7, 0]) {
  const index = ClusterIndex.fromLatLngs(Float64Array.from(coords), { res: pointRes });
  assert.equal(index.resolution, pointRes);
  assert.equal(index.length, N);
  const hex = Array.from({ length: N }, (_, n) => h3.latLngToCell(coords[2 * n], coords[2 * n + 1], pointRes));
  for (const res of [0, Math.floor(pointRes / 2), pointRes]) {
    const groups = new Map();
    hex.forEach((c, n) => {
      const parent = h3.cellToParent(c, res);
      const g = groups.get(parent) ?? { count: 0, sum: [0, 0, 0], ids: [] };
      g.count++;
      g.sum = g.sum.map((x, i) => x + vec([coords[2 * n], coords[2 * n + 1]])[i]);
      g.ids.push(n);
      groups.set(parent, g);
    });
    const parents = [...groups.keys()].sort((a, b) => (big(a) < big(b) ? -1 : 1));
    const label = `points at res ${pointRes}, cluster res ${res}`;
    same(index.cluster(res), {
      cells: parents.map(big),
      counts: parents.map((p) => groups.get(p).count),
      centers: parents.flatMap((p) => {
        const [x, y, z] = groups.get(p).sum;
        return [(Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI, (Math.atan2(y, x) * 180) / Math.PI];
      }),
    }, label);
    for (const p of parents.slice(0, 50)) {
      assert.deepEqual(Array.from(index.members(p)).sort((a, b) => a - b), groups.get(p).ids, `${label}: members of ${p}`);
      assert.deepEqual(index.members(big(p)), index.members(p));
    }
    checked++;
  }
}
throws(() => ClusterIndex.fromLatLngs([0, 0, 1]), /flat \[lat, lng/);
throws(() => ClusterIndex.fromLatLngs([0, 0, NaN, 1]), /point 1/);
throws(() => ClusterIndex.fromLatLngs([0, 0], { res: 16 }), /res must be/);
throws(() => ClusterIndex.fromLatLngs([0, 0], 9), /options must be an object, like \{ res: 9 \}/);
throws(() => ClusterIndex.fromLatLngs([0, 0], { res: 5 }).members(h3.latLngToCell(0, 0, 6)), /finer than the index/);
throws(() => ClusterIndex.fromLatLngs([0, 0], { res: 5 }).members('nope'), /nope is not an H3 cell/);
assert.equal(ClusterIndex.fromLatLngs([]).length, 0);

// Properties: reduced over any range of the sorted inputs, in order. Each
// size around the block sizes (16, 256, 4096) splits ranges differently.
for (const n of [1, 2, 15, 16, 17, 255, 256, 257, 4095, 4096, 4097, 70000]) {
  const points = new Float64Array(2 * n);
  points.set(coords.slice(0, 2 * n));
  for (let p = coords.length / 2; p < n; p++) points.set([rnd() * 180 - 90, rnd() * 360 - 180], 2 * p);
  let maps = 0;
  const index = ClusterIndex.fromLatLngs(points, {
    res: 6,
    map: (i) => {
      maps++;
      return { n: 1, ids: [i], max: (i * 7919) % 1000 };
    },
    reduce: (acc, props) => {
      acc.n += props.n;
      acc.ids.push(...props.ids); // accumulators are the user's own objects
      acc.max = Math.max(acc.max, props.max);
    },
  });
  // Building reduces blocks of 16, 256...: each starts with a map.
  assert.ok(maps <= n + n / 15, `map is called ${maps} times to index ${n} points`);
  // Inputs in sorted order: members of each base cell, in cell order.
  const sorted = Array.from(index.cluster(0).cells).flatMap((c) => Array.from(index.members(c)));
  for (let res = 0; res <= 6; res++) {
    const label = `properties of ${n} points at res ${res}`;
    const { counts, properties } = index.cluster(res);
    assert.equal(properties.length, counts.length, label);
    assert.deepEqual(properties.flatMap((p) => p.ids), sorted, label);
    properties.forEach((p, k) => {
      assert.equal(p.n, counts[k], label);
      assert.equal(p.max, Math.max(...p.ids.map((i) => (i * 7919) % 1000)), label);
    });
  }
  // Blocks are never handed out to be changed.
  assert.deepEqual(index.cluster(0).properties.flatMap((p) => p.ids), sorted);
  checked++;
}
assert.equal('properties' in ClusterIndex.fromLatLngs(coords).cluster(0), false);
assert.equal('properties' in new ClusterIndex(['85283473fffffff']).cluster(0), false);
{
  const index = new ClusterIndex(['85283473fffffff', '8528340bfffffff'], { map: (i) => ({ i: [i] }), reduce: (a, b) => a.i.push(...b.i) });
  assert.deepEqual(index.cluster(0).properties, [{ i: [1, 0] }]);
}

// GeoJSON: points as [lng, lat], features without a geometry are left out,
// positions are those of the features.
{
  const features = [];
  for (let n = 0; n < N; n++) {
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [coords[2 * n + 1], coords[2 * n]] }, properties: { w: n % 10 } });
    if (n % 1000 === 0) features.push({ type: 'Feature', geometry: null, properties: { w: 1e6 } });
  }
  const ids = features.flatMap((f, i) => (f.geometry ? [i] : []));
  const index = ClusterIndex.fromGeoJSON({ type: 'FeatureCollection', features }, { res: 9, reduce: (acc, p) => (acc.w += p.w) });
  const plain = ClusterIndex.fromLatLngs(coords, { res: 9 });
  assert.equal(index.length, N);
  for (const res of [0, 4, 9]) {
    const got = index.cluster(res);
    same(got, plain.cluster(res), `GeoJSON, cluster res ${res}`, 0);
    got.cells.slice(0, 50).forEach((c, k) => {
      const members = Array.from(index.members(c));
      assert.deepEqual(members, Array.from(plain.members(c), (p) => ids[p]), `GeoJSON members of ${c.toString(16)}`);
      assert.equal(got.properties[k].w, members.reduce((w, i) => w + features[i].properties.w, 0));
    });
  }
  let n = 0;
  assert.ok(features.every((f) => f.properties.w === (f.geometry ? n++ % 10 : 1e6)), 'input properties are unchanged');
  const custom = ClusterIndex.fromGeoJSON(features, { res: 9, map: (p, i) => ({ id: i, w: p.w }), reduce: (a, b) => (a.w += b.w) });
  assert.deepEqual(custom.cluster(0).properties.map((p) => p.w), index.cluster(0).properties.map((p) => p.w));
  assert.equal('properties' in ClusterIndex.fromGeoJSON(features).cluster(0), false);
  assert.equal(ClusterIndex.fromGeoJSON([]).length, 0);
  const point = (coordinates) => ({ type: 'Feature', geometry: { type: 'Point', coordinates }, properties: null });
  assert.deepEqual(ClusterIndex.fromGeoJSON([point([1, 2])], { reduce: () => {} }).cluster(0).properties, [{}]);
  throws(() => ClusterIndex.fromGeoJSON(null), /FeatureCollection/);
  throws(() => ClusterIndex.fromGeoJSON([point([0, 0]), { geometry: { type: 'LineString', coordinates: [] } }]), /feature 1 is not a Point or a MultiPoint/);
  throws(() => ClusterIndex.fromGeoJSON([{ geometry: { type: 'MultiPoint' } }]), /feature 0 has no coordinates/);
  throws(() => ClusterIndex.fromGeoJSON([{ geometry: { type: 'MultiPoint', coordinates: [[0, 0], [1]] } }]), /feature 0 has no finite coordinates/);

  // minPoints, like with coordinates.
  for (const [bounds, zoom] of [[[-180, -90, 180, 90], 1], [[-130, 30, -110, 45], 5]]) {
    const got = ClusterIndex.fromGeoJSON(features, { res: 9, minPoints: 5, reduce: (acc, p) => (acc.w += p.w) }).clusterView(bounds, zoom);
    const want = ClusterIndex.fromLatLngs(coords, { res: 9, minPoints: 5 }).clusterView(bounds, zoom);
    for (const key of ['cells', 'counts', 'centers', 'memberCells', 'memberOffsets']) {
      assert.deepEqual(Array.from(got[key]), Array.from(want[key]), `GeoJSON minPoints, view ${bounds} z${zoom}: ${key}`);
    }
    assert.ok(Array.from(want.counts).some((n, i) => n === 1 && want.memberCells[want.memberOffsets[i]] >> 52n === 9n + 0x80n));
  }

  // GeoJSON output: clusters like supercluster's, single points as their features.
  const kinds = new Set();
  for (const [bounds, zoom] of [[[-180, -90, 180, 90], 0], [[-130, 30, -110, 45], 5], [[-122.5, 37.7, -122.4, 37.8], 14]]) {
    const index9 = ClusterIndex.fromGeoJSON(features, { res: 9, minPoints: 3, reduce: (acc, p) => (acc.w += p.w) });
    const got = index9.clusterView(bounds, zoom);
    const out = index9.features(got);
    assert.equal(out.length, got.counts.length);
    for (const f of out) kinds.add(f.properties.cluster === true);
    out.forEach((f, i) => {
      assert.equal(f.type, 'Feature');
      assert.equal(f.geometry.type, 'Point');
      if (got.counts[i] === 1) {
        assert.equal(f, features[index9.leaves(got, i)[0]], 'a single point is its feature');
        return;
      }
      assert.deepEqual(f.geometry.coordinates, [got.centers[2 * i + 1], got.centers[2 * i]]);
      assert.deepEqual(f.properties, { w: got.properties[i].w, cluster: true, cluster_id: i, point_count: got.counts[i], point_count_abbreviated: f.properties.point_count_abbreviated });
      assert.equal(f.id, i);
    });
  }
  assert.equal(kinds.size, 2, 'GeoJSON output has clusters and single points');
  {
    const many = (n) => ClusterIndex.fromLatLngs(new Float64Array(2 * n).fill(1), { res: 5 });
    const abbreviated = (n) => many(n).features(many(n).cluster(0))[0].properties.point_count_abbreviated;
    assert.deepEqual([2, 999, 1000, 1549, 9999, 10000, 12500].map(abbreviated), [2, 999, '1k', '1.5k', '10k', '10k', '13k']);
    // Coordinates or cells: a single point's id is its position, its properties its own.
    const points = ClusterIndex.fromLatLngs([10, 20, -30, 40], { map: (i) => ({ i }), reduce: () => {} });
    const out = points.features(points.clusterGlobe(0, 0, 180, 1)).sort((a, b) => a.id - b.id);
    assert.deepEqual(out.map((f) => [f.type, f.id, f.properties]), [['Feature', 0, { i: 0 }], ['Feature', 1, { i: 1 }]]);
    out.forEach((f, k) => {
      const [lng, lat] = f.geometry.coordinates;
      assert.ok(Math.abs(lat - [10, -30][k]) < 1e-12 && Math.abs(lng - [20, 40][k]) < 1e-12);
    });
    assert.deepEqual(new ClusterIndex(['85283473fffffff']).features(new ClusterIndex(['85283473fffffff']).cluster(5))[0].properties, {});
    throws(() => points.features({}), /clusters must be/);
  }

  // MultiPoints: a point per coordinate, with the feature's position and properties.
  const multi = [];
  const flat = [];
  const owner = [];
  for (let n = 0; n < N; ) {
    const size = n % 7; // 0 to 6 coordinates, or a Point
    const xy = [];
    for (let k = 0; k < Math.max(size, 1) && n < N; k++, n++) xy.push([coords[2 * n + 1], coords[2 * n]]);
    const f = multi.length;
    multi.push({ type: 'Feature', geometry: size ? { type: 'MultiPoint', coordinates: xy } : { type: 'Point', coordinates: xy[0] }, properties: { w: f } });
    for (const [lng, lat] of xy) flat.push(lat, lng), owner.push(f);
  }
  multi.push({ type: 'Feature', geometry: { type: 'MultiPoint', coordinates: [] }, properties: { w: -1 } });
  const byFeature = ClusterIndex.fromGeoJSON(multi, { res: 9, reduce: (acc, p) => (acc.w += p.w) });
  {
    // A single point of a MultiPoint: its own coordinates, the feature's id and properties.
    const tagged = multi.map((f, i) => ({ ...f, id: `f${i}` }));
    const index = ClusterIndex.fromGeoJSON(tagged, { res: 15, minPoints: 1000 });
    const view = index.clusterView([-180, -90, 180, 90], 2);
    let alone = 0;
    index.features(view).forEach((f, i) => {
      if (view.counts[i] > 1) return;
      const owner = tagged[index.leaves(view, i)[0]];
      if (owner.geometry.type === 'Point') return assert.equal(f, owner);
      alone++;
      assert.equal(f.id, owner.id);
      assert.equal(f.properties, owner.properties);
      assert.ok(owner.geometry.coordinates.some(([lng, lat]) => lng === f.geometry.coordinates[0] && lat === f.geometry.coordinates[1]));
    });
    assert.ok(alone > 100);
  }
  const byPoint = ClusterIndex.fromLatLngs(flat, { res: 9 });
  assert.equal(byFeature.length, flat.length / 2);
  for (const res of [0, 4, 9]) {
    const got = byFeature.cluster(res);
    same(got, byPoint.cluster(res), `MultiPoint, cluster res ${res}`, 0);
    got.cells.slice(0, 50).forEach((c, k) => {
      const members = Array.from(byFeature.members(c));
      assert.deepEqual(members, Array.from(byPoint.members(c), (p) => owner[p]), `MultiPoint members of ${c.toString(16)}`);
      assert.equal(got.properties[k].w, members.reduce((w, f) => w + f, 0));
    });
  }
  throws(() => ClusterIndex.fromGeoJSON([point([0, 0]), point([0])]), /feature 1 has no finite coordinates/);
  throws(() => ClusterIndex.fromGeoJSON([point([0, 0])], { res: 16 }), /res must be/);
  throws(() => ClusterIndex.fromGeoJSON([point([0, 0])], { map: (p) => p }), /map needs options.reduce/);
  throws(() => ClusterIndex.fromGeoJSON([point([0, 0])], { map: 3, reduce: () => {} }), /map must be a function/);
  throws(() => ClusterIndex.fromGeoJSON([point([0, 0])], { reduce: 'sum' }), /reduce must be a function/);
  throws(() => new ClusterIndex(['85283473fffffff'], { reduce: () => {} }), /map must be a function/);
  throws(() => new ClusterIndex(['85283473fffffff'], 'sum'), /options must be an object/);
}

// Cells: members are positions in the input.
{
  const hex = Array.from({ length: N }, (_, n) => h3.latLngToCell(coords[2 * n], coords[2 * n + 1], 9));
  const index = new ClusterIndex(hex);
  const { cells } = index.cluster(4);
  for (const c of cells.slice(0, 100)) {
    const want = hex.flatMap((h, n) => (h3.cellToParent(h, 4) === c.toString(16) ? [n] : []));
    assert.deepEqual(Array.from(index.members(c)).sort((a, b) => a - b), want, `members of ${c.toString(16)}`);
  }
}

// Cells of mixed resolutions.
const mixed = Array.from({ length: N }, (_, n) => h3.latLngToCell(coords[2 * n], coords[2 * n + 1], 3 + Math.floor(rnd() * 13)));
const mixedIndex = new ClusterIndex(mixed);
assert.equal(mixedIndex.resolution, 3);
for (const res of [0, 2, 3]) {
  const want = reference(mixed, res);
  same(cluster(mixed, res), want, `mixed resolutions, cluster res ${res}`);
  same(mixedIndex.cluster(res), want, `mixed resolutions, ClusterIndex res ${res}`);
  checked++;
}

// Errors.
throws(() => cluster(['85283473fffffff'], 6), /coarser than res 6/);
throws(() => cluster(['85283473fffffff'], 16), /res must be/);
throws(() => cluster(['not a cell'], 3), /cells\[0\]/);
throws(() => cluster([1.5], 3), /cells\[0\]/);
throws(() => cluster(null, 3), /cells must be/);
throws(() => cluster([h3.latLngToCell(0, 0, 15), '115283473fffffff'], 3), /cells\[1\]/); // vertex mode
// A pentagon's child in the deleted K direction (first digit 1).
const deleted = (big(h3.getPentagons(5)[0]) | (1n << 42n)).toString(16);
assert.equal(h3.isValidCell(deleted), false);
throws(() => cluster([deleted], 3), /cells\[0\] is not an H3 cell/);
throws(() => cellToLatLng(deleted), /is not an H3 cell/);
throws(() => cellToLatLng('nope'), /^TypeError: nope is not an H3 cell/);
throws(() => cellToLatLng(1n << 70n), /is not an H3 cell/);
throws(() => mixedIndex.cluster(4), /finer than the index \(3\)/);
throws(() => new ClusterIndex(['85283473fffffff', 'nope']), /cells\[1\]/);
assert.equal(cluster([], 4).cells.length, 0);
assert.equal(new ClusterIndex([]).cluster(4).cells.length, 0);
console.log(`cluster and ClusterIndex.cluster match h3-js (${checked} cases, ${N} cells each).`);
