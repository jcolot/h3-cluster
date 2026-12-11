// Type checks of index.d.ts: `npx tsc -p test`.
import { cellToLatLng, cluster, ClusterIndex, latLngToCell, type GlobeClusters, type ViewClusters } from 'h3-cluster';

const cells = new BigUint64Array([0x85283473fffffffn]);
const [lat, lng]: [number, number] = cellToLatLng('85283473fffffff');
const byParent = cluster(['85283473fffffff', 0x85283473fffffffn], 3);
byParent.counts satisfies Uint32Array;

const index = new ClusterIndex(cells);
const n: number = index.length + index.resolution + lat + lng;
const flat: ViewClusters = index.clusterView([45, -10, 50, 10], 6, 60);
const globe: GlobeClusters = index.clusterGlobeView({ lat: 48.85, lng: 2.35, zoom: 4, width: 1280, height: 800, renderer: 'mapbox' });
index.clusterGlobe(0, 0, 180, 5).memberOffsets satisfies Uint32Array;
globe.viewRadius satisfies number;
flat.memberCells satisfies BigUint64Array;

// @ts-expect-error: bounds need four numbers
index.clusterView([45, -10, 50], 6);
// @ts-expect-error: unknown renderer
index.clusterGlobeView({ lat: 0, lng: 0, zoom: 1, width: 1, height: 1, renderer: 'cesium' });
const cell: string = latLngToCell(48.85, 2.35, 9);
const points = ClusterIndex.fromLatLngs(new Float64Array([48.85, 2.35]), 12);
const ids: Uint32Array = points.members(points.cluster(3).cells[0]);
points.members(cell);
// @ts-expect-error: members takes one cell
points.members([cell]);
void n;
void ids;
