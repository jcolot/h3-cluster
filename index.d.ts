/** H3 cells: a BigUint64Array, or an array of hex strings or bigints. */
export type Cells = BigUint64Array | ArrayLike<string | bigint>;

/** One entry per cluster, in the same order in every array. */
export interface Clusters {
  /** H3 cell of each cluster. */
  cells: BigUint64Array;
  /** Number of input cells in each cluster. */
  counts: Uint32Array;
  /** Mean position of each cluster's cells, on the sphere: [lat, lng, lat, lng, ...] in degrees. */
  centers: Float64Array;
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
}

export interface GlobeClusters extends ViewClusters {
  /** Angle from the center of the map to the corners of the view, in degrees. */
  viewRadius: number;
  /** The merge radius, in degrees. */
  mergeRadius: number;
}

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

/** H3 cells or points, sorted once, to be clustered for any map view. */
export class ClusterIndex {
  /** Cells of any resolutions. Clusters can be at most as fine as the coarsest of them. */
  constructor(cells: Cells);

  /**
   * Indexes points, a flat `[lat, lng, lat, lng, ...]` array in degrees, by
   * their cell at `res` (default 15): the finest that can be clustered.
   * Cluster centers are the mean of the points, not of their cells.
   */
  static fromLatLngs(coords: ArrayLike<number>, res?: number): ClusterIndex;

  /**
   * Positions, in the input, of the cells or points inside `cell`: a cell of
   * a cluster, or of `memberCells`. It must be at most as fine as the index.
   */
  members(cell: string | bigint): Uint32Array;

  /** Number of cells. */
  readonly length: number;
  /** Finest resolution that can be clustered: the coarsest of the cells'. */
  readonly resolution: number;

  /** Groups the cells by their parent at `res`, in ascending cell order. */
  cluster(res: number): Clusters;

  /**
   * Clusters what a flat (Web Mercator) map shows, by distance on screen.
   *
   * @param bounds [south, west, north, east] in degrees. It can cross the
   *   antimeridian, as `west > east` or with longitudes beyond 180.
   * @param zoom For a world of 256 pixels at zoom 0, like Leaflet and Google
   *   Maps: add 1 to the zoom of maps with 512-pixel tiles, like MapLibre and
   *   Mapbox.
   * @param radius Merge distance in pixels (default 40). From the largest to
   *   the smallest, each cluster absorbs those within it.
   */
  clusterView(
    bounds: readonly [south: number, west: number, north: number, east: number],
    zoom: number,
    radius?: number,
  ): ViewClusters;

  /**
   * Clusters what a globe shows, by distance on the sphere: the circle of
   * `viewRadius` degrees around `lat`, `lng` (up to 180, the whole globe),
   * merging clusters within `mergeRadius` degrees.
   */
  clusterGlobe(lat: number, lng: number, viewRadius: number, mergeRadius: number): ViewClusters;

  /**
   * Clusters what a globe map shows, with the merge distance in pixels. Tilt
   * and rotation are not taken into account.
   */
  clusterGlobeView(view: GlobeView): GlobeClusters;
}
