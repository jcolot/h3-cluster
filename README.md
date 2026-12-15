# h3-cluster

Cluster points or [H3](https://h3geo.org) cells for map markers, on flat maps and on globes, in plain JavaScript: no H3
library, no WebAssembly, no dependencies, 18 KB gzipped.

```js
import { ClusterIndex } from 'h3-cluster';

const index = ClusterIndex.fromLatLngs(coords); // points: [lat, lng, lat, lng, ...]
// or: ClusterIndex.fromGeoJSON(features)       // GeoJSON points
// or: new ClusterIndex(cells)                  // H3 cells: BigUint64Array, hex strings or bigints

// A flat (Web Mercator) map: bounds, MapLibre zoom, merge radius in pixels.
const flat = index.clusterView([west, south, east, north], zoom, 40);

// A globe map, as MapLibre, Mapbox or deck.gl draw it.
const globe = index.clusterGlobeView({ lat, lng, zoom, width, height, radius: 40 });

// Each cluster: its cell, its number of points or cells, and its center.
for (let i = 0; i < globe.counts.length; i++) {
  const [lat, lng] = [globe.centers[2 * i], globe.centers[2 * i + 1]];
  drawMarker(lat, lng, globe.counts[i]);
}
```

- **Globes.** Clusters merge by distance along the sphere, with the pixel radius of the renderer's globe at the zoom.
- **Poles and the antimeridian.** Centers are means of unit vectors, not of latitudes and longitudes: a cluster across
  the antimeridian or around a pole has its center where its cells are.
- **Points or H3 cells.** Points are indexed by their H3 cell. Data already indexed by DuckDB, BigQuery, PostGIS or an
  API needs no coordinates. Each cluster is an H3 cell, and lists the cells it merged: expand it, or get its points.
- **Properties.** Sums, maxima or anything else of each cluster's points, with `map` and `reduce` like supercluster.
- **Filters.** Ranges and functions of the points' values, like crossfilter: moving a slider updates the index in a
  few milliseconds, without rebuilding it, and the clusters and their properties count only the points kept.
- **Groups.** Countries, categories or any other key, clustered in one index: groups merge only within
  `radius / separation`, so Martinique stays apart from France while groups that almost overlap still merge.
  supercluster counts categories with `map` and `reduce` but merges them all. Keeping them apart there takes one index
  per category, with no setting in between.
- **Fast to build.** The points are sorted once: about 0.5 s for a million, 8 times faster than supercluster (0.3 s
  from cells).
- **Stable.** Clusters are made of fixed H3 cells, and a margin around the view keeps those inside it from changing
  when the map moves. They change smoothly with fractional zooms, and keep merging at any zoom.

## Demo

`npm run demo` serves [`demo/power-plants.html`](demo/power-plants.html) at http://localhost:8080: the 35,000 plants
of the WRI Global Power Plant Database, on a flat map or a globe: each cluster as its fuels, in dots packed by
`packFeatures`, a donut or a bar chart with one bar per fuel; or every plant on its own, without clustering, to compare.
Filters on fuel, capacity and commissioning year; clusters by country, with a separation slider. It loads the data from GitHub and MapLibre GL JS 6 from unpkg.

## Install

```sh
npm install h3-cluster
```

An ES module, with TypeScript types, for browsers and Node 18 or later.

## Usage with MapLibre

```js
import { ClusterIndex } from 'h3-cluster';

const index = ClusterIndex.fromGeoJSON(points, { minPoints: 3 });
let clusters;

function update() {
  const { lat, lng } = map.getCenter();
  const zoom = map.getZoom();
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  clusters = map.getProjection()?.type === 'globe'
    ? index.clusterGlobeView({ lat, lng, zoom, width, height, renderer: 'maplibre' })
    : index.clusterView(map.getBounds().toArray(), zoom);
  // Like supercluster's getClusters: clusters with point_count, and the points' own features.
  map.getSource('clusters').setData({ type: 'FeatureCollection', features: index.features(clusters) });
}
map.on('moveend', update);

map.on('click', 'clusters', (e) => {
  const { cluster_id } = e.features[0].properties;
  const first = index.leaves(clusters, cluster_id, 20); // the first 20 points
  showList(Array.from(first, (i) => points.features[i]));
});
```

`cluster_id` is the cluster's position in the result: keep the latest result to look its points up.

`clusterView` and `clusterGlobeView` take MapLibre's zoom, for 512-pixel tiles, like Mapbox and deck.gl: with Leaflet or
Google Maps, whose tiles are 256 pixels, subtract 1.

## Properties

Like supercluster, `map` gives the properties of a point, and `reduce` adds those of a point or of a group into a
cluster's. Each result then has `properties`, one object per cluster:

```js
const airports = await (await fetch('airports.geojson')).json();
const index = ClusterIndex.fromGeoJSON(airports, {
  map: (props) => ({ passengers: props.passengers, busiest: props.passengers }),
  reduce: (acc, props) => {
    acc.passengers += props.passengers;
    acc.busiest = Math.max(acc.busiest, props.busiest);
  },
});
const { counts, properties } = index.clusterView(bounds, zoom);
```

`reduce` must give the same result in any grouping and order, like a sum or a maximum. The index reduces blocks of 16,
256, 4096... points when it builds, so a cluster takes a few dozen `reduce` calls, however many points it has. `acc`
always comes from a `map` call made for that cluster, so `reduce` can change anything in it, even arrays; `props`, which
can be a block, must not be changed.

## Filters

`dimension(value)` filters the points or cells by a value, like a crossfilter dimension. Views, `cluster`, `leaves`,
`members` and `features` then leave out what any dimension filters out, and each cluster's properties are those of the
points kept:

```js
const quakes = await (await fetch('earthquakes.geojson')).json();
const index = ClusterIndex.fromGeoJSON(quakes, {
  map: (props) => ({ maxMag: props.mag }),
  reduce: (acc, props) => { acc.maxMag = Math.max(acc.maxMag, props.maxMag); },
});
const mag = index.dimension((i) => quakes.features[i].properties.mag);
const type = index.dimension((i) => quakes.features[i].properties.type);

slider.oninput = () => {
  mag.filterRange(Number(slider.value), Infinity); // magnitude 4.5 and more
  update();                                        // a new view, as above
};
type.filterFunction((t) => t === 'earthquake');
```

`filterRange` changes only the points between the old and the new bounds: a slider step on 1M points takes a few
milliseconds. `filterFunction` goes through every point. Results from before a change still work with `leaves` and
`features`, which give the points kept now: take a new view after a change.

## Groups

`group` puts each point or cell in a group, such as its country: views cluster each group on its own, and merge
clusters of different groups only within the merge radius divided by `separation`:

```js
const index = ClusterIndex.fromGeoJSON(plants, { group: (props) => props.country });

index.clusterView(bounds, zoom, 60);                     // never across borders (separation: Infinity)
index.clusterView(bounds, zoom, 60, { separation: 3 });  // across borders within 20 pixels
index.clusterView(bounds, zoom, 60, { separation: 1 });  // borders only split cells
```

Distance still decides: a group is not one cluster. The points of a country far from each other, such as Martinique
and mainland France, merge only when they are within the radius, like any others. In between, clusters near a border
take their own country's points first, rather than those of the larger cluster across it. Each cluster has the group
of its largest member in `groups`, and its member cells have theirs in `memberGroups`: a cell on a border can be in
clusters of each of its groups. Groups cost little: on 1M points in 200 groups, views take the same time.

## Categories

Instead of one circle, a cluster can show one dot per category, packed around its center, with each dot's area in
proportion to its share of the points. Count the categories with `map` and `reduce`, then `packFeatures` turns a
view into one feature per dot:

```js
import { ClusterIndex, packFeatures } from 'h3-cluster';

const FUELS = ['Solar', 'Wind', 'Hydro', 'Gas', 'Coal', 'Nuclear', 'Other'];
const COLORS = ['#edc948', '#76b7b2', '#4e79a7', '#f28e2b', '#59504a', '#b07aa1', '#bab0ac'];
const fuel = (p) => {
  const c = FUELS.indexOf(p.primary_fuel);
  return c < 0 ? FUELS.length - 1 : c; // anything else: Other
};
const index = ClusterIndex.fromGeoJSON(plants, {
  map: (p) => ({ fuels: FUELS.map((_, c) => +(fuel(p) === c)) }),
  reduce: (acc, p) => p.fuels.forEach((n, c) => (acc.fuels[c] += n)),
});

// A circle icon of radius 32 per category, drawn by a symbol layer.
function circleImage(radius, color) {
  const context = Object.assign(document.createElement('canvas'), { width: 2 * radius, height: 2 * radius }).getContext('2d');
  context.fillStyle = color;
  context.arc(radius, radius, radius - 1, 0, 2 * Math.PI);
  context.fill();
  return context.getImageData(0, 0, 2 * radius, 2 * radius);
}
FUELS.forEach((_, c) => map.addImage(`dot-${c}`, circleImage(32, COLORS[c])));
map.addLayer({
  id: 'dots', type: 'symbol', source: 'dots',
  layout: {
    'icon-image': ['concat', 'dot-', ['to-string', ['get', 'category']]],
    'icon-size': ['get', 'iconSize'],
    'icon-offset': ['get', 'iconOffset'], // pixels, divided by the icon size
    'icon-allow-overlap': true,
    'icon-ignore-placement': true,
  },
});

function update() {
  const view = index.clusterView(map.getBounds().toArray(), map.getZoom(), 60);
  const dots = packFeatures(view, (i) => view.properties[i].fuels, { iconRadius: 32 });
  map.getSource('dots').setData({ type: 'FeatureCollection', features: dots });
}
```

The offsets are in pixels, so the dots keep their places while the map zooms. Packs are larger than single circles:
merge clusters from about twice the `extent` of a typical pack (60 pixels here), or they overlap.

The layout is fixed, without search, so that a category stays on the same side of its clusters, and a small change of
the counts moves the dots a little: the large categories go around a ring in their order, from the top, clockwise,
each touching the next, with the largest in the middle if that makes the pack smaller; each small one goes in the
direction of its place between them, as close to the center as it fits. A pack of 8 categories takes about 4 µs.

## API

### `ClusterIndex.fromLatLngs(coords, { res, minPoints, map, reduce, group })`

Sorts points, a flat `[lat, lng, lat, lng, ...]` array in degrees, by their H3 cell at `res` (default 15): clusters can
be at most that fine (`index.resolution`). Cluster centers are the mean of the points. `map(index)` gives the
properties of the point at `index`, as a new object, and `group(index)` its group, any value compared like `Map` keys.

### `ClusterIndex.fromGeoJSON(points, { res, minPoints, map, reduce, group })`

The same, for GeoJSON points: a FeatureCollection or an array of features, with coordinates `[lng, lat]`. A MultiPoint
is one point per coordinate, each with the feature's properties and position. Features without a geometry are left
out; geometries other than Point and MultiPoint are an error. `map(properties, index)` gives the
properties of a feature; without it, `reduce` gets a copy of each feature's properties. `group(properties, index)` gives
its group. Positions, as in `members`, are those of the features.

### `new ClusterIndex(cells, { minPoints, map, reduce, group })`

Sorts `cells`: a `BigUint64Array`, or an array of hex strings or bigints. They can have any resolution; clusters can be
at most as fine as the coarsest of them (`index.resolution`). Cluster centers are the mean of the cells' centers.
`map(index)` gives the properties of the cell at `index`, as a new object, and `group(index)` its group.

`minPoints` (default 2) is the smallest cluster that views show, like in supercluster. A cluster of fewer points or
cells is shown as those of them inside the view, each with a count of 1, at its own position, in place of the cluster.
Its cell is the point's cell at `index.resolution`, which other points of the cluster can share. `cluster(res)` does not
use it.

`index.length` is the number of points or cells. Every clustering method returns typed arrays, one entry per cluster:

| | |
| --- | --- |
| `cells` | `BigUint64Array`: the H3 cell of each cluster. |
| `counts` | `Uint32Array`: the number of points or cells in it. |
| `centers` | `Float64Array`: `[lat, lng, lat, lng, ...]` in degrees, the mean position of its points on the sphere. |
| `memberCells` | `BigUint64Array`: the cells the clusters merged, one cluster after the other (views only). |
| `memberOffsets` | `Uint32Array`: cluster `i` owns `memberCells` from `memberOffsets[i]` to `memberOffsets[i + 1]`. |
| `properties` | An array: the properties of each cluster, with `map` and `reduce`. |
| `groups` | An array: the group of each cluster, that of its largest member, with `group`. |
| `memberGroups` | An array: the group of each of `memberCells`, with `group` (views only). |

`index.groups` lists the groups, in the order they first come in the input (`null` without `group`).

### `index.clusterView(bounds, zoom, radius = 40, { separation })`

Clusters what a flat (Web Mercator) map shows. `bounds` is `[west, south, east, north]` in degrees, like GeoJSON and
supercluster, or `[[west, south], [east, north]]` like MapLibre's `getBounds().toArray()`. It can cross the antimeridian
(`west > east`, or longitudes beyond 180). `zoom` is for 512-pixel tiles, like MapLibre's: subtract 1 for Leaflet.

From the largest to the smallest, each cluster absorbs those within `radius` pixels, or `radius / separation` for
those of another group (`separation` is a number >= 1, Infinity by default: never). Clusters are returned in that
order, if their center is in `bounds`.

### `index.clusterGlobeView({ lat, lng, zoom, width, height, radius, renderer, fov, separation })`

Clusters what a globe map shows, looking straight down at `lat`, `lng`, at the renderer's `zoom` (512-pixel tiles), on a
map of `width` × `height` CSS pixels. The merge distance, `radius` pixels (default 40), is exact at the center of the
map; towards the horizon, the same distance looks shorter.

- `renderer`: how the globe's size depends on the zoom. `"maplibre"` (default) and `"deck.gl"` scale it with the
  latitude of the center, like their Web Mercator maps; `"mapbox"` does so only from zoom 3 to 5.
- `fov`: the vertical field of view in degrees, 36.87 by default, like the three renderers.

The result also has `viewRadius` and `mergeRadius`: the angles, in degrees, from the center of the map to its corners,
and of the merge distance. Tilt and rotation are not taken into account.

### `index.clusterGlobe(lat, lng, viewRadius, mergeRadius, { separation })`

The same, with angles in degrees: the circle of `viewRadius` around `lat`, `lng` (180 for the whole globe), merging
clusters within `mergeRadius` of each other along the sphere.

### `index.cluster(res)`

Groups the points or cells by their H3 cell at resolution `res`, in ascending cell order; with `group`, by group and
cell, in group then cell order.

### `index.leaves(clusters, i, limit = 10, offset = 0)`

Positions, in the input, of the points or cells of cluster `i` of `clusters`, a result of this index, like
supercluster's `getLeaves`: `limit` of them (`Infinity` for all), after skipping `offset`, in cell order. For a copy of
a result, such as one sent from a worker, it uses the result's `memberCells`: a point shown alone because of
`minPoints` then gives all those of its cell.

### `index.features(clusters)`

`clusters` as an array of GeoJSON point features, like supercluster's `getClusters`. Clusters of 2 or more have their
properties and `cluster: true`, `cluster_id` (also their `id`: their position in `clusters`), `point_count` and
`point_count_abbreviated`. A single point is its feature from `fromGeoJSON`, or for a point of a MultiPoint, a Point
feature with its coordinates and the feature's `id` and properties. From coordinates or cells, a single point's `id` is
its position in the input, and its properties are its own (`{}` without `map` and `reduce`).

### `index.dimension(value)`

A filter on a value of each point or cell: `value(index)` gives that of the input at `index` (a feature's position, for
`fromGeoJSON`), a number or anything compared with `<`. An index has at most 32 dimensions at a time. Each method
returns the dimension:

- `filterRange(lo, hi)`: keeps the values at least `lo` and less than `hi`, like crossfilter. Values `undefined`, `null`
  or `NaN` are left out.
- `filterFunction(fn)`: keeps the inputs for which `fn(value)` is truthy.
- `filterAll()`: removes the filter.
- `dispose()`: removes the filter and frees the dimension.

### `index.members(cell, group)`

Positions, in the input, of the points or cells inside `cell` (a hex string or a bigint): a cluster's cell, or one of
its `memberCells`, to list what a cluster contains. With groups, those of `group` only, if given: that of the cell in
`memberGroups`.

### `packCircles(counts, { size, minRadius })`

One circle per category of a cluster: `counts[c]` points of category `c`, none for 0. `size(total)` is the radius in
pixels of a circle of all the points (default `8 + 6 log10(total)`: 8 for 1 point, 20 for 100, 32 for 10,000), which
the categories share in proportion to their counts; `minRadius` is the smallest circle (default 2.5). Returns `x`,
`y` (pixels from the cluster's center, y down) and `r` for each category, and `extent`, the radius of a circle
around them all.

### `packFeatures(clusters, counts, { size, minRadius, iconRadius })`

A view as GeoJSON points, one per category of each cluster, at its center: `counts(i)` gives the counts by category of
cluster `i`. Each has the properties `cluster_id`, `point_count`, `category`, `count`, `radius`, `offset` and `extent`
in pixels, and `iconSize` and `iconOffset` for a MapLibre symbol layer whose circle icon has a radius of `iconRadius`
pixels (default 32).

### `latLngToCell(lat, lng, res)`, `cellToLatLng(cell)` and `cluster(cells, res)`

`latLngToCell` returns the H3 cell that contains a point, as a hex string, like h3-js. `cellToLatLng` returns a cell's
center, `[lat, lng]` in degrees. `cluster` groups cells by parent in one pass, without sorting them: faster to cluster
once at a coarse resolution.

## How it works

**Cell centers.** Each cell is decoded from its bits, like H3 does: from its base cell, each digit moves it on a face of
an icosahedron, with the pentagon rotations and the moves to the next face. On a face, H3's projection (gnomonic) maps
the cell to a point of the face's tangent plane, linearly. The center is that point, normalized: a unit vector, without
trigonometry. Latitude comes from `atan2(z, hypot(x, y))`, precise close to the poles, like H3 since 4.6.0; `h3-js`
4.5.0 takes it from an `asin` close to 1, and differs there by up to 1e-9 radians, about 8 mm.

**Points to cells.** The reverse: the point goes to the nearest face, then to the face's tangent plane in the same
direction, and to the hex grid of the resolution there. The digits come from the hex's position in each of its
parents, up to the base cell, 4 at a time: two resolutions down scale its coordinates by exactly 7, so 4 digits depend
only on the hex's coordinates modulo 49, read from a table. Each point costs four `sin` and `cos`, then integer
arithmetic.

**The index.** Sorted by base cell and digits, the cells of any parent are next to each other: one range, found by
binary search. Running totals of the centers give the sum of any range in constant time.

**Filters.** The running totals are kept by blocks of 4096: from the start of each block, and of the blocks before
it. A range is still a few subtractions, and points that a filter adds or removes only change their blocks, then one
pass over the blocks: 250 for a million points. Properties are reduced by blocks too, of 16, 256, 4096...: only the
blocks of the points that changed are reduced again. A range filter sorts its values once, then a change of its
bounds finds the points between the old and new ones by binary search.

**Groups.** With groups, the index is sorted by group, then by cell: each group is a range of its own, sorted like
the whole index, and a view goes through each one. A cell on a border is then one candidate per group, at the mean of
that group's points, and the merge compares the distance between groups with the radius divided by `separation`.

**A view.** The index keeps the cells in and around the view, skipping the others by base cell and then by digit. It
groups them by cells about one resolution smaller than the merge radius: on flat maps, finer towards the poles, where
Mercator stretches the map. Then, from the largest to the smallest, each group absorbs those within the merge radius:
on screen for flat maps, along the sphere for globes. A margin of 4 radii around the view keeps the clusters inside it
the same when the map moves.

## Performance

1M points around 500 cities (10% in the city on screen, 20% uniform), in a 1280 × 800 window with a 40-pixel radius,
Node 22 on an Apple M1 Pro (`npm run bench`). PointIndex is the same algorithm, in Rust compiled to WebAssembly, in
[h3o-wasm](https://github.com/jcolot/h3o-wasm).

| | h3-cluster | h3o-wasm PointIndex | supercluster |
| --- | --- | --- | --- |
| Build, from points | 0.5 s | 0.72 s | 4.3 s |
| Build, from res-15 cells | 0.3 s | | |
| Build, from GeoJSON, with a sum and a maximum | 0.8 s | | 5.0 s |
| Flat view, MapLibre zoom 3–15 | 0.31–3.7 ms | 0.34–3.6 ms | 0.01–0.15 ms |
| Globe view, zoom 0–16 | 0.17–8.8 ms | similar | no globe |

supercluster merges the clusters of every zoom when it builds, so its views only look them up. Here, each view merges
what it shows, a few thousand groups: a few milliseconds at most, once per map move. Properties add about 0.3 s to a
build of 1M points, and up to about 1 ms to a view.

Filters on 1M points (`npm run bench:filter`), with magnitudes like earthquakes', each step 10 times rarer: the first
`filterRange` takes 0.15 s, as it sorts the values; then a step of 0.1 of the magnitude takes about 6 ms, 7 ms with
properties, at most 20–40 ms for the steps that change a fifth of the points. `filterFunction` takes 30–60 ms. Views
of fewer points are faster: those of the 1% of points of magnitude 4 or more take 0.4 to 3 ms instead of 4 to 7 ms.

Groups on 1M points in 200 groups (`npm run bench:group`): the same build time, and views within 0.5 ms of those
without groups, whatever the separation.

### Compared with h3-js

One call per point or cell, on 200,000 random points, against `h3-js` 4.5.0 (`npm run bench:cells`), in µs per call:

| | h3-cluster | h3-js | |
| --- | --- | --- | --- |
| `latLngToCell`, res 0 | 0.34 | 0.42 | 1.2 times faster |
| `latLngToCell`, res 5 | 0.44 | 0.73 | 1.7 times faster |
| `latLngToCell`, res 9 | 0.48 | 1.03 | 2.1 times faster |
| `latLngToCell`, res 15 | 0.49 | 1.38 | 2.8 times faster |
| `cellToLatLng`, res 0 | 0.28 | 0.29 | same |
| `cellToLatLng`, res 5 | 0.33 | 0.49 | 1.5 times faster |
| `cellToLatLng`, res 9 | 0.35 | 0.60 | 1.7 times faster |
| `cellToLatLng`, res 15 | 0.37 | 0.75 | 2 times faster |

About a quarter of the time of `latLngToCell` is the hex string: without it, as in the index, which keeps cells as
numbers, a point takes 0.26 µs at res 0 to 0.37 µs at res 15.

`cluster(cells, res)` on 1M cells (`npm run bench:cluster`), against `cellToParent` and `cellToLatLng` per cell: about
0.13 s instead of 1.2 s into 24,000 clusters, and 0.8 to 1 s instead of 1.6 to 1.9 s into 860,000. There, `cluster` reads
a `BigUint64Array`, and `h3-js` hex strings.

## Accuracy

`npm test` checks:

- cell centers against `h3-js` on about 50,000 cells: every base cell, the pentagons with their neighbors and children,
  random cells at every resolution, and cells within millimeters of the poles;
- `latLngToCell` against `h3-js` on about 250,000 points at every resolution: random, at cell centers, close to cell
  vertices, around the pentagons, within 1e-10 degrees of the poles and the antimeridian. On a cell vertex exactly,
  rounding can pick another of the cells that share it;
- grouping by parent against `h3-js`, for points, and for cells of one resolution or mixed ones, with their members;
- properties, in order, for every cluster of indexes of 1 to 70,000 points, around each block size; and GeoJSON input
  against the same points as coordinates;
- views against brute force with `h3-js`, comparing every pair of clusters, for points and for cells, with each
  cluster's properties: 870 flat views and 800 globes, from zoom 0 to 21, over the poles, the antimeridian and a pentagon; and the globe angles against the
  renderers' formulas, for 1400 globe views;
- packs: 4800 of 1 to 12 categories, whose circles do not overlap, have areas in proportion to their counts, and stay
  inside their extent;
- filters: after each of 32 changes of ranges, functions and two dimensions at once, 1100 views against brute force
  on the points kept, with their properties, leaves and members.

## License

BSD-3-Clause. The tables of base cells and faces come from [h3o](https://github.com/HydroniumLabs/h3o) (BSD-3-Clause),
a Rust port of [H3](https://github.com/uber/h3) (Apache-2.0, see `LICENSE-H3`). This package is not affiliated with
Uber or the H3 project.
