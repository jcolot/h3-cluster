// Cell centers and grouping by parent, against h3-js.
//
//   node test/cells.mjs
import assert from 'node:assert/strict';
import * as h3 from 'h3-js';
import { cellToLatLng, cluster, ClusterIndex } from '../src/index.js';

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
throws(() => mixedIndex.cluster(4), /finer than the index \(3\)/);
throws(() => new ClusterIndex(['85283473fffffff', 'nope']), /cells\[1\]/);
assert.equal(cluster([], 4).cells.length, 0);
assert.equal(new ClusterIndex([]).cluster(4).cells.length, 0);
console.log(`cluster and ClusterIndex.cluster match h3-js (${checked} cases, ${N} cells each).`);
