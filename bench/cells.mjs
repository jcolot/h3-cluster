// latLngToCell and cellToLatLng vs h3-js, one call per point or cell.
//
//   npm run bench:cells
import { readFileSync } from 'node:fs';
import * as h3 from 'h3-js';
import { cellToLatLng, latLngToCell } from '../src/index.js';

let seed = 7;
const rnd = () => {
  // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
// Uniform on the sphere.
const N = 200000;
const lats = Float64Array.from({ length: N }, () => (Math.asin(2 * rnd() - 1) * 180) / Math.PI);
const lngs = Float64Array.from({ length: N }, () => rnd() * 360 - 180);

// What the calls return goes here, so that they are not optimized away.
let sink = 0;
const encodeAll = (fn, res) => {
  for (let n = 0; n < N; n++) sink += fn(lats[n], lngs[n], res).length;
};
const decodeAll = (fn, cells) => {
  for (let n = 0; n < N; n++) sink += fn(cells[n])[0];
};
const time = (fn) => {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
};
/** Median times of `a` and `b`, in µs per call, run in turns after a warm-up. */
const compare = (a, b, runs = 11) => {
  for (let r = 0; r < 3; r++) {
    a();
    b();
  }
  const t = [[], []];
  for (let r = 0; r < runs; r++) {
    t[0].push(time(a));
    t[1].push(time(b));
  }
  return t.map((times) => (1000 * times.sort((x, y) => x - y)[runs >> 1]) / N);
};

const { version } = JSON.parse(readFileSync(new URL('../node_modules/h3-js/package.json', import.meta.url), 'utf8'));
console.log(`${N / 1000}k random points, Node ${process.version}, h3-js ${version}, median of 11, µs per call\n`);
const row = (cells) => console.log(cells.map((c, i) => (i ? String(c).padStart(12) : c.padEnd(14))).join(''));
row(['', 'res', 'h3-cluster', 'h3-js', 'ratio']);
for (const res of [0, 5, 9, 15]) {
  const cells = Array.from(lats, (lat, n) => h3.latLngToCell(lat, lngs[n], res));
  for (const [name, ours, theirs] of [
    ['latLngToCell', () => encodeAll(latLngToCell, res), () => encodeAll(h3.latLngToCell, res)],
    ['cellToLatLng', () => decodeAll(cellToLatLng, cells), () => decodeAll(h3.cellToLatLng, cells)],
  ]) {
    const [a, b] = compare(ours, theirs);
    row([name, res, a.toFixed(2), b.toFixed(2), `${(b / a).toFixed(1)}x`]);
  }
}
if (!Number.isFinite(sink)) throw new Error('not a number');
