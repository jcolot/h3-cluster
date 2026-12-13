// Filters on 1M points: a magnitude slider, and views of what it keeps.
//
//   npm run bench:filter           # 1M points
//   node bench/filter.mjs 4        # 4M points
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
// Magnitudes like earthquakes': each step of 1 is 10 times rarer.
const magnitude = new Float64Array(N);
for (let i = 0; i < N; i++) magnitude[i] = Math.round((2 - Math.log10(1 - rnd())) * 10) / 10;

const time = (fn) => {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
};
const ms = (t) => `${t.toFixed(t < 10 ? 2 : 0)} ms`;
const median = (list) => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)];
const views = [[[-180, -85, 180, 85], 2], [[-20, 30, 30, 60], 5], [[2, 48.5, 3, 49.2], 10]];

console.log(`${(N / 1e6).toString()}M points, Node ${process.version}\n`);
for (const props of [false, true]) {
  const options = props
    ? { map: (i) => ({ max: magnitude[i] }), reduce: (acc, p) => void (acc.max = Math.max(acc.max, p.max)) }
    : {};
  let index;
  const build = time(() => (index = ClusterIndex.fromLatLngs(coords, options)));
  console.log(props ? 'with a maximum of the magnitudes' : 'without properties');
  console.log(`  build ${ms(build)}`);
  let mag;
  console.log(`  dimension ${ms(time(() => (mag = index.dimension((i) => magnitude[i]))))}`);
  const viewTimes = () => views.map(([b, z]) => {
    const runs = Array.from({ length: 15 }, () => time(() => index.clusterView(b, z)));
    return ms(median(runs));
  });
  const before = viewTimes();
  console.log(`  first filterRange (sorts the values) ${ms(time(() => mag.filterRange(2.5, Infinity)))}`);
  // A slider, by steps of 0.1, up then down.
  const steps = [];
  for (let lo = 2.6; lo <= 6; lo += 0.1) steps.push(time(() => mag.filterRange(lo, Infinity)));
  for (let lo = 6; lo >= 2; lo -= 0.1) steps.push(time(() => mag.filterRange(lo, Infinity)));
  console.log(`  slider steps of 0.1: median ${ms(median(steps))}, slowest ${ms(Math.max(...steps))}`);
  console.log(`  filterFunction (every point) ${ms(time(() => mag.filterFunction((v) => v >= 4)))}`);
  const filtered = viewTimes();
  console.log(`  filterAll ${ms(time(() => mag.filterAll()))}`);
  console.log(`  views (world z2, Europe z5, Paris z10): ${before.join(', ')} unfiltered; ${filtered.join(', ')} with M ≥ 4 (${((100 * magnitude.filter((m) => m >= 4).length) / N).toFixed(1)}% of the points)\n`);
}
