/** H3 cells: a BigUint64Array, or an array of hex strings or bigints. */
export type Cells = BigUint64Array | ArrayLike<string | bigint>;

/** A box on a flat map, in degrees: [west, south, east, north], or [[west, south], [east, north]]. */
export type Bounds =
  | readonly [west: number, south: number, east: number, north: number]
  | readonly [southWest: readonly [lng: number, lat: number], northEast: readonly [lng: number, lat: number]];

/** One entry per cluster, in the same order in every array. */
export interface Clusters {
  /** H3 cell of each cluster. */
  cells: BigUint64Array;
  /** Number of input cells in each cluster. */
  counts: Uint32Array;
  /** Mean position of each cluster's cells, on the sphere: [lat, lng, lat, lng, ...] in degrees. */
  centers: Float64Array;
  /** In an index with groups, the group of each cluster: that of its largest member cell. */
  groups?: unknown[];
}

export interface ViewClusters extends Clusters {
  /**
   * Cells that make up the clusters, one cluster after the other, starting
   * with the cluster's own cell. Their resolution depends on the zoom and
   * the radius (and the latitude, on flat maps).
   */
  memberCells: BigUint64Array;
  /** Cluster `i` owns `memberCells` from `memberOffsets[i]` to `memberOffsets[i + 1]`. */
  memberOffsets: Uint32Array;
  /** In an index with groups, the group of each member cell: a cell can be in the clusters of several groups. */
  memberGroups?: unknown[];
}

/** How views treat groups. */
export interface GroupViewOptions {
  /**
   * Clusters of different groups merge only within the merge radius divided
   * by `separation`, a number >= 1: 1 ignores groups (but a cell of several
   * groups is still one candidate per group), Infinity (default) never
   * merges across groups.
   */
  separation?: number;
}

/** A globe map, seen from straight above its center. */
export interface GlobeView {
  lat: number;
  lng: number;
  /** The renderer's zoom, with 512-pixel tiles. */
  zoom: number;
  /** Size of the map, in CSS pixels. */
  width: number;
  height: number;
  /** Merge distance at the center of the map, in pixels (default 40). */
  radius?: number;
  /** How the renderer sizes the globe (default "maplibre"). */
  renderer?: 'maplibre' | 'mapbox' | 'deck.gl';
  /** Vertical field of view in degrees (default 36.87, the renderers' default). */
  fov?: number;
  /** For an index with groups: see `GroupViewOptions`. */
  separation?: number;
}

export interface GlobeClusters extends ViewClusters {
  /** Angle from the center of the map to the corners of the view, in degrees. */
  viewRadius: number;
  /** The merge radius, in degrees. */
  mergeRadius: number;
}

/**
 * Adds `props`, of an input or of several, into `accumulated`, like
 * supercluster's `reduce`. `accumulated` always comes from `map`, so it can
 * be changed in any way; `props` must not be changed.
 */
export type Reduce<P> = (accumulated: P, props: Readonly<P>) => void;

/** Properties of each cluster, from those of its cells or points. */
export interface Aggregation<P extends object> {
  /** Properties of the input at `index`, as a new object. */
  map: (index: number) => P;
  reduce: Reduce<P>;
}

export interface ClusterOptions {
  /**
   * Minimum size of a cluster (default 2), like supercluster's: views show
   * clusters of fewer points or cells as their points or cells, those inside
   * the view, each with a count of 1.
   */
  minPoints?: number;
  /**
   * The group of the input at `index`, any value (compared like Map keys),
   * such as a country. Views cluster each group on its own, and merge
   * clusters of different groups only as `separation` lets them.
   */
  group?: (index: number) => unknown;
}

export interface IndexOptions extends ClusterOptions {
  /** Resolution of the points' cells, 0 to 15 (default 15): the finest that can be clustered. */
  res?: number;
}

/** `IndexOptions` for GeoJSON: `group(properties, index)`, like `map`. */
export type GeoJSONOptions<Q = any> = Omit<IndexOptions, 'group'> & { group?: (properties: Q, index: number) => unknown };

/**
 * A GeoJSON point, with coordinates [lng, lat], or a MultiPoint: one point
 * per coordinate, each with the feature's properties. Features without a
 * geometry are left out.
 */
export interface PointFeature<Q = any> {
  geometry:
    | { type: 'Point'; coordinates: ArrayLike<number> }
    | { type: 'MultiPoint'; coordinates: ArrayLike<ArrayLike<number>> }
    | null;
  properties: Q;
}

/** A GeoJSON FeatureCollection, or an array of features. */
export type PointFeatures<Q = any> =
  | ArrayLike<PointFeature<Q>>
  | { type: 'FeatureCollection'; features: ArrayLike<PointFeature<Q>> };

/** What supercluster gives each cluster feature. */
export interface ClusterTags {
  cluster: true;
  /** Position of the cluster in the result it comes from, for `leaves`. */
  cluster_id: number;
  point_count: number;
  /** Like supercluster: 999, "1.5k", "13k". */
  point_count_abbreviated: number | string;
}

