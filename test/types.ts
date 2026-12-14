// Type checks of index.d.ts: `npx tsc -p test`.
import { cellToLatLng, cluster, ClusterIndex, latLngToCell, packCircles, packFeatures, type GlobeClusters, type ViewClusters } from 'h3-cluster';

const cells = new BigUint64Array([0x85283473fffffffn]);
const [lat, lng]: [number, number] = cellToLatLng('85283473fffffff');
const byParent = cluster(['85283473fffffff', 0x85283473fffffffn], 3);
byParent.counts satisfies Uint32Array;

const index = new ClusterIndex(cells);
const n: number = index.length + index.resolution + lat + lng;
const flat: ViewClusters = index.clusterView([-10, 45, 10, 50], 6, 60);
const globe: GlobeClusters = index.clusterGlobeView({ lat: 48.85, lng: 2.35, zoom: 4, width: 1280, height: 800, renderer: 'mapbox' });
index.clusterGlobe(0, 0, 180, 5).memberOffsets satisfies Uint32Array;
globe.viewRadius satisfies number;
flat.memberCells satisfies BigUint64Array;

// @ts-expect-error: bounds need four numbers
index.clusterView([-10, 45, 10], 6);
index.clusterView([[-10, 45], [10, 50]], 6) satisfies ViewClusters;
// @ts-expect-error: corners are [lng, lat]
index.clusterView([[-10, 45, 0], [10, 50]], 6);
// @ts-expect-error: unknown renderer
index.clusterGlobeView({ lat: 0, lng: 0, zoom: 1, width: 1, height: 1, renderer: 'cesium' });
const cell: string = latLngToCell(48.85, 2.35, 9);
const points = ClusterIndex.fromLatLngs(new Float64Array([48.85, 2.35]), { res: 12 });
// @ts-expect-error: no properties without reduce
points.cluster(3).properties;
// @ts-expect-error: options, not a resolution
ClusterIndex.fromLatLngs([48.85, 2.35], 12);
const ids: Uint32Array = points.members(points.cluster(3).cells[0]);
points.members(cell);
// @ts-expect-error: members takes one cell
points.members([cell]);
// Properties.
const weights = [3, 4];
const weighted = ClusterIndex.fromLatLngs([48.85, 2.35, 48.86, 2.36], {
  map: (i) => ({ sum: weights[i], max: weights[i] }),
  reduce: (acc, props) => {
    acc.sum += props.sum;
    acc.max = Math.max(acc.max, props.max);
  },
});
const sum: number = weighted.clusterView([-10, 45, 10, 50], 6).properties[0].sum;
weighted.clusterGlobeView({ lat: 0, lng: 0, zoom: 1, width: 1, height: 1 }).properties[0].max satisfies number;
const byCell = new ClusterIndex(cells, { map: (i) => ({ ids: [i] }), reduce: (acc, props) => void acc.ids.push(...props.ids) });
byCell.cluster(2).properties[0].ids satisfies number[];
new ClusterIndex(cells, {
  map: (i) => ({ ids: [i] }),
  // @ts-expect-error: props are read-only
  reduce: (acc, props) => void (props.ids = acc.ids),
});

