# h3-cluster

Cluster [H3](https://h3geo.org) cells for map markers, on flat maps and on globes, in plain JavaScript: no H3 library,
no WebAssembly, no dependencies, 8 KB gzipped.

```js
import { ClusterIndex } from 'h3-cluster';

const index = new ClusterIndex(cells); // H3 cells: BigUint64Array, hex strings or bigints

// A flat (Web Mercator) map: bounds, zoom, merge radius in pixels.
const flat = index.clusterView([south, west, north, east], zoom, 40);

// A globe map, as MapLibre, Mapbox or deck.gl draw it.
const globe = index.clusterGlobeView({ lat, lng, zoom, width, height, radius: 40 });

// Each cluster: its cell, its number of input cells, and its center.
for (let i = 0; i < globe.counts.length; i++) {
  const [lat, lng] = [globe.centers[2 * i], globe.centers[2 * i + 1]];
  drawMarker(lat, lng, globe.counts[i]);
}
```

- **Globes.** Clusters merge by distance along the sphere, with the pixel radius of the renderer's globe at the zoom.
- **Poles and the antimeridian.** Centers are means of unit vectors, not of latitudes and longitudes: a cluster across
  the antimeridian or around a pole has its center where its cells are.
- **H3 cells in, H3 cells out.** Data indexed by DuckDB, BigQuery, PostGIS or an API needs no coordinates. Each cluster
  is an H3 cell, and lists the cells it merged: expand it, or fetch its data.
- **Fast to build.** The cells are sorted once: 0.6 s for a million, 6 times faster than supercluster.
- **Stable.** Clusters are made of fixed H3 cells, and a margin around the view keeps those inside it from changing
  when the map moves. They change smoothly with fractional zooms, and keep merging at any zoom.

## Install

```sh
npm install h3-cluster
```

An ES module, with TypeScript types, for browsers and Node 18 or later.

## Usage with MapLibre

```js
import { ClusterIndex } from 'h3-cluster';

const index = new ClusterIndex(cells);

function update() {
  const { lat, lng } = map.getCenter();
  const zoom = map.getZoom();
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const bounds = map.getBounds();
  const clusters = map.getProjection()?.type === 'globe'
    ? index.clusterGlobeView({ lat, lng, zoom, width, height, renderer: 'maplibre' })
    : index.clusterView([bounds.getSouth(), bounds.getWest(), bounds.getNorth(), bounds.getEast()], zoom + 1);
  map.getSource('clusters').setData({
    type: 'FeatureCollection',
    features: Array.from(clusters.counts, (count, i) => ({
      type: 'Feature',
      properties: { count, cell: clusters.cells[i].toString(16) },
      geometry: { type: 'Point', coordinates: [clusters.centers[2 * i + 1], clusters.centers[2 * i]] },
    })),
  });
}
map.on('moveend', update);
```

`clusterView` takes a zoom for 256-pixel tiles, like Leaflet and Google Maps: add 1 to the zoom of MapLibre and Mapbox,
whose tiles are 512 pixels.

## API

### `new ClusterIndex(cells)`

Sorts `cells`: a `BigUint64Array`, or an array of hex strings or bigints. They can have any resolution; clusters can be
at most as fine as the coarsest of them (`index.resolution`). `index.length` is the number of cells.

Every clustering method returns typed arrays, one entry per cluster:

| | |
| --- | --- |
| `cells` | `BigUint64Array`: the H3 cell of each cluster. |
| `counts` | `Uint32Array`: the number of input cells in it. |
| `centers` | `Float64Array`: `[lat, lng, lat, lng, ...]` in degrees, the mean position of its cells on the sphere. |
| `memberCells` | `BigUint64Array`: the cells the clusters merged, one cluster after the other (views only). |
| `memberOffsets` | `Uint32Array`: cluster `i` owns `memberCells` from `memberOffsets[i]` to `memberOffsets[i + 1]`. |

### `index.clusterView(bounds, zoom, radius = 40)`

Clusters what a flat (Web Mercator) map shows. `bounds` is `[south, west, north, east]` in degrees, and can cross the
antimeridian (`west > east`, or longitudes beyond 180). `zoom` is for 256-pixel tiles.

From the largest to the smallest, each cluster absorbs those within `radius` pixels. Clusters are returned in that
order, if their center is in `bounds`.

### `index.clusterGlobeView({ lat, lng, zoom, width, height, radius, renderer, fov })`

Clusters what a globe map shows, looking straight down at `lat`, `lng`, at the renderer's `zoom` (512-pixel tiles), on a
map of `width` × `height` CSS pixels. The merge distance, `radius` pixels (default 40), is exact at the center of the
map; towards the horizon, the same distance looks shorter.

- `renderer`: how the globe's size depends on the zoom. `"maplibre"` (default) and `"deck.gl"` scale it with the
  latitude of the center, like their Web Mercator maps; `"mapbox"` does so only from zoom 3 to 5.
- `fov`: the vertical field of view in degrees, 36.87 by default, like the three renderers.

The result also has `viewRadius` and `mergeRadius`: the angles, in degrees, from the center of the map to its corners,
and of the merge distance. Tilt and rotation are not taken into account.

### `index.clusterGlobe(lat, lng, viewRadius, mergeRadius)`

The same, with angles in degrees: the circle of `viewRadius` around `lat`, `lng` (180 for the whole globe), merging
clusters within `mergeRadius` of each other along the sphere.

### `index.cluster(res)`

Groups the cells by their parent at resolution `res`, in ascending cell order.

### `cluster(cells, res)` and `cellToLatLng(cell)`

`cluster` groups cells by parent in one pass, without sorting them: faster to cluster once at a coarse resolution.
`cellToLatLng` returns a cell's center, `[lat, lng]` in degrees.

## How it works

**Cell centers.** Each cell is decoded from its bits, like H3 does: from its base cell, each digit moves it on a face of
an icosahedron, with the pentagon rotations and the moves to the next face. On a face, H3's projection (gnomonic) maps
the cell to a point of the face's tangent plane, linearly. The center is that point, normalized: a unit vector, without
trigonometry. Close to the poles, this is more precise than H3's own `cellToLatLng` (to 1e-9 radians, about 8 mm), whose
latitude comes from an `asin` close to 1.

**The index.** Sorted by base cell and digits, the cells of any parent are next to each other: one range, found by
binary search. Running totals of the centers give the sum of any range in constant time.

**A view.** The index keeps the cells in and around the view, skipping the others by base cell and then by digit. It
groups them by cells about one resolution smaller than the merge radius: on flat maps, finer towards the poles, where
Mercator stretches the map. Then, from the largest to the smallest, each group absorbs those within the merge radius:
on screen for flat maps, along the sphere for globes. A margin of 4 radii around the view keeps the clusters inside it
the same when the map moves.

## Performance

1M points around 500 cities (10% in the city on screen, 20% uniform), as res-15 cells, in a 1280 × 800 window with a
40-pixel radius, Node 22 on an Apple M1 Pro (`npm run bench`). PointIndex is the same algorithm, in Rust compiled to
WebAssembly, in [h3o-wasm](https://github.com/jcolot/h3o-wasm).

| | h3-cluster | h3o-wasm PointIndex | supercluster |
| --- | --- | --- | --- |
| Build | 0.57 s | 0.68 s | 3.9 s |
| Flat view, zoom 4–16 | 0.28–3.8 ms | 0.32–3.4 ms | 0.01–0.15 ms |
| Globe view, zoom 0–16 | 0.16–9 ms | similar | no globe |

supercluster merges the clusters of every zoom when it builds, so its views only look them up. Here, each view merges
what it shows, a few thousand groups: a few milliseconds at most, once per map move.

`cluster(cells, res)` on 1M cells (`npm run bench:cluster`): 0.3 to 1 s, 1.5 to 3 times faster than `h3-js`
`cellToParent` and `cellToLatLng` per cell.

## Accuracy

`npm test` checks:

- cell centers against `h3-js` on about 50,000 cells: every base cell, the pentagons with their neighbors and children,
  random cells at every resolution, and cells within millimeters of the poles;
- grouping by parent against `h3-js`, for cells of one resolution or mixed ones;
- views against brute force with `h3-js`, comparing every pair of clusters: 522 flat views and 480 globes, from zoom 0 to
  21, over the poles, the antimeridian and a pentagon; and the globe angles against the renderers' formulas, for 840
  globe views.

## License

BSD-3-Clause. The tables of base cells and faces come from [h3o](https://github.com/HydroniumLabs/h3o) (BSD-3-Clause),
a Rust port of [H3](https://github.com/uber/h3) (Apache-2.0, see `LICENSE-H3`). This package is not affiliated with
Uber or the H3 project.