/** A cluster of 2 or more, as a GeoJSON point. */
export interface ClusterFeature<P> {
  type: 'Feature';
  /** The same as `cluster_id`. */
  id: number;
  properties: ([P] extends [undefined] ? {} : P) & ClusterTags;
  geometry: { type: 'Point'; coordinates: [lng: number, lat: number] };
}

/**
 * A single point or cell: its feature, from `fromGeoJSON` (a point of a
 * MultiPoint has its own coordinates); otherwise a feature whose `id` is its
 * position in the input, with its properties.
 */
export interface LeafFeature {
  type: 'Feature';
  id?: number | string;
  properties: any;
  geometry: { type: 'Point'; coordinates: ArrayLike<number> };
}

/**
 * A filter on one value of the points or cells, like a crossfilter
 * dimension. Views show the inputs that every dimension of the index keeps.
 * Each method returns the dimension.
 */
export interface Dimension<V = unknown> {
  /**
   * Keeps the inputs whose value is at least `lo` and less than `hi`, like
   * crossfilter: `filterRange(4.5, Infinity)` for 4.5 and more. Inputs
   * without a value (undefined, null or NaN) are left out. Moving the bounds
   * changes only the inputs between the old and new ones.
   */
  filterRange(lo: V, hi: V): this;
  /** Keeps the inputs for which `fn(value)` is truthy: a pass over every input. */
  filterFunction(fn: (value: V) => unknown): this;
  /** Removes this dimension's filter. */
  filterAll(): this;
  /** Removes the filter, and frees the dimension: an index has at most 32 of them. */
  dispose(): void;
}

/** Results with the properties of each cluster, if the index has them. */
export type WithProperties<T, P> = [P] extends [undefined] ? T : T & { properties: P[] };

/** The H3 cell at `res` (0 to 15) that contains `lat`, `lng` (degrees), as a hex string, like h3-js. */
export function latLngToCell(lat: number, lng: number, res: number): string;

/** Center of an H3 cell, as [lat, lng] in degrees. */
export function cellToLatLng(cell: string | bigint): [lat: number, lng: number];

/**
 * Groups `cells` by their parent at `res`, in ascending cell order, in one
 * pass. Cells can have any resolution from `res` to 15. To cluster the same
 * cells more than once, use a `ClusterIndex`.
 */
export function cluster(cells: Cells, res: number): Clusters;

export interface PackOptions {
  /** Radius in pixels of a circle of all the points of a cluster (default 8 + 6 log10(total)). */
  size?: (total: number) => number;
  /** Smallest circle, in pixels (default 2.5). */
  minRadius?: number;
}

/** Circles of the categories of one cluster, by category: 0 for those without points. */
export interface Pack {
  /** Position of each circle from the cluster's center, in pixels, y down. */
  x: Float64Array;
  y: Float64Array;
  /** Radius of each circle, in pixels. */
  r: Float64Array;
  /** Radius of a circle around them all, in pixels. */
  extent: number;
}

/**
 * Packs one circle per category of a cluster, its area in proportion to its
 * count: a fixed layout, without search. Large categories go around a ring
 * in their order, from the top, clockwise, with the largest in the middle
 * if that is smaller; small ones fill the gaps.
 */
export function packCircles(counts: ArrayLike<number>, options?: PackOptions): Pack;

/** A circle of a category of a cluster, at the cluster's center. */
export interface PackFeature {
  type: 'Feature';
  properties: {
    /** Position of the cluster in its result. */
    cluster_id: number;
    point_count: number;
    /** Index of the category in the counts. */
    category: number;
    count: number;
    /** Radius and offset from the cluster's center, in pixels. */
    radius: number;
    offset: [x: number, y: number];
    /** Radius of the whole pack, in pixels. */
    extent: number;
    /** For a MapLibre symbol layer with a circle icon of `iconRadius` pixels: `icon-size` and `icon-offset`. */
    iconSize: number;
    iconOffset: [x: number, y: number];
  };
  geometry: { type: 'Point'; coordinates: [lng: number, lat: number] };
}

/**
 * The clusters of a view as GeoJSON points, one per category of each
 * cluster, packed by `packCircles`. `counts(i)` gives the counts by
 * category of cluster `i`, usually from its properties.
 */
export function packFeatures(
  clusters: Clusters,
  counts: (i: number) => ArrayLike<number>,
  options?: PackOptions & { iconRadius?: number },
): PackFeature[];

/**
 * H3 cells or points, sorted once, to be clustered for any map view. `P`:
 * the properties of each cluster, if there are any.
 */
export class ClusterIndex<P extends object | undefined = undefined> {
  /**
   * Cells of any resolutions. Clusters can be at most as fine as the
   * coarsest of them. With `options`, each cluster has properties: those of
   * its cells from `map(index)`, combined by `reduce`.
   */
  constructor(cells: Cells, options: ClusterOptions & Aggregation<P & object>);
  constructor(cells: Cells, options?: ClusterOptions);

