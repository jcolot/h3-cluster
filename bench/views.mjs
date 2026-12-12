// h3-cluster vs h3o-wasm's PointIndex vs supercluster, on map views.
//
//   npm run bench                  # 1M points
//   node bench/views.mjs 4         # 4M points
//
// The points are clustered around cities, with 10% in the city on screen and
// 20% uniform. Every library takes the points; h3-cluster also their res-15
// cells, for the build time.
// supercluster computes the clusters of every zoom up front; the others sort
// once, and cluster a view when asked.
import * as h3o from 'h3o-wasm/sync';
import Supercluster from 'supercluster';
import { ClusterIndex } from '../src/index.js';

const N = Number(process.argv[2] ?? 1) * 1e6;
const RADIUS = 40;
const [WIDTH, HEIGHT] = [1280, 800];
const CITY = [48.85, 2.35];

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
  const [lat, lng] = i % 10 === 1 ? CITY : cities[Math.floor(rnd() * cities.length)];
  coords[2 * i] = uniform ? rnd() * 140 - 70 : lat + gauss() * 0.15;
  coords[2 * i + 1] = uniform ? rnd() * 360 - 180 : lng + gauss() * 0.2;
}

const project = (lat, lng, zoom) => {
  const size = 256 * 2 ** zoom;
  const sin = Math.sin((lat * Math.PI) / 180);
  return [(lng / 360 + 0.5) * size, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size];
};
const unproject = (x, y, zoom) => {
  const size = 256 * 2 ** zoom;
  return [(Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / size))) * 180) / Math.PI, (x / size - 0.5) * 360];
};
/** The window centered on the city: [south, west, north, east]. */
const view = (zoom) => {
  const [x, y] = project(...CITY, zoom);
  const [north, west] = unproject(x - WIDTH / 2, y - HEIGHT / 2, zoom);
  const [south, east] = unproject(x + WIDTH / 2, y + HEIGHT / 2, zoom);
  return [south, west, north, east];
};
const time = (fn) => {
  const t0 = performance.now();
  const result = fn();
  return [performance.now() - t0, result];
};
const median = (fn) => {
  for (let i = 0; i < 10; i++) fn();
  return Array.from({ length: 21 }, () => time(fn)[0]).sort((a, b) => a - b)[10];
};
const row = (cells) => cells.map((c, i) => String(c).padStart(i ? 14 : 4)).join('');
const ms = (t) => (t === undefined ? '-' : `${t.toFixed(3)} ms`);

const cells = h3o.latLngToCellsU64(coords, 15);
const [cellsMs] = time(() => new ClusterIndex(cells));
const [indexMs, index] = time(() => ClusterIndex.fromLatLngs(coords));
const [pointMs, points] = time(() => new h3o.PointIndex(coords));
const features = Array.from({ length: N }, (_, i) => ({
  type: 'Feature',
  properties: {},
  geometry: { type: 'Point', coordinates: [coords[2 * i + 1], coords[2 * i]] },
}));
const [scMs, sc] = time(() => new Supercluster({ radius: RADIUS, extent: 256, maxZoom: 16 }).load(features));

console.log(`${N / 1e6}M points, ${WIDTH} × ${HEIGHT} window, ${RADIUS} px radius, Node ${process.version}\n`);
console.log(`build: h3-cluster ${indexMs.toFixed(0)} ms (${cellsMs.toFixed(0)} ms from the cells), PointIndex ${pointMs.toFixed(0)} ms, supercluster ${scMs.toFixed(0)} ms (from GeoJSON)\n`);
console.log('flat map (MapLibre zoom, with 512-pixel tiles)');
console.log(row(['zoom', 'clusters', 'h3-cluster', 'PointIndex', 'supercluster']));
for (let zoom = 3; zoom <= 15; zoom++) {
  // PointIndex and supercluster (extent 256) take zooms of 256-pixel tiles.
  const bounds = view(zoom + 1);
  const [south, west, north, east] = bounds;
  const box = [west, south, east, north];
  const n = index.clusterView(box, zoom, RADIUS).counts.length;
  console.log(row([zoom, n,
    ms(median(() => index.clusterView(box, zoom, RADIUS))),
    ms(median(() => points.clusterView(bounds, zoom + 1, RADIUS))),
    ms(median(() => sc.getClusters(box, zoom + 1)))]));
}

// PointIndex has globe views from h3o-wasm 0.12; supercluster has none.
const globes = typeof points.clusterGlobeView === 'function';
console.log('\nglobe (MapLibre zoom, looking straight down at the city)');
console.log(row(['zoom', 'clusters', 'h3-cluster', 'PointIndex']));
for (let zoom = 0; zoom <= 16; zoom += zoom < 4 ? 1 : 2) {
  const globe = { lat: CITY[0], lng: CITY[1], zoom, width: WIDTH, height: HEIGHT, radius: RADIUS };
  const n = index.clusterGlobeView(globe).counts.length;
  console.log(row([zoom, n,
    ms(median(() => index.clusterGlobeView(globe))),
    ms(globes ? median(() => points.clusterGlobeView(globe)) : undefined)]));
}
