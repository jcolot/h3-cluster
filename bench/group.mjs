// Groups on 1M points: about 200 "countries", the regions closest to 200
// random capitals. Views without groups, then with groups and separations.
//
//   npm run bench:group            # 1M points
//   node bench/group.mjs 4         # 4M points
import { ClusterIndex } from '../src/index.js';

const N = Number(process.argv[2] ?? 1) * 1e6;

let seed = 7;
const rnd = () => {
  // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const cities = Array.from({ length: 500 }, () => [rnd() * 110 - 50, rnd() * 300 - 150]);
const coords = new Float64Array(2 * N);
for (let i = 0; i < N; i++) {
  const uniform = i % 5 === 0;
  const [lat, lng] = cities[Math.floor(rnd() * cities.length)];
  coords[2 * i] = uniform ? rnd() * 140 - 70 : lat + gauss() * 0.15;
  coords[2 * i + 1] = uniform ? rnd() * 360 - 180 : lng + gauss() * 0.2;
}
const capitals = Array.from({ length: 200 }, () => [rnd() * 140 - 70, rnd() * 360 - 180]);
const country = new Uint8Array(N);
for (let i = 0; i < N; i++) {
  let best = Infinity;
  for (let c = 0; c < capitals.length; c++) {
    const d = (coords[2 * i] - capitals[c][0]) ** 2 + (coords[2 * i + 1] - capitals[c][1]) ** 2;
    if (d < best) [best, country[i]] = [d, c];
  }
}

const time = (fn) => {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
};
const ms = (t) => `${t.toFixed(t < 10 ? 2 : 0)} ms`;
const median = (list) => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)];
const views = [[[-180, -85, 180, 85], 2], [[-20, 30, 30, 60], 5], [[2, 48.5, 3, 49.2], 10]];
const globes = [[{ lat: 20, lng: 10, zoom: 1.5, width: 1280, height: 800 }], [{ lat: 45, lng: 5, zoom: 5, width: 1280, height: 800 }]];

console.log(`${(N / 1e6).toString()}M points, ${capitals.length} groups, Node ${process.version}\n`);
let plain;
let grouped;
console.log(`build without groups ${ms(time(() => (plain = ClusterIndex.fromLatLngs(coords))))}`);
console.log(`build with groups    ${ms(time(() => (grouped = ClusterIndex.fromLatLngs(coords, { group: (i) => country[i] }))))}\n`);
const run = (fn) => ms(median(Array.from({ length: 15 }, () => time(fn))));
const row = (label, index, options) => {
  const flat = views.map(([b, z]) => `${run(() => index.clusterView(b, z, 60, options))} (${index.clusterView(b, z, 60, options).counts.length})`);
  const globe = globes.map(([v]) => run(() => index.clusterGlobeView({ ...v, radius: 60, ...options })));
  console.log(`${label.padEnd(26)} ${flat.map((t) => t.padEnd(20)).join('')} ${globe.join('   ')}`);
};
console.log(`${''.padEnd(26)} ${views.map(([, z]) => `flat z${z} (clusters)`.padEnd(20)).join('')} globe z1.5 / z5`);
row('without groups', plain);
row('groups, separation ∞', grouped);
row('groups, separation 3', grouped, { separation: 3 });
row('groups, separation 1', grouped, { separation: 1 });