  /**
   * Indexes points, a flat `[lat, lng, lat, lng, ...]` array in degrees, by
   * their cell at `res`. Cluster centers are the mean of the points, not of
   * their cells. `map(index)` and `reduce` give properties, as with the
   * constructor.
   */
  static fromLatLngs<P extends object>(coords: ArrayLike<number>, options: IndexOptions & Aggregation<P>): ClusterIndex<P>;
  static fromLatLngs(coords: ArrayLike<number>, options?: IndexOptions): ClusterIndex;

  /**
   * Indexes GeoJSON points, like supercluster: `map(properties, index)` gives
   * those of a feature, by default a copy of them, and `reduce` combines
   * them. Members are positions in the features, counting those left out:
   * the points of a MultiPoint all have its position.
   */
  static fromGeoJSON<Q, P extends object>(
    points: PointFeatures<Q>,
    options: GeoJSONOptions<Q> & { map: (properties: Q, index: number) => P; reduce: Reduce<P> },
  ): ClusterIndex<P>;
  static fromGeoJSON<Q>(points: PointFeatures<Q>, options: GeoJSONOptions<Q> & { reduce: Reduce<NonNullable<Q>> }): ClusterIndex<NonNullable<Q>>;
  static fromGeoJSON<Q = any>(points: PointFeatures<Q>, options?: GeoJSONOptions<Q>): ClusterIndex;

  /**
   * Positions, in the input, of the cells or points inside `cell`: a cell of
   * a cluster, or of `memberCells`. It must be at most as fine as the index.
   * In an index with groups, those of `group` only, if given, as in
   * `memberGroups`.
   */
  members(cell: string | bigint, group?: unknown): Uint32Array;

  /** The value of each group, in the order they first come in the input; null without groups. */
  readonly groups: unknown[] | null;

  /**
   * Positions, in the input, of the points or cells of cluster `i` of
   * `clusters`, a result of this index: `limit` of them (default 10,
   * Infinity for all), after skipping `offset`, in cell order. A copy of a
   * result, such as one from a worker, uses its `memberCells`: a point shown
   * alone by `minPoints` then gives all those of its cell.
   */
  leaves(clusters: Clusters, i: number, limit?: number, offset?: number): Uint32Array;

  /**
   * `clusters` as GeoJSON point features, like supercluster's getClusters:
   * clusters of 2 or more with supercluster's properties, and the single
   * points or cells.
   */
  features(clusters: Clusters): Array<ClusterFeature<P> | LeafFeature>;

  /**
   * A filter on a value of each point or cell, like a crossfilter dimension:
   * `value(index)` gives that of the input at `index`, a number or anything
   * compared with `<`. Views, `cluster`, `leaves`, `members` and `features`
   * then leave out the inputs that any dimension filters out, with their
   * properties. At most 32 dimensions at a time.
   */
  dimension<V>(value: (index: number) => V): Dimension<V>;

  /** Number of cells, filtered or not. */
  readonly length: number;
  /** Finest resolution that can be clustered: the coarsest of the cells'. */
  readonly resolution: number;

  /**
   * Groups the cells by their parent at `res`, in ascending cell order; with
   * groups, by group and parent, in group then cell order.
   */
  cluster(res: number): WithProperties<Clusters, P>;

  /**
   * Clusters what a flat (Web Mercator) map shows, by distance on screen.
   *
   * @param bounds [west, south, east, north] in degrees, like GeoJSON and
   *   supercluster, or [[west, south], [east, north]] like MapLibre's
   *   `getBounds().toArray()`. It can cross the antimeridian, as
   *   `west > east` or with longitudes beyond 180.
   * @param zoom For 512-pixel tiles, like MapLibre, Mapbox and
   *   `clusterGlobeView`: subtract 1 from the zoom of maps with 256-pixel
   *   tiles, like Leaflet and Google Maps.
   * @param radius Merge distance in pixels (default 40). From the largest to
   *   the smallest, each cluster absorbs those within it.
   * @param options `separation`, for an index with groups.
   */
  clusterView(
    bounds: Bounds,
    zoom: number,
    radius?: number,
    options?: GroupViewOptions,
  ): WithProperties<ViewClusters, P>;

  /**
   * Clusters what a globe shows, by distance on the sphere: the circle of
   * `viewRadius` degrees around `lat`, `lng` (up to 180, the whole globe),
   * merging clusters within `mergeRadius` degrees.
   */
  clusterGlobe(
    lat: number,
    lng: number,
    viewRadius: number,
    mergeRadius: number,
    options?: GroupViewOptions,
  ): WithProperties<ViewClusters, P>;

  /**
   * Clusters what a globe map shows, with the merge distance in pixels. Tilt
   * and rotation are not taken into account.
   */
  clusterGlobeView(view: GlobeView): WithProperties<GlobeClusters, P>;
}
