// cluster(cells, res) vs h3-js vs h3o-wasm, on 1M cells.
//
//   npm run bench:cluster
import * as h3 from 'h3-js';
import * as h3o from 'h3o-wasm/sync';
import { cluster, ClusterIndex } from '../src/index.js';

let seed = 5;
const rnd = () => {
  // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const N = 1e6;
const cities = Array.from({ length: 300 }, () => [rnd() * 120 - 60, rnd() * 360 - 180]);
const coords = new Float64Array(2 * N);
for (let n = 0; n < N; n++) {
  const [lat, lng] = cities[Math.floor(rnd() * cities.length)];
  coords[2 * n] = Math.max(-89, Math.min(89, lat + gauss() * 2));
  coords[2 * n + 1] = lng + gauss() * 2;
}

const median = (fn, runs = 5) => {
  fn();
  const t = [];
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    fn();
    t.push(performance.now() - t0);
  }
  return t.sort((a, b) => a - b)[runs >> 1];
};
const pad = (cells) => cells.map((c, i) => String(c).padStart(i < 2 ? 6 : 14)).join('');

console.log(`${N / 1e6}M cells around 300 cities, Node ${process.version}, median of 5`);
console.log('h3-js: cellToParent + cellToLatLng per cell; h3o-wasm: cellsToLatLngsU64 + PointIndex.cluster\n');
console.log(pad(['cells', 'res', 'clusters', 'cluster()', 'ClusterIndex', 'h3-js', 'h3o-wasm']));
for (const cellRes of [9, 15]) {
  const cells = h3o.latLngToCellsU64(coords, cellRes);
  const hex = Array.from(cells, (c) => c.toString(16));
  for (const res of [3, 6]) {
    const n = cluster(cells, res).counts.length;
    const once = median(() => cluster(cells, res));
    const indexed = median(() => new ClusterIndex(cells).cluster(res));
    const js = median(() => {
      const groups = new Map();
      for (const c of hex) {
        const p = h3.cellToParent(c, res);
        const [lat, lng] = h3.cellToLatLng(c);
        const [cl, sl] = [Math.cos((lat * Math.PI) / 180), Math.sin((lat * Math.PI) / 180)];
        const g = groups.get(p) ?? groups.set(p, [0, 0, 0]).get(p);
        g[0] += cl * Math.cos((lng * Math.PI) / 180);
        g[1] += cl * Math.sin((lng * Math.PI) / 180);
        g[2] += sl;
      }
      return groups;
    }, 3);
    const wasm = median(() => {
      const index = new h3o.PointIndex(h3o.cellsToLatLngsU64(cells), cellRes);
      const out = index.cluster(res);
      index.free();
      return out;
    });
    console.log(pad([cellRes, res, n, ...[once, indexed, js, wasm].map((t) => `${t.toFixed(0)} ms`)]));
  }
}