// GeoJSON.
const airports = {
  type: 'FeatureCollection' as const,
  features: [{ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [2.55, 49.01] }, properties: { name: 'CDG', pax: 67 } }],
};
const geo = ClusterIndex.fromGeoJSON(airports, { map: (p) => ({ pax: p.pax }), reduce: (acc, p) => void (acc.pax += p.pax) });
geo.clusterGlobe(0, 0, 180, 10).properties[0].pax satisfies number;
const mag = geo.dimension((i) => airports.features[i].properties.pax);
mag.filterRange(10, Infinity).filterFunction((v) => v > 3) satisfies typeof mag;
// @ts-expect-error: a range of numbers
mag.filterRange('a', 'b');
geo.dimension((i) => airports.features[i].properties.name).filterRange('A', 'D');
mag.filterAll().dispose();
const copied = ClusterIndex.fromGeoJSON(airports.features, { res: 9, reduce: (acc, p) => void (acc.pax += p.pax) });
copied.cluster(0).properties[0].name satisfies string;
// @ts-expect-error: no properties without reduce
ClusterIndex.fromGeoJSON(airports).cluster(0).properties;
// @ts-expect-error: map needs reduce
ClusterIndex.fromGeoJSON(airports, { map: (p) => p });
// minPoints and MultiPoints.
const few = new ClusterIndex(cells, { minPoints: 5 });
// @ts-expect-error: no properties without reduce
few.cluster(0).properties;
new ClusterIndex(cells, { minPoints: 5, map: (i) => ({ i }), reduce: () => {} }).cluster(0).properties[0].i satisfies number;
ClusterIndex.fromLatLngs([48.85, 2.35], { res: 12, minPoints: 3 });
const stops = [{ geometry: { type: 'MultiPoint' as const, coordinates: [[2.35, 48.85], [2.36, 48.86]] }, properties: { line: 4 } }];
ClusterIndex.fromGeoJSON(stops, { minPoints: 3, reduce: (acc, p) => void (acc.line += p.line) }).clusterView([-10, 45, 10, 50], 6).properties[0].line satisfies number;
// @ts-expect-error: not a point geometry
ClusterIndex.fromGeoJSON([{ geometry: { type: 'LineString', coordinates: [[0, 0]] }, properties: {} }]);
// Leaves and GeoJSON output.
const view = weighted.clusterView([-10, 45, 10, 50], 6);
weighted.leaves(view, 0, Infinity, 0) satisfies Uint32Array;
for (const f of weighted.features(view)) {
  if (f.properties.cluster) f.properties.point_count_abbreviated satisfies number | string;
}
const first = weighted.features(view)[0];
if ('cluster_id' in first.properties) first.properties.sum satisfies number;
// @ts-expect-error: a result, not a cell
weighted.leaves(cell, 0);
void sum;
void n;
void ids;

// Packs of categories.
const pack = packCircles([10, 0, 3], { minRadius: 2, size: (n) => 4 * Math.sqrt(n) });
pack.extent satisfies number;
pack.x satisfies Float64Array;
const byCategory = ClusterIndex.fromLatLngs([48.85, 2.35], { map: () => ({ cats: [1, 0] }), reduce: (acc, p) => void acc.cats.forEach((_, c) => (acc.cats[c] += p.cats[c])) });
const flatView = byCategory.clusterView([-10, 45, 10, 50], 6);
const dots = packFeatures(flatView, (i) => flatView.properties[i].cats, { iconRadius: 16 });
dots[0].properties.iconOffset satisfies [number, number];
// @ts-expect-error: counts come from a function of the cluster
packFeatures(flatView, [1, 2]);

// Groups and separation.
const countries = ['FR', 'BE'];
const grouped = ClusterIndex.fromLatLngs([48.85, 2.35, 50.85, 4.35], { group: (i) => countries[i], map: (i) => ({ n: i }), reduce: (acc, p) => void (acc.n += p.n) });
const apart = grouped.clusterView([-10, 45, 10, 52], 4, 60, { separation: 3 });
apart.groups satisfies unknown[] | undefined;
apart.memberGroups satisfies unknown[] | undefined;
apart.properties[0].n satisfies number;
grouped.clusterGlobe(0, 0, 180, 5, { separation: Infinity });
grouped.clusterGlobeView({ lat: 0, lng: 0, zoom: 1, width: 1, height: 1, separation: 2 });
grouped.members(cell, 'FR') satisfies Uint32Array;
grouped.groups satisfies unknown[] | null;
// @ts-expect-error: separation is in an object
grouped.clusterView([-10, 45, 10, 52], 4, 60, 3);
ClusterIndex.fromGeoJSON<{ country: string }>([], { group: (properties) => properties.country });
// @ts-expect-error: a GeoJSON group takes the properties first
ClusterIndex.fromGeoJSON<{ country: string }>([], { group: (i: number) => i });
