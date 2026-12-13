// packCircles on the clusters of a view: 2000 clusters of 3 to 12 categories.
//
//   npm run bench:pack
import { packCircles } from '../src/index.js';

let seed = 3;
const rnd = () => {
  // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const time = (fn) => {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
};
console.log(`Node ${process.version}`);
for (const k of [3, 5, 8, 12]) {
  // Counts of categories in clusters: a few large ones, a tail of small ones.
  const clusters = Array.from({ length: 2000 }, () => Array.from({ length: k }, () => Math.floor(rnd() ** 4 * 5000)));
  const run = () => clusters.forEach((counts) => packCircles(counts));
  for (let i = 0; i < 5; i++) run();
  const t = Array.from({ length: 15 }, () => time(run)).sort((a, b) => a - b)[7];
  console.log(`${String(k).padStart(2)} categories: ${t.toFixed(2)} ms for 2000 clusters, ${((1000 * t) / 2000).toFixed(1)} µs each`);
}
