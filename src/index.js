// h3-cluster: H3 cells sorted once, then clustered for any map view, flat
// (Web Mercator) or globe, without going through all the cells again.
//
// Sorted by their base cell and digits (unused digits are 7), the cells of
// any parent are one contiguous range, found by binary search. Running totals
// of the cells' centers, as unit vectors, give the sum of any range in O(1).
//
// The views are ports of h3o-wasm's PointIndex.clusterView, clusterGlobe and
// clusterGlobeView: same views, same resolutions, same merges, same output.
import { decode, each, encode, HI, LO, parse, readCell, unitVector } from './cells.js';

export { cellToLatLng, cluster, latLngToCell } from './cells.js';
export { packCircles, packFeatures } from './pack.js';

const EARTH_RADIUS_KM = 6371.007180918475;
/** Average hexagon edge per resolution, in km (h3o). */
const EDGE_KM = [1281.2560107413644, 483.0568390711111, 182.51295648916735, 68.97922178775585, 26.07175968017739,
  9.854090989971207, 3.7245326671400765, 1.4064757626435986, 0.5314140100625567, 0.20078614761193547,
  0.07586378286883358, 0.02866389748307224, 0.010830187842605124, 0.004092010473292413, 0.001546099657446663,
  0.0005841686296646656];
/** Distorted cells and descendants that stick out reach about 1.15 average edges from the center. */
const CELL_RADIUS = 1.5;
/** Halfway, in log scale, between a merge radius and the next resolution: 7^(-1/4). */
const EDGE = 0.6147881529512645;
/** Extra space clustered around the view, in merge radii. */
const PADDING = 4;
/** Highest latitude of a Web Mercator map. */
const MAX_LAT = 85.05112877980659;
/** Not worth descending for fewer cells than this. */
const FEW = 32;
const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;
const P32 = 2 ** 32;
const NONE = 0;
const PARTIAL = 1;
const FULL = 2;

/** Number of keys in a cell of `res`: its digits after `res` take any value. */
const SPANS = Array.from({ length: 16 }, (_, res) => 2 ** (3 * (15 - res)));
const span = (res) => SPANS[res];

const vector = new Float64Array(3);

/** Centers of the cells that views test, by cell key: views often test the same ones. */
const centers = new Map();

/** Center of the cell `prefix` (base cell and digits) at `res`, into `vector`. */
function center(prefix, res) {
  const key = (prefix + 1) * span(res) - 1; // unused digits: 7, so the key is unique
  let at = centers.get(key);
  if (at === undefined) {
    const hi = Math.floor(key / P32);
    decode(0x08000000 + res * 2 ** 20 + hi, key - hi * P32, -1, vector, 0);
    if (centers.size >= 65536) centers.clear();
    at = Float64Array.from(vector);
    centers.set(key, at);
  }
  vector.set(at);
}

/** Writes the cell `prefix` at `res` as words `2m`, `2m + 1` of a BigUint64Array. */
function writeCell(words, m, prefix, res) {
  const key = (prefix + 1) * span(res) - 1;
  const hi = Math.floor(key / P32);
  words[2 * m + LO] = key - hi * P32;
  words[2 * m + HI] = 0x08000000 + res * 2 ** 20 + hi;
}

/** First position in `keys[a..b]` whose key is `x` or more. */
function lowerBound(keys, a, b, x) {
  while (a < b) {
    const m = (a + b) >>> 1;
    if (keys[m] < x) a = m + 1;
    else b = m;
  }
  return a;
}

/** Same, when `keys[a] < x` and the answer is probably close to `a`. */
function gallop(keys, a, b, x) {
  let step = 1;
  while (a + step < b && keys[a + step] < x) {
    a += step;
    step *= 2;
  }
  return lowerBound(keys, a + 1, Math.min(a + step, b), x);
}

/** `values[index[m]]` for each `m`, as a Float64Array. */
function gather(values, index) {
  const out = new Float64Array(index.length);
  for (let m = 0; m < index.length; m++) out[m] = values[index[m]];
  return out;
}

/** Positions in sorted order, from `sortedPairs`, or by `compare`. */
function sortedPositions(pairs, n, compare) {
  const out = new Uint32Array(n);
  for (let m = 0; m < n; m++) out[m] = pairs ? pairs[m] % n : m;
  return pairs ? out : out.sort(compare);
}

/**
 * Positions of `keys` (integers below 2^52) in ascending order, stable: a
 * radix sort, 13 bits at a time, skipping digits that are the same for all.
 */
function sortOrder(keys) {
  const n = keys.length;
  const hi = new Uint32Array(n);
  const lo = new Uint32Array(n);
  for (let m = 0; m < n; m++) {
    hi[m] = Math.floor(keys[m] / 2 ** 26);
    lo[m] = keys[m] - hi[m] * 2 ** 26;
  }
  let order = new Uint32Array(n);
  for (let m = 0; m < n; m++) order[m] = m;
  let next = new Uint32Array(n);
  const counts = new Uint32Array(8192);
  for (const [words, shift] of [[lo, 0], [lo, 13], [hi, 0], [hi, 13]]) {
    counts.fill(0);
    for (let m = 0; m < n; m++) counts[(words[m] >>> shift) & 8191]++;
    if (n === 0 || counts[(words[0] >>> shift) & 8191] === n) continue;
    let total = 0;
    for (let d = 0; d < 8192; d++) [counts[d], total] = [total, total + counts[d]];
    for (let m = 0; m < n; m++) {
      const p = order[m];
      next[counts[(words[p] >>> shift) & 8191]++] = p;
    }
    [order, next] = [next, order];
  }
  return order;
}

/** Adds `v` to the total `hi + lo` at `t[i]`, `t[i + 3]`, keeping what rounding loses in `lo`. */
function addTo(t, i, v) {
  const a = t[i];
  const s = a + v;
  const w = s - a;
  t[i] = s;
  t[i + 3] += a - (s - w) + (v - w);
}

/** Inputs per block of `Totals`. */
const SHIFT = 12;
const BLOCK = 1 << SHIFT;

/**
 * Running totals of the centers of the active inputs, in sorted order, by
 * blocks of 4096: within each block, and of the blocks before it. A range
 * costs O(1); a change to some inputs, their blocks and one pass over the
 * blocks. Each total is two numbers, whose sum is exact to about 1e-32 of
 * it, so that differences between totals are as precise as sums.
 */
class Totals {
  /** `vectors`: the unit vector of each sorted input, 3 numbers each. */
  constructor(n, vectors) {
    this.n = n;
    const blocks = Math.floor(n / BLOCK) + 1;
    /** Totals from the start of the block of each position, 6 numbers each. */
    this.local = new Float64Array(6 * (n + 1));
    this.localCount = new Uint16Array(n + 1);
    /** Totals of each block, then of the blocks before each block. */
    this.blockSums = new Float64Array(6 * blocks);
    this.blockCounts = new Float64Array(blocks);
    this.before = new Float64Array(6 * blocks);
    this.beforeCount = new Float64Array(blocks);
    /** Unit vectors, kept once inputs can be inactive. */
    this.vectors = vectors;
    /** Inputs whose mask is not 0 are inactive; null: all are active. */
    this.mask = null;
    for (let k = 0; k < blocks; k++) this.block(k);
    this.prefix();
    this.vectors = null;
  }

  /** Totals of block `k`, from `vectors` and `mask`. */
  block(k) {
    const { local, localCount, vectors, mask } = this;
    const start = k * BLOCK;
    const end = Math.min(start + BLOCK, this.n);
    local.fill(0, 6 * start, 6 * start + 6);
    localCount[start] = 0;
    // Totals and what rounding loses, as in `addTo`.
    let [x, y, z, ex, ey, ez] = [0, 0, 0, 0, 0, 0];
    let count = 0;
    for (let m = start; m < end; m++) {
      if (mask === null || mask[m] === 0) {
        let v = vectors[3 * m];
        let s = x + v;
        let w = s - x;
        ex += x - (s - w) + (v - w);
        x = s;
        v = vectors[3 * m + 1];
        s = y + v;
        w = s - y;
        ey += y - (s - w) + (v - w);
        y = s;
        v = vectors[3 * m + 2];
        s = z + v;
        w = s - z;
        ez += z - (s - w) + (v - w);
        z = s;
        count++;
      }
      if (m + 1 < start + BLOCK) {
        const at = 6 * (m + 1);
        local[at] = x;
        local[at + 1] = y;
        local[at + 2] = z;
        local[at + 3] = ex;
        local[at + 4] = ey;
        local[at + 5] = ez;
        localCount[m + 1] = count;
      }
    }
    this.blockSums.set([x, y, z, ex, ey, ez], 6 * k);
    this.blockCounts[k] = count;
  }

  /** Totals of the blocks before each block. */
  prefix() {
    const { before, blockSums, blockCounts } = this;
    const total = new Float64Array(6);
    let count = 0;
    for (let k = 0; k < blockCounts.length; k++) {
      before.set(total, 6 * k);
      this.beforeCount[k] = count;
      for (let c = 0; c < 3; c++) {
        addTo(total, c, blockSums[6 * k + c]);
        total[c + 3] += blockSums[6 * k + c + 3];
      }
      count += blockCounts[k];
    }
  }

  /** Number of active inputs from `a` to `b`. */
  count(a, b) {
    const [i, j] = [Math.floor(a / BLOCK), Math.floor(b / BLOCK)];
    return this.beforeCount[j] - this.beforeCount[i] + this.localCount[b] - this.localCount[a];
  }

  /** Sum of the centers of the active inputs from `a` to `b`, component `c`. */
  sum(a, b, c) {
    const { before: t, local: l } = this;
    const i = 6 * Math.floor(a / BLOCK) + c;
    const j = 6 * Math.floor(b / BLOCK) + c;
    const [p, q] = [6 * a + c, 6 * b + c];
    // The four totals, summed without losing what they cancel (Neumaier).
    // In one block, the blocks' totals are the same.
    let s = l[q];
    let x = -l[p];
    let u = s + x;
    let e = (Math.abs(s) >= Math.abs(x) ? s - u + x : x - u + s) + (l[q + 3] - l[p + 3]);
    if (i === j) return u + e;
    s = u;
    x = t[j];
    u = s + x;
    e += Math.abs(s) >= Math.abs(x) ? s - u + x : x - u + s;
    s = u;
    x = -t[i];
    u = s + x;
    e += (Math.abs(s) >= Math.abs(x) ? s - u + x : x - u + s) + (t[j + 3] - t[i + 3]);
    return u + e;
  }

  /** First active input from `a` to `b`, or -1. */
  first(a, b) {
    if (this.mask === null) return a < b ? a : -1;
    if (a >= b || this.count(a, b) === 0) return -1;
    while (a + 1 < b) {
      const m = (a + b) >>> 1;
      if (this.count(a, m) > 0) b = m;
      else a = m;
    }
    return a;
  }

  /** Makes inputs inactive by `mask`, keeping their vectors. */
  track(mask) {
    const vectors = new Float64Array(3 * this.n);
    for (let m = 0; m < this.n; m++) {
      for (let c = 0; c < 3; c++) vectors[3 * m + c] = this.sum(m, m + 1, c);
    }
    this.vectors = vectors;
    this.mask = mask;
  }

  /** After the inputs `changed` (ascending) turned active or inactive. */
  update(changed) {
    let last = -1;
    for (const m of changed) {
      const k = Math.floor(m / BLOCK);
      if (k !== last) this.block(k);
      last = k;
    }
    this.prefix();
  }
}

/**
 * Properties of any range of the sorted inputs, from the user's `map` and
 * `reduce`. Blocks of 16, 256, 4096... inputs are reduced up front, so a
 * range takes at most 30 `reduce` calls per block size. Inactive inputs
 * are left out; a block without active inputs is null.
 *
 * Accumulators always come from `map`, never from a block: `reduce` can
 * change anything in them without touching the blocks.
 */
class Aggregator {
  /** `leaf(m)`: properties of the input at sorted position `m`, a new object from `map`. */
  constructor(n, leaf, reduce) {
    this.leaf = leaf;
    this.reduce = reduce;
    /** Whether the input at `m` is active, and the first active one from `a` to `b`, or -1. */
    this.active = () => true;
    this.first = (a, b) => (a < b ? a : -1);
    this.levels = [null];
    for (let size = 16; size <= n; size *= 16) {
      const blocks = new Array(Math.floor(n / size));
      for (let j = 0; j < blocks.length; j++) blocks[j] = this.range(j * size, (j + 1) * size);
      this.levels.push(blocks);
    }
  }

  /** Properties of the active inputs from `a` to `b`, as a new object, or null if there are none. */
  range(a, b) {
    const p = this.first(a, b);
    if (p < 0) return null;
    const acc = this.leaf(p);
    this.into(acc, p + 1, b);
    return acc;
  }

  /** Reduces the active inputs from `a` to `b` into `acc`, in order. */
  into(acc, a, b) {
    const { leaf, reduce, levels, active } = this;
    const right = [];
    const get = (k, at) => (k > 0 ? levels[k][at / 16 ** k] : active(at) ? leaf(at) : null);
    // Inputs, then blocks of 16, of 256...: from each end, those that are
    // not in a block of the next size.
    for (let k = 0, size = 1; a < b; k++, size *= 16) {
      const up = size * 16;
      for (; a < b && a % up !== 0; a += size) {
        const props = get(k, a);
        if (props) reduce(acc, props);
      }
      while (a < b && b % up !== 0) {
        b -= size;
        const props = get(k, b);
        if (props) right.push(props);
      }
    }
    for (let r = right.length - 1; r >= 0; r--) reduce(acc, right[r]);
  }

  /** After the inputs `changed` (ascending) turned active or inactive: their blocks, from the smallest. */
  update(changed) {
    for (let k = 1, size = 16; k < this.levels.length; k++, size *= 16) {
      const blocks = this.levels[k];
      let last = -1;
      for (const m of changed) {
        const j = Math.floor(m / size);
        if (j === last || j >= blocks.length) continue;
        blocks[j] = this.range(j * size, (j + 1) * size);
        last = j;
      }
    }
  }
}

/**
 * `positions` sorted by `values[position]`, numbers that are not NaN,
 * stable: a radix sort of their bits, 16 at a time, flipped so that they
 * sort as unsigned integers. -0 comes before 0.
 */
function numberOrder(values, positions) {
  const n = positions.length;
  const bits = new Uint32Array(new Float64Array(1).buffer);
  const little = new Uint8Array(new Float64Array([1]).buffer)[7] === 0x3f;
  const [HIGH, LOW] = little ? [1, 0] : [0, 1];
  const hi = new Uint32Array(n);
  const lo = new Uint32Array(n);
  const word = new Float64Array(bits.buffer);
  for (let t = 0; t < n; t++) {
    word[0] = values[positions[t]];
    const negative = bits[HIGH] >>> 31;
    hi[t] = negative ? ~bits[HIGH] >>> 0 : (bits[HIGH] | 0x80000000) >>> 0;
    lo[t] = negative ? ~bits[LOW] >>> 0 : bits[LOW];
  }
  let order = new Uint32Array(n);
  for (let t = 0; t < n; t++) order[t] = t;
  let next = new Uint32Array(n);
  const counts = new Uint32Array(65536);
  for (const [words, shift] of [[lo, 0], [lo, 16], [hi, 0], [hi, 16]]) {
    counts.fill(0);
    for (let t = 0; t < n; t++) counts[(words[t] >>> shift) & 65535]++;
    if (n === 0 || counts[(words[0] >>> shift) & 65535] === n) continue;
    let total = 0;
    for (let d = 0; d < 65536; d++) [counts[d], total] = [total, total + counts[d]];
    for (let t = 0; t < n; t++) {
      const p = order[t];
      next[counts[(words[p] >>> shift) & 65535]++] = p;
    }
    [order, next] = [next, order];
  }
  for (let t = 0; t < n; t++) order[t] = positions[order[t]];
  return order;
}

/** Values that no range contains. */
const missing = (v) => v === null || v === undefined || v !== v;

/**
 * A filter on one value of the inputs, like a crossfilter dimension. Views
 * show the inputs that every dimension of the index keeps.
 */
class Dimension {
  #values;
  #change;
  #release;
  /** Sorted positions, by value, those with a missing value last; and how many have one. */
  #byValue = null;
  #valid = 0;
  /** The filter: null for none, [a, b] for the values from `#byValue[a]` to `#byValue[b]` (excluded), or a function. */
  #state = null;

  constructor(values, change, release) {
    this.#values = values;
    this.#change = change;
    this.#release = release;
  }

  #sort() {
    if (this.#byValue) return;
    const v = this.#values;
    const n = v.length;
    const sorted = new Uint32Array(n);
    let valid = 0;
    let end = n;
    for (let m = 0; m < n; m++) {
      if (missing(v[m])) sorted[--end] = m;
      else sorted[valid++] = m;
    }
    if (v instanceof Float64Array) sorted.set(numberOrder(v, sorted.subarray(0, valid)));
    else sorted.subarray(0, valid).sort((a, b) => (v[a] < v[b] ? -1 : v[a] > v[b] ? 1 : a - b));
    this.#byValue = sorted;
    this.#valid = valid;
  }

  /** First position in `#byValue` whose value is `x` or more. */
  #lowerBound(x) {
    const v = this.#values;
    const sorted = this.#byValue;
    let [a, b] = [0, this.#valid];
    while (a < b) {
      const m = (a + b) >>> 1;
      if (v[sorted[m]] < x) a = m + 1;
      else b = m;
    }
    return a;
  }

  #check() {
    if (this.#values === null) throw new Error('this dimension was disposed of');
  }

  /**
   * Keeps the inputs whose value is at least `lo` and less than `hi`, like
   * crossfilter: `filterRange(4.5, Infinity)` for 4.5 and more. Inputs
   * without a value (undefined, null or NaN) are left out.
   */
  filterRange(lo, hi) {
    this.#check();
    if (missing(lo) || missing(hi)) throw new TypeError('filterRange needs two values, lo and hi');
    this.#sort();
    const sorted = this.#byValue;
    const a = this.#lowerBound(lo);
    const b = Math.max(a, this.#lowerBound(hi));
    const state = this.#state;
    if (state === null) {
      this.#change({ exclude: [sorted.subarray(0, a), sorted.subarray(b)] });
    } else if (Array.isArray(state)) {
      // Only the inputs between the old and new bounds change.
      const [a0, b0] = state;
      const part = (x, y) => sorted.subarray(x, Math.max(x, y));
      this.#change({
        include: [part(a, Math.min(b, a0)), part(Math.max(a, b0), b)],
        exclude: [part(a0, Math.min(b0, a)), part(Math.max(a0, b), b0)],
      });
    } else {
      const keep = new Uint8Array(sorted.length);
      for (let t = a; t < b; t++) keep[sorted[t]] = 1;
      this.#change({ keep: (m) => keep[m] === 1 });
    }
    this.#state = [a, b];
    return this;
  }

  /** Keeps the inputs for which `fn(value)` is truthy. */
  filterFunction(fn) {
    this.#check();
    if (typeof fn !== 'function') throw new TypeError('filterFunction needs a function');
    const v = this.#values;
    this.#change({ keep: (m) => fn(v[m]) });
    this.#state = fn;
    return this;
  }

  /** Removes this dimension's filter. */
  filterAll() {
    this.#check();
    const state = this.#state;
    if (Array.isArray(state)) {
      const sorted = this.#byValue;
      this.#change({ include: [sorted.subarray(0, state[0]), sorted.subarray(state[1])] });
    } else if (state !== null) this.#change({ keep: () => true });
    this.#state = null;
    return this;
  }

  /** Removes the filter, and frees the dimension: an index has at most 32 of them. */
  dispose() {
    if (this.#values === null) return;
    this.filterAll();
    this.#release();
    this.#values = null;
    this.#byValue = null;
  }
}

/** The user's `map` and `reduce`, checked. */
function aggregation(options) {
  if (options !== undefined && (typeof options !== 'object' || options === null)) {
    throw new TypeError('options must be an object');
  }
  const { map, reduce } = options ?? {};
  if (reduce === undefined) {
    if (map !== undefined) throw new TypeError('options.map needs options.reduce');
    return null;
  }
  if (typeof reduce !== 'function') throw new TypeError('options.reduce must be a function');
  if (typeof map !== 'function') throw new TypeError('options.map must be a function');
  return { map, reduce };
}

/** `options.res`: 15 by default. */
function resolutionOption(options) {
  if (options !== undefined && (typeof options !== 'object' || options === null)) {
    throw new TypeError('options must be an object, like { res: 9 }');
  }
  const res = options?.res ?? 15;
  if (!Number.isInteger(res) || res < 0 || res > 15) throw new RangeError('res must be an integer from 0 to 15');
  return res;
}

/** `options.group`: a function, or nothing. */
function groupOption(options) {
  const group = options?.group;
  if (group !== undefined && typeof group !== 'function') throw new TypeError('options.group must be a function');
  return group ?? null;
}

/** `options.separation` of a view: Infinity by default. */
function separationOption(options, name = 'options') {
  if (options !== undefined && (typeof options !== 'object' || options === null)) {
    throw new TypeError(`${name} must be an object, like { separation: 2 }`);
  }
  const separation = options?.separation ?? Infinity;
  if (!(typeof separation === 'number' && separation >= 1)) {
    throw new RangeError(`${name}.separation must be a number >= 1, or Infinity`);
  }
  return separation;
}

/** Any group, for `#range`. */
const ALL = Symbol('all groups');

/** `options.minPoints`: 2 by default. */
function minPointsOption(options) {
  const minPoints = options?.minPoints ?? 2;
  if (!Number.isInteger(minPoints) || minPoints < 1) throw new RangeError('minPoints must be an integer >= 1');
  return minPoints;
}

/** Like supercluster's `point_count_abbreviated`. */
function abbreviated(count) {
  if (count >= 10000) return `${Math.round(count / 1000)}k`;
  if (count >= 1000) return `${Math.round(count / 100) / 10}k`;
  return count;
}

/** Like Rust's `rem_euclid`. */
function remEuclid(x, m) {
  const r = x % m;
  return r < 0 ? r + m : r;
}

/** Vertical Web Mercator position, from 0 (north) to 1 (south). */
function mercatorY(lat) {
  const sin = Math.sin(Math.min(MAX_LAT, Math.max(-MAX_LAT, lat)) * RAD);
  return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
}

const mercatorLat = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * DEG;

/** Resolution whose cells are about one step smaller than a merge radius of `km`. */
function resolutionFor(km, finest) {
  const maxEdge = EDGE * km;
  for (let res = 0; res <= finest; res++) if (EDGE_KM[res] <= maxEdge) return res;
  return finest;
}

/** Number from a view object: finite, or `fallback` if missing. */
function number(view, key, fallback) {
  const v = view?.[key];
  if (v === undefined && fallback !== undefined) return fallback;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`view.${key} must be a finite number`);
  return v;
}

/**
 * Clusters before merging, one per cell and group: the cell (`prefix` at
 * `res`), its group, its number of input cells, and the sum of their centers.
 */
class Candidates {
  /** @param {Array | null} values The value of each group, if the index has groups. */
  constructor(values = null) {
    this.values = values;
    /** Whether the candidates came in group and cell order, as they usually do. */
    this.inOrder = true;
    this.prefix = [];
    this.res = [];
    this.count = [];
    this.x = [];
    this.y = [];
    this.z = [];
    /** Range of sorted inputs in each candidate. */
    this.start = [];
    this.end = [];
    this.group = [];
  }

  add(prefix, res, count, x, y, z, start, end, group) {
    const last = this.prefix.length - 1;
    if (last >= 0) {
      const g = this.group[last];
      if (group < g || (group === g && (res < this.res[last] || (res === this.res[last] && prefix < this.prefix[last])))) {
        this.inOrder = false;
      }
    }
    this.group.push(group);
    this.prefix.push(prefix);
    this.res.push(res);
    this.count.push(count);
    this.x.push(x);
    this.y.push(y);
    this.z.push(z);
    this.start.push(start);
    this.end.push(end);
  }

  /** Indexes of `kept` (ascending), largest first, then in group and cell order. */
  order(kept) {
    const { count, res, prefix, group } = this;
    const n = this.count.length;
    let max = 0;
    for (const i of kept) max = Math.max(max, count[i]);
    if (this.inOrder && (max + 1) * n <= 2 ** 53) {
      // One number per candidate: the sort is numeric, without a callback.
      const packed = new Float64Array(kept.length);
      for (let m = 0; m < kept.length; m++) packed[m] = (max - count[kept[m]]) * n + kept[m];
      packed.sort();
      const out = new Uint32Array(kept.length);
      for (let m = 0; m < kept.length; m++) out[m] = packed[m] % n;
      return out;
    }
    return Uint32Array.from(kept).sort((a, b) => count[b] - count[a] || group[a] - group[b] || res[a] - res[b] || prefix[a] - prefix[b]);
  }
}

/**
 * Merged clusters, as arrays: what a view returns. Each cluster starts as a
 * candidate (its `seed`), and absorbs others.
 */
class Merged {
  constructor(candidates) {
    this.c = candidates;
    this.seeds = [];
    this.count = [];
    this.x = [];
    this.y = [];
    this.z = [];
    this.members = [];
    this.offsets = [0];
    /** For each cluster, the sorted position of its point if it is one shown alone, or -1. */
    this.points = [];
  }

  start(seed) {
    const c = this.c;
    this.seed = seed;
    this.n = c.count[seed];
    [this.sx, this.sy, this.sz] = [c.x[seed], c.y[seed], c.z[seed]];
    this.first = this.members.length;
    this.members.push(seed);
  }

  absorb(i) {
    const c = this.c;
    this.n += c.count[i];
    this.sx += c.x[i];
    this.sy += c.y[i];
    this.sz += c.z[i];
    this.members.push(i);
  }

  /** Keeps the current cluster, or drops it and its members. */
  end(keep) {
    if (!keep) {
      this.members.length = this.first;
      return;
    }
    this.seeds.push(this.seed);
    this.points.push(-1);
    this.count.push(this.n);
    this.x.push(this.sx);
    this.y.push(this.sy);
    this.z.push(this.sz);
    this.offsets.push(this.members.length);
  }

  output() {
    const c = this.c;
    const n = this.seeds.length;
    const out = {
      cells: new BigUint64Array(n),
      counts: Uint32Array.from(this.count),
      centers: new Float64Array(2 * n),
      memberCells: new BigUint64Array(this.members.length),
      memberOffsets: Uint32Array.from(this.offsets),
    };
    let words = new Uint32Array(out.cells.buffer);
    for (let m = 0; m < n; m++) {
      const s = this.seeds[m];
      writeCell(words, m, c.prefix[s], c.res[s]);
      const [x, y, z] = [this.x[m], this.y[m], this.z[m]];
      out.centers[2 * m] = Math.atan2(z, Math.hypot(x, y)) * DEG;
      out.centers[2 * m + 1] = Math.atan2(y, x) * DEG;
    }
    words = new Uint32Array(out.memberCells.buffer);
    this.members.forEach((i, m) => writeCell(words, m, c.prefix[i], c.res[i]));
    if (c.values) {
      out.groups = this.seeds.map((s) => c.values[c.group[s]]);
      out.memberGroups = this.members.map((i) => c.values[c.group[i]]);
    }
    return out;
  }
}

/** Packs sorted keys and positions in one Float64Array, if they fit. */
function sortedPairs(keys, n) {
  let max = 0;
  for (let i = 0; i < n; i++) max = Math.max(max, keys[i]);
  if ((max + 1) * n > 2 ** 53) return null;
  const packed = new Float64Array(n);
  for (let i = 0; i < n; i++) packed[i] = keys[i] * n + i;
  return packed.sort();
}

/** A box on the map. Distances are fractions of the world's width. */
class Area {
  constructor(west, width, north, south) {
    Object.assign(this, { west, width, north, south });
  }

  /** Distance from the west side, going east. */
  x(x) {
    return remEuclid(x - this.west, 1);
  }

  contains(x, y) {
    return (this.width >= 1 || this.x(x) <= this.width) && y >= this.north && y <= this.south;
  }
}

/** Position on a Web Mercator map of the sum of unit vectors x, y, z. */
function position(x, y, z, out) {
  const lat = Math.atan2(z, Math.hypot(x, y)) * DEG;
  out[0] = (Math.atan2(y, x) * DEG) / 360 + 0.5;
  out[1] = mercatorY(lat);
}
const at = new Float64Array(2);

/** A Web Mercator map. */
class View {
  constructor(bounds, zoom, radius) {
    // [west, south, east, north], or MapLibre's [[west, south], [east, north]].
    const list = Array.isArray(bounds) || ArrayBuffer.isView(bounds) ? bounds : null;
    const nested = list?.length === 2 && Array.isArray(list[0]) && Array.isArray(list[1]) && list[0].length === 2 && list[1].length === 2;
    if (!nested && list?.length !== 4) throw new TypeError('bounds must be [west, south, east, north]');
    const [west, south, east, north] = Array.from(nested ? [...list[0], ...list[1]] : list, Number);
    if (![south, west, north, east].every(Number.isFinite) || south > north) {
      throw new RangeError('bounds must be [west, south, east, north], with south <= north');
    }
    if (!(zoom >= -5 && zoom <= 30)) throw new RangeError('zoom must be between -5 and 30');
    if (!(Number.isFinite(radius) && radius >= 1)) throw new RangeError('radius must be a number of pixels >= 1');

    this.radius = radius / (512 * 2 ** zoom);
    const width = (east < west ? remEuclid(east - west, 360) : east - west) / 360;
    this.bounds = new Area(west / 360 + 0.5, width, mercatorY(north), mercatorY(south));
    const pad = PADDING * this.radius;
    const b = this.bounds;
    this.padded = new Area(b.west - pad, b.width + 2 * pad, b.north - pad, b.south + pad);
    // Points beyond the map's latitudes are drawn on its edge.
    this.lats = [
      this.padded.south < mercatorY(-MAX_LAT) ? mercatorLat(this.padded.south) : -90,
      this.padded.north > mercatorY(MAX_LAT) ? mercatorLat(this.padded.north) : 90,
    ];
  }

  /** Resolution for the clusters, at the latitude whose cosine is `cosLat`. */
  resolution(cosLat, finest) {
    cosLat = Math.max(cosLat, Math.cos(MAX_LAT * RAD));
    return resolutionFor(this.radius * (2 * Math.PI * EARTH_RADIUS_KM * cosLat), finest);
  }

  /** Compares the padded view with a circle around everything in a cell. */
  overlap(prefix, res) {
    center(prefix, res);
    const [x, y, z] = vector;
    const latRad = Math.atan2(z, Math.hypot(x, y));
    const [lat, lng] = [latRad * DEG, Math.atan2(y, x) * DEG];
    const angle = (CELL_RADIUS * EDGE_KM[res]) / EARTH_RADIUS_KM;
    const degrees = angle * DEG;
    const [south, north] = this.lats;
    if (lat + degrees < south || lat - degrees > north) return NONE;
    const latInside = lat - degrees >= south && lat + degrees <= north;

    let lngInside;
    if (this.padded.width >= 1) lngInside = true;
    else if (Math.abs(lat) + degrees >= 90) lngInside = false; // contains a pole
    else {
      const half = Math.asin(Math.sin(angle) / Math.cos(latRad)) / (2 * Math.PI);
      const dx = this.padded.x(lng / 360 + 0.5 - half);
      if (dx > this.padded.width && dx + 2 * half < 1) return NONE;
      lngInside = dx + 2 * half <= this.padded.width;
    }
    return latInside && lngInside ? FULL : PARTIAL;
  }

  /** Whether the sum of unit vectors x, y, z is inside the view. */
  inside(x, y, z) {
    position(x, y, z, at);
    return this.bounds.contains(at[0], at[1]);
  }

  /**
   * Merges the candidates by distance on the map, largest first. Clusters
   * of 2 to `minPoints - 1` are kept wherever their center is: their
   * points are shown one by one, if inside the view. Clusters of different
   * groups merge only within `radius / separation`.
   */
  merge(c, minPoints, separation) {
    const { padded, radius } = this;
    const kept = [];
    const xs = [];
    const ys = [];
    for (let i = 0; i < c.count.length; i++) {
      position(c.x[i], c.y[i], c.z[i], at);
      if (!padded.contains(at[0], at[1])) continue;
      kept.push(i);
      xs[i] = padded.x(at[0]);
      ys[i] = at[1];
    }
    const nodes = c.order(kept);
    const n = nodes.length;
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    const groups = new Uint32Array(n);
    for (let m = 0; m < n; m++) [x[m], y[m], groups[m]] = [xs[nodes[m]], ys[nodes[m]], c.group[nodes[m]]];

    // Grid of tiles at least as wide as the radius: what can be merged with
    // a cluster is in the tiles around it. When the view goes around the
    // world, so does the grid.
    const around = padded.width >= 1;
    const columns = Math.max(Math.floor(1 / radius), 1);
    const last = columns - 1;
    const rows = new Float64Array(n);
    const cols = new Float64Array(n);
    const tiles = new Float64Array(n);
    for (let m = 0; m < n; m++) {
      rows[m] = Math.trunc((y[m] - padded.north) / radius);
      cols[m] = Math.min(Math.trunc(x[m] * columns), last);
      tiles[m] = rows[m] * columns + cols[m];
    }
    // The grid: nodes by tile, then by order. A tile is one number if possible.
    const pairs = sortedPairs(tiles, n);
    const grid = sortedPositions(pairs, n, (a, b) => rows[a] - rows[b] || cols[a] - cols[b] || a - b);
    const gRow = gather(rows, grid);
    const gCol = gather(cols, grid);
    const gTile = gather(tiles, grid);
    const gx = gather(x, grid);
    const gy = gather(y, grid);
    const gGroup = gather(groups, grid);
    /** First grid position at or after the tile `row`, `col`. */
    const find = (row, col) => {
      if (pairs) return lowerBound(gTile, 0, n, row * columns + col);
      let a = 0;
      let b = n;
      while (a < b) {
        const m = (a + b) >>> 1;
        if (gRow[m] < row || (gRow[m] === row && gCol[m] < col)) a = m + 1;
        else b = m;
      }
      return a;
    };

    // Squared distances, with Math.hypot (like Rust) only close to the radius.
    const near2 = radius * radius * (1 - 1e-9);
    const far2 = radius * radius * (1 + 1e-9);
    // Between groups: radius / separation, or never.
    const apart = radius / separation;
    const apartNear2 = apart * apart * (1 - 1e-9);
    const apartFar2 = separation === Infinity ? -1 : apart * apart * (1 + 1e-9);
    const used = new Uint8Array(n);
    const out = new Merged(c);
    for (let seed = 0; seed < n; seed++) {
      if (used[seed]) continue;
      used[seed] = 1;
      out.start(nodes[seed]);
      const sx = x[seed];
      const sy = y[seed];
      const sg = groups[seed];
      const row = rows[seed];
      const column = cols[seed];
      let from = Math.max(column - 1, 0);
      let to = Math.min(column + 1, last);
      let wrapped = -1;
      if (around && last >= 3) {
        if (column === 0) wrapped = last;
        else if (column === last) wrapped = 0;
      }
      if (around && last < 3) [from, to] = [0, last];
      for (let r = Math.max(row - 1, 0); r <= row + 1; r++) {
        for (let pass = 0; pass < 2; pass++) {
          const a = pass === 0 ? from : wrapped;
          const b = pass === 0 ? to : wrapped;
          if (a < 0) continue;
          for (let g = find(r, a); g < n; g++) {
            if (gRow[g] > r || gCol[g] > b) break;
            const i = grid[g];
            if (used[i]) continue;
            let dx = Math.abs(sx - gx[g]);
            if (around) dx = Math.min(dx, 1 - dx);
            const dy = sy - gy[g];
            const d2 = dx * dx + dy * dy;
            if (gGroup[g] === sg) {
              if (d2 > far2 || (d2 > near2 && Math.hypot(dx, dy) > radius)) continue;
            } else if (d2 > apartFar2 || (d2 > apartNear2 && Math.hypot(dx, dy) > apart)) continue;
            used[i] = 1;
            out.absorb(nodes[i]);
          }
        }
      }
      out.end((out.n > 1 && out.n < minPoints) || this.inside(out.sx, out.sy, out.sz));
    }
    return out;
  }
}

/** How renderers size their globe, in pixels. */
const GLOBE_RADIUS = {
  // MapLibre GL JS 5 and deck.gl's GlobeView: the Web Mercator scale at the center.
  maplibre: (zoom, stretch) => ((512 * 2 ** zoom) / (2 * Math.PI)) * stretch,
  // Mapbox GL JS 3: the scale at 45° below zoom 3, at the center from zoom 5,
  // shifted on maps under 1024 pixels.
  mapbox: (zoom, stretch, size) => {
    const shift = Math.log2(Math.min(size, 1024) / 1024);
    const x = Math.min(Math.max((zoom - 3 - shift) / 2, 0), 1);
    const t = x * x * (3 - 2 * x);
    return ((512 * 2 ** zoom) / (2 * Math.PI)) * ((1 - t) * Math.SQRT2 + t * stretch);
  },
};
GLOBE_RADIUS['deck.gl'] = GLOBE_RADIUS.maplibre;

/**
 * Angle from the center of a globe of radius `globe` to the point seen
 * `distance` from the center of the screen, by a camera `camera` from the
 * globe's surface; everything in pixels. Beyond the globe, the horizon.
 */
function visibleAngle(globe, camera, distance) {
  // On screen, the point at angle a is camera * globe * sin(a) /
  // (camera + globe - globe * cos(a)) from the center.
  const horizon = Math.acos(globe / (globe + camera));
  const [a, b] = [camera * globe, distance * globe];
  const c = distance * (globe + camera);
  const norm = Math.hypot(a, b);
  if (c >= norm) return horizon;
  return Math.min(Math.asin(c / norm) - Math.atan2(b, a), horizon);
}

/** Squared chord between points of the unit sphere `angle` radians apart. */
function chord2(angle) {
  const c = 2 * Math.sin(angle / 2);
  return c * c;
}

/** Squared distance between two points. */
function distance2(ax, ay, az, bx, by, bz) {
  const [dx, dy, dz] = [ax - bx, ay - by, az - bz];
  return dx * dx + dy * dy + dz * dz;
}

/** The circle of the globe that a view shows. Angles are in radians. */
class Cap {
  constructor(lat, lng, view, radius) {
    if (!(Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng))) {
      throw new RangeError('lat must be between -90 and 90, lng a number');
    }
    if (!(view > 0 && view <= 180)) throw new RangeError('viewRadius must be between 0 and 180 degrees');
    if (!(radius > 0 && radius <= 180)) throw new RangeError('mergeRadius must be between 0 and 180 degrees');
    [view, radius] = [view * RAD, radius * RAD];
    const [la, ln] = [lat * RAD, lng * RAD];
    this.center = [Math.cos(la) * Math.cos(ln), Math.cos(la) * Math.sin(ln), Math.sin(la)];
    this.view = view;
    this.padded = Math.min(view + PADDING * radius, Math.PI);
    this.radius = radius;
    // Angles are compared as squared chords, |a - b|² between unit vectors:
    // with cosines, rounding would decide for distances within ~1e-16 /
    // (1 - cos) of the limit, a thousandth of a radius of a few meters.
    this.view2 = chord2(view);
    this.padded2 = this.padded >= Math.PI ? Infinity : chord2(this.padded);
    this.radius2 = chord2(radius);
  }

  /** The cap a globe map shows, with its pixel radius in degrees. */
  static fromView(view) {
    if (typeof view !== 'object' || view === null) throw new TypeError('view must be an object');
    const lat = number(view, 'lat');
    const lng = number(view, 'lng');
    const zoom = number(view, 'zoom');
    const width = number(view, 'width');
    const height = number(view, 'height');
    const radius = number(view, 'radius', 40);
    const fov = number(view, 'fov', 36.87);
    const renderer = view.renderer ?? 'maplibre';
    if (!Object.hasOwn(GLOBE_RADIUS, renderer)) throw new TypeError('view.renderer must be "maplibre", "mapbox" or "deck.gl"');
    if (!(zoom >= -5 && zoom <= 30)) throw new RangeError('view.zoom must be between -5 and 30');
    if (!(width >= 1 && height >= 1)) throw new RangeError('view.width and view.height must be at least 1 pixel');
    if (radius < 1) throw new RangeError('view.radius must be a number of pixels >= 1');
    if (!(fov > 0 && fov < 180)) throw new RangeError('view.fov must be between 0 and 180 degrees');

    const stretch = 1 / Math.cos(Math.min(MAX_LAT, Math.max(-MAX_LAT, lat)) * RAD);
    const globe = GLOBE_RADIUS[renderer](zoom, stretch, Math.max(width, height));
    const camera = (0.5 * height) / Math.tan((fov * RAD) / 2);
    const viewRadius = visibleAngle(globe, camera, Math.hypot(width, height) / 2);
    const mergeRadius = Math.min(radius / globe, Math.PI);
    return new Cap(lat, lng, viewRadius * DEG, mergeRadius * DEG);
  }

  resolution(finest) {
    return resolutionFor(this.radius * EARTH_RADIUS_KM, finest);
  }

  overlap(prefix, res) {
    if (this.padded >= Math.PI) return FULL;
    center(prefix, res);
    const [x, y, z] = vector;
    const [cx, cy, cz] = this.center;
    const distance = 2 * Math.asin(Math.min(1, Math.sqrt(distance2(x, y, z, cx, cy, cz)) / 2));
    const reach = (CELL_RADIUS * EDGE_KM[res]) / EARTH_RADIUS_KM;
    if (distance - reach > this.padded) return NONE;
    return distance + reach <= this.padded ? FULL : PARTIAL;
  }

  /** Whether the sum of unit vectors x, y, z is inside the view. */
  inside(x, y, z) {
    const norm = Math.sqrt(x * x + y * y + z * z);
    const [cx, cy, cz] = this.center;
    return norm > 0 && distance2(x / norm, y / norm, z / norm, cx, cy, cz) <= this.view2;
  }

  /** Merges the candidates by distance on the sphere, largest first, like `View.merge`. */
  merge(c, minPoints, separation) {
    const [cx, cy, cz] = this.center;
    const kept = [];
    const ux = [];
    const uy = [];
    const uz = [];
    for (let i = 0; i < c.count.length; i++) {
      const [x, y, z] = [c.x[i], c.y[i], c.z[i]];
      const norm = Math.sqrt(x * x + y * y + z * z);
      if (!(norm > 0)) continue;
      const [a, b, d] = [x / norm, y / norm, z / norm];
      if (distance2(a, b, d, cx, cy, cz) > this.padded2) continue;
      kept.push(i);
      [ux[i], uy[i], uz[i]] = [a, b, d];
    }
    const nodes = c.order(kept);
    const n = nodes.length;
    const [x, y, z] = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
    const groups = new Uint32Array(n);
    for (let m = 0; m < n; m++) [x[m], y[m], z[m], groups[m]] = [ux[nodes[m]], uy[nodes[m]], uz[nodes[m]], c.group[nodes[m]]];
    // Between groups: radius / separation, or never.
    const apart2 = separation === Infinity ? -1 : chord2(this.radius / separation);

    // Boxes of space as wide as the merge distance as a chord: what can be
    // merged with a cluster is in the 27 boxes around its own. Boxes are at
    // least 2^-16 wide, so that their numbers are exact.
    const size = Math.max(Math.sqrt(this.radius2) * (1 + 1e-9), 2 ** -16);
    const offset = Math.ceil(1 / size) + 1;
    const side = 2 * offset + 2;
    const box = (v) => Math.floor(v / size) + offset;
    const bx = new Float64Array(n);
    const by = new Float64Array(n);
    const bz = new Float64Array(n);
    const keys = new Float64Array(n);
    for (let m = 0; m < n; m++) {
      [bx[m], by[m], bz[m]] = [box(x[m]), box(y[m]), box(z[m])];
      keys[m] = (bx[m] * side + by[m]) * side + bz[m];
    }
    const pairs = sortedPairs(keys, n);
    const grid = sortedPositions(pairs, n, (a, b) => keys[a] - keys[b] || a - b);
    const gridKeys = gather(keys, grid);

    const used = new Uint8Array(n);
    const out = new Merged(c);
    for (let seed = 0; seed < n; seed++) {
      if (used[seed]) continue;
      used[seed] = 1;
      out.start(nodes[seed]);
      const sx = x[seed];
      const sy = y[seed];
      const sz = z[seed];
      const sg = groups[seed];
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const column = ((bx[seed] + dx) * side + by[seed] + dy) * side + bz[seed];
          for (let g = lowerBound(gridKeys, 0, n, column - 1); g < n && gridKeys[g] <= column + 1; g++) {
            const i = grid[g];
            if (used[i] || distance2(sx, sy, sz, x[i], y[i], z[i]) > (groups[i] === sg ? this.radius2 : apart2)) continue;
            used[i] = 1;
            out.absorb(nodes[i]);
          }
        }
      }
      out.end((out.n > 1 && out.n < minPoints) || this.inside(out.sx, out.sy, out.sz));
    }
    return out;
  }
}

export class ClusterIndex {
  /** Cell keys (base cell and digits), sorted. */
  #keys;
  /** Position in the input of each sorted key. */
  #order;
  /** Running totals of the centers of the active cells. */
  #totals;
  /** Dimensions in use, one bit each. */
  #dimensions = 0;
  /** Properties of ranges of cells, if there are any. */
  #aggregator = null;
  /** Clusters of fewer points or cells are shown as their points or cells. */
  #minPoints;
  /** GeoJSON features, from `fromGeoJSON`. */
  #features = null;
  /** For a MultiPoint index, the point, in `#coords`, of each sorted position. */
  #points = null;
  #coords = null;
  /** For each result of this index: `ranges(i)`, the sorted inputs of cluster `i`. */
  #results = new WeakMap();
  /** Groups: the value of each, the group of each sorted position, and where each group starts. */
  #groupValues = null;
  #groupOf = null;
  #groupIds = null;
  #segments;
  /** Points for the constructor, from `fromLatLngs` and `fromGeoJSON`. */
  static #input = null;

  /**
   * @param {BigUint64Array | ArrayLike<string | bigint>} cells H3 cells, of any resolutions.
   *   Clusters can be at most as fine as the coarsest of them.
   * @param {{ map: (index: number) => object, reduce: (acc: object, props: object) => void }} [options]
   *   Properties of each cluster: `map(index)` gives those of the cell at `index` in
   *   `cells`, as a new object, and `reduce(acc, props)` adds `props` into `acc`.
   *   `minPoints` (default 2): views show clusters of fewer cells as their cells.
   *   `group(index)` gives the group of the cell at `index`, any value: views merge
   *   clusters of different groups only within their radius divided by `separation`.
   */
  constructor(cells, options) {
    const points = ClusterIndex.#input;
    ClusterIndex.#input = null;
    const agg = aggregation(options);
    const minPoints = minPointsOption(options);
    const group = groupOption(options);
    let n;
    let keys;
    let vectors = null;
    let finest = 15;
    if (points) {
      // Key: the cell of each point at `res`; the sums are of the points.
      const { coords, res, ids } = points;
      n = coords.length / 2;
      keys = new Float64Array(n);
      vectors = new Float64Array(3 * n);
      finest = res;
      for (let p = 0; p < n; p++) {
        const [lat, lng] = [coords[2 * p], coords[2 * p + 1]];
        if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
          throw new TypeError(ids ? `feature ${ids[p]} has no finite coordinates` : `point ${p} is not a finite [lat, lng]`);
        }
        unitVector(lat, lng, vector);
        vectors.set(vector, 3 * p);
        keys[p] = encode(vector[0], vector[1], vector[2], res);
      }
    } else {
      // Key: base cell and digits, the low 52 bits of the cell. Unused digits
      // are 7, so the key also gives the resolution.
      n = cells?.length;
      keys = new Float64Array(n ?? 0);
      each(cells, (hi, lo, at) => {
        finest = Math.min(finest, parse(hi, lo, at));
        keys[at] = (hi & 0xfffff) * P32 + lo;
      });
    }
    let order = sortOrder(keys);
    // Groups: numbered as they first come in the input, then each one a
    // range of sorted positions, in cell order.
    this.#segments = [0, n];
    if (group) {
      const ids = new Map();
      const values = [];
      const of = new Uint32Array(n);
      for (let p = 0; p < n; p++) {
        const v = group(points?.ids ? points.ids[p] : p);
        let id = ids.get(v);
        if (id === undefined) {
          id = values.length;
          ids.set(v, id);
          values.push(v);
        }
        of[p] = id;
      }
      const starts = new Uint32Array(values.length + 1);
      for (let p = 0; p < n; p++) starts[of[p] + 1]++;
      for (let g = 0; g < values.length; g++) starts[g + 1] += starts[g];
      const next = starts.slice(0, values.length);
      const byGroup = new Uint32Array(n);
      for (let m = 0; m < n; m++) byGroup[next[of[order[m]]]++] = order[m];
      order = byGroup;
      this.#groupOf = new Uint32Array(n);
      for (let m = 0; m < n; m++) this.#groupOf[m] = of[order[m]];
      [this.#groupValues, this.#groupIds, this.#segments] = [values, ids, Array.from(starts)];
    }
    const sorted = new Float64Array(n);
    for (let m = 0; m < n; m++) sorted[m] = keys[order[m]];

    // Unit vectors of the centers, in sorted order, for their running totals.
    const sortedVectors = new Float64Array(3 * n);
    for (let m = 0; m < n; m++) {
      if (vectors) {
        const p = 3 * order[m];
        vector[0] = vectors[p];
        vector[1] = vectors[p + 1];
        vector[2] = vectors[p + 2];
      } else {
        const key = sorted[m];
        let res = 15;
        for (let t = key; res > 0 && t % 8 === 7; t = (t - 7) / 8) res--;
        const hi = Math.floor(key / P32);
        decode(0x08000000 + res * 2 ** 20 + hi, key - hi * P32, m, vector, 0);
      }
      sortedVectors.set(vector, 3 * m);
    }
    // Positions in the input: features without a geometry are not indexed.
    const ids = points?.ids;
    if (points?.multi) [this.#points, this.#coords] = [order.slice(), points.coords];
    if (ids) for (let m = 0; m < n; m++) order[m] = ids[order[m]];
    this.#features = points?.features ?? null;
    this.#keys = sorted;
    this.#order = order;
    this.#totals = new Totals(n, sortedVectors);
    if (agg) this.#aggregator = new Aggregator(n, (m) => agg.map(order[m]), agg.reduce);
    this.#minPoints = minPoints;
    /** Finest resolution that can be clustered. */
    this.resolution = finest;
  }

  /**
   * Indexes points, as a flat `[lat, lng, lat, lng, ...]` array in degrees,
   * by their cell at `options.res` (default 15): the finest that can be
   * clustered. Cluster centers are the mean of the points, not of their
   * cells. `options.map(index)` and `options.reduce` give properties, as
   * with the constructor.
   */
  static fromLatLngs(coords, options) {
    if (!coords || typeof coords.length !== 'number' || coords.length % 2) {
      throw new TypeError('coords must be a flat [lat, lng, lat, lng, ...] array');
    }
    return ClusterIndex.#fromPoints({ coords, res: resolutionOption(options), ids: null }, options);
  }

  /**
   * Indexes GeoJSON points: a FeatureCollection, or an array of features.
   * Features without a geometry are left out; a MultiPoint is one point per
   * coordinate, each with the feature's properties; other geometries are an
   * error. Like supercluster, `options.map(properties, index)` gives
   * the properties of a feature (by default, a copy of them) and
   * `options.reduce(acc, props)` adds `props` into `acc`.
   */
  static fromGeoJSON(points, options) {
    const features = points?.type === 'FeatureCollection' ? points.features : points;
    if (!features || typeof features.length !== 'number') {
      throw new TypeError('points must be a GeoJSON FeatureCollection, or an array of features');
    }
    const res = resolutionOption(options);
    let total = 0;
    for (let i = 0; i < features.length; i++) {
      const geometry = features[i]?.geometry;
      if (geometry == null) continue;
      if (geometry.type === 'Point') total++;
      else if (geometry.type !== 'MultiPoint') throw new TypeError(`feature ${i} is not a Point or a MultiPoint`);
      else if (typeof geometry.coordinates?.length !== 'number') throw new TypeError(`feature ${i} has no coordinates`);
      else total += geometry.coordinates.length;
    }
    const coords = new Float64Array(2 * total);
    const ids = new Uint32Array(total);
    let n = 0;
    let multi = false;
    const add = (xy, i) => {
      [coords[2 * n], coords[2 * n + 1]] = [xy?.[1], xy?.[0]];
      ids[n++] = i;
    };
    for (let i = 0; i < features.length; i++) {
      const geometry = features[i]?.geometry;
      if (geometry == null) continue;
      if (geometry.type === 'Point') add(geometry.coordinates, i);
      else {
        multi = true;
        for (let k = 0; k < geometry.coordinates.length; k++) add(geometry.coordinates[k], i);
      }
    }
    const map = options?.map ?? ((properties) => ({ ...properties }));
    const props = typeof map === 'function' ? (i) => map(features[i].properties, i) : map;
    const group = groupOption(options);
    const agg = { minPoints: options?.minPoints };
    if (group) agg.group = (i) => group(features[i].properties, i);
    if (options?.reduce !== undefined || options?.map !== undefined) Object.assign(agg, { map: props, reduce: options.reduce });
    return ClusterIndex.#fromPoints({ coords, res, ids, features, multi }, agg);
  }

  static #fromPoints(points, options) {
    ClusterIndex.#input = points;
    try {
      return new ClusterIndex(undefined, options);
    } finally {
      ClusterIndex.#input = null;
    }
  }

  /**
   * Positions, in the input, of the cells or points inside `cell`: a cell of
   * a cluster, or of `memberCells`. It must be at most as fine as the index.
   */
  members(cell, ...group) {
    const ranges = this.#range(cell, group.length ? group[0] : ALL);
    let total = 0;
    for (let t = 0; t < ranges.length; t += 2) total += this.#totals.count(ranges[t], ranges[t + 1]);
    const out = new Uint32Array(total);
    let k = 0;
    for (let t = 0; t < ranges.length; t += 2) {
      for (let p = ranges[t]; p < ranges[t + 1]; p++) if (this.#active(p)) out[k++] = this.#order[p];
    }
    return out;
  }

  /** The value of each group, in the order they first come in the input; null without groups. */
  get groups() {
    return this.#groupValues?.slice() ?? null;
  }

  /**
   * A filter on a value of each point or cell, like a crossfilter
   * dimension: `value(index)` gives that of the input at `index`, a number
   * or anything compared with `<`. Views, `cluster`, `leaves`, `members` and
   * `features` then leave out the inputs that any dimension filters out,
   * along with their properties. Changing a filter updates the index; a
   * range changes only the inputs between its old and new bounds.
   */
  dimension(value) {
    if (typeof value !== 'function') throw new TypeError('dimension needs a function');
    let k = 0;
    while (k < 32 && this.#dimensions & (2 ** k)) k++;
    if (k === 32) throw new RangeError('an index has at most 32 dimensions: dispose of one first');
    const bit = 2 ** k;
    const n = this.length;
    let values = new Array(n);
    let numbers = true;
    for (let m = 0; m < n; m++) {
      const v = value(this.#order[m]);
      values[m] = v;
      if (typeof v !== 'number') numbers = false;
    }
    if (numbers) values = Float64Array.from(values);
    this.#dimensions |= bit;
    return new Dimension(values, (change) => this.#filter(bit, change), () => {
      this.#dimensions &= ~bit;
    });
  }

  /**
   * Sets or clears `bit` in the mask: of every input by `keep(m)`, or of
   * those in `include` and `exclude`, lists of sorted positions. Then
   * updates the totals and properties of the inputs that turned active or
   * inactive.
   */
  #filter(bit, { keep, include = [], exclude = [] }) {
    const totals = this.#totals;
    const n = this.length;
    if (totals.mask === null) {
      if (!keep && exclude.every((list) => list.length === 0)) return;
      const mask = new Uint32Array(n);
      totals.track(mask);
      const agg = this.#aggregator;
      if (agg) {
        agg.active = (m) => mask[m] === 0;
        agg.first = (a, b) => totals.first(a, b);
      }
    }
    const mask = totals.mask;
    const changed = [];
    let sorted = true;
    const set = (m, out) => {
      const old = mask[m];
      const now = (out ? old | bit : old & ~bit) >>> 0;
      if (now === old) return;
      mask[m] = now;
      if ((old === 0) !== (now === 0)) {
        if (changed.length && changed[changed.length - 1] > m) sorted = false;
        changed.push(m);
      }
    };
    if (keep) for (let m = 0; m < n; m++) set(m, !keep(m));
    for (const list of exclude) for (const m of list) set(m, true);
    for (const list of include) for (const m of list) set(m, false);
    if (changed.length === 0) return;
    const ascending = Uint32Array.from(changed);
    if (!sorted) ascending.sort();
    totals.update(ascending);
    this.#aggregator?.update(ascending);
  }

  /** Sorted positions of the inputs inside `cell`, of `group` or of any, as [start, end, ...]. */
  #range(cell, group) {
    let key = 0;
    let res = 0;
    readCell(cell, (hi, lo, r) => {
      key = (hi & 0xfffff) * P32 + lo;
      res = r;
    });
    this.#check(res);
    const s = span(res);
    const prefix = Math.floor(key / s);
    const segments = this.#segments;
    let [from, to] = [0, segments.length - 1];
    if (group !== ALL) {
      if (!this.#groupIds) throw new TypeError('this index has no groups');
      const id = this.#groupIds.get(group);
      if (id === undefined) return [];
      [from, to] = [id, id + 1];
    }
    const out = [];
    for (let g = from; g < to; g++) {
      const a = lowerBound(this.#keys, segments[g], segments[g + 1], prefix * s);
      const b = lowerBound(this.#keys, a, segments[g + 1], (prefix + 1) * s);
      if (a < b) out.push(a, b);
    }
    return out;
  }

  /** Number of cells. */
  get length() {
    return this.#keys.length;
  }

  /** Sum of the centers of the active cells from `a` to `b`, component `c`. */
  #sum(a, b, c) {
    return this.#totals.sum(a, b, c);
  }

  /** Whether the cell at sorted position `m` is active. */
  #active(m) {
    const mask = this.#totals.mask;
    return mask === null || mask[m] === 0;
  }

  /** Adds the cell `prefix` at `res`, made of the cells from `a` to `b`, if any of them is active. */
  #add(candidates, prefix, res, a, b) {
    const count = this.#totals.count(a, b);
    if (count === 0) return;
    const group = this.#groupOf ? this.#groupOf[a] : 0;
    candidates.add(prefix, res, count, this.#sum(a, b, 0), this.#sum(a, b, 1), this.#sum(a, b, 2), a, b, group);
  }

  /**
   * What a view returns, with the properties of each cluster if there are
   * any. Clusters of 2 to `minPoints - 1` become their points or cells
   * inside the view.
   */
  #output(merged, region) {
    const minPoints = this.#minPoints;
    if (merged.count.some((n) => n > 1 && n < minPoints)) this.#expand(merged, region);
    const out = merged.output();
    const { c, members, offsets, points } = merged;
    const { start, end } = c;
    const byStart = (x, y) => start[x] - start[y];
    /** Sorted inputs of cluster `m`, as ranges [a, b, a, b, ...] in order. */
    const ranges = (m) => {
      if (points[m] >= 0) return [points[m], points[m] + 1];
      // Neighbors are often next to each other: one range.
      const cells = members.slice(offsets[m], offsets[m + 1]);
      if (cells.length > 1) cells.sort(byStart);
      const out = [];
      for (let t = 0; t < cells.length; ) {
        const a = start[cells[t]];
        let b = end[cells[t]];
        for (t++; t < cells.length && start[cells[t]] === b; t++) b = end[cells[t]];
        out.push(a, b);
      }
      return out;
    };
    this.#results.set(out, ranges);
    const agg = this.#aggregator;
    if (!agg) return out;
    out.properties = new Array(merged.seeds.length);
    for (let m = 0; m < out.properties.length; m++) {
      const r = ranges(m);
      let acc = null;
      for (let t = 0; t < r.length; t += 2) {
        if (acc) agg.into(acc, r[t], r[t + 1]);
        else acc = agg.range(r[t], r[t + 1]);
      }
      out.properties[m] = acc;
    }
    return out;
  }

  /**
   * Sorted inputs of cluster `i` of `clusters`, as ranges. For a result that
   * this index did not return, such as a copy, those of its `memberCells`,
   * or of its cell.
   */
  #ranges(clusters, i) {
    if (typeof clusters !== 'object' || clusters === null || !ArrayBuffer.isView(clusters.counts)) {
      throw new TypeError('clusters must be the result of a clustering method');
    }
    if (!Number.isInteger(i) || i < 0 || i >= clusters.counts.length) {
      throw new RangeError(`cluster ${i} is not in clusters, which has ${clusters.counts.length}`);
    }
    const ranges = this.#results.get(clusters);
    if (ranges) return ranges(i);
    const { memberCells: cells, memberOffsets: offsets, memberGroups, groups } = clusters;
    const members = cells && offsets;
    const list = members ? cells.subarray(offsets[i], offsets[i + 1]) : [clusters.cells[i]];
    // With groups, each cell's own group, if the result has them.
    const of = members ? memberGroups && ((t) => memberGroups[offsets[i] + t]) : groups && (() => groups[i]);
    const found = [];
    list.forEach((cell, t) => {
      const ranges = this.#range(cell, of && this.#groupIds ? of(t) : ALL);
      for (let r = 0; r < ranges.length; r += 2) found.push([ranges[r], ranges[r + 1]]);
    });
    return found.sort((x, y) => x[0] - y[0]).flat();
  }

  /**
   * Positions, in the input, of the points or cells of cluster `i` of
   * `clusters`, a result of this index: `limit` of them (default 10;
   * Infinity for all), after skipping `offset`. They come in cell order.
   */
  leaves(clusters, i, limit = 10, offset = 0) {
    if (!(limit >= 0)) throw new RangeError('limit must be a number >= 0');
    if (!Number.isInteger(offset) || offset < 0) throw new RangeError('offset must be an integer >= 0');
    const ranges = this.#ranges(clusters, i);
    const out = [];
    const totals = this.#totals;
    for (let t = 0; t < ranges.length && out.length < limit; t += 2) {
      const [a, b] = [ranges[t], ranges[t + 1]];
      const count = totals.count(a, b);
      if (offset >= count) {
        offset -= count;
        continue;
      }
      for (let p = a; p < b && out.length < limit; p++) {
        if (!this.#active(p)) continue;
        if (offset > 0) offset--;
        else out.push(this.#order[p]);
      }
    }
    return Uint32Array.from(out);
  }

  /**
   * `clusters` as GeoJSON point features, like supercluster's getClusters.
   * A cluster has the properties `cluster: true`, `cluster_id` (its position
   * in `clusters`, for `leaves`), `point_count` and
   * `point_count_abbreviated`, with its own properties, if any. A single
   * point is its feature, from `fromGeoJSON`; otherwise, a feature whose
   * `id` is its position in the input and whose properties are its own.
   */
  features(clusters) {
    const n = clusters?.counts?.length;
    if (n === undefined) throw new TypeError('clusters must be the result of a clustering method');
    const { counts, centers, properties } = clusters;
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      const count = counts[i];
      const point = { type: 'Point', coordinates: [centers[2 * i + 1], centers[2 * i]] };
      if (count > 1) {
        out[i] = {
          type: 'Feature',
          id: i,
          properties: { ...properties?.[i], cluster: true, cluster_id: i, point_count: count, point_count_abbreviated: abbreviated(count) },
          geometry: point,
        };
        continue;
      }
      const ranges = this.#ranges(clusters, i);
      let p = -1;
      for (let t = 0; t < ranges.length && p < 0; t += 2) p = this.#totals.first(ranges[t], ranges[t + 1]);
      // A result from before a filter change: its point may be filtered out.
      if (p < 0) p = ranges[0];
      if (!this.#features) {
        out[i] = { type: 'Feature', id: this.#order[p], properties: properties?.[i] ?? {}, geometry: point };
        continue;
      }
      const feature = this.#features[this.#order[p]];
      if (feature.geometry.type === 'Point') {
        out[i] = feature;
        continue;
      }
      // A point of a MultiPoint: its own coordinates.
      const q = this.#points[p];
      out[i] = { type: 'Feature', properties: feature.properties, geometry: { type: 'Point', coordinates: [this.#coords[2 * q + 1], this.#coords[2 * q]] } };
      if (feature.id !== undefined) out[i] = { type: 'Feature', id: feature.id, ...out[i] };
    }
    return out;
  }

  /**
   * Replaces the clusters of 2 to `minPoints - 1` in `merged` with their
   * points or cells inside `region`, in cell order, each one a candidate of
   * its own: its cell at the index's resolution.
   */
  #expand(merged, region) {
    const { c } = merged;
    const res = this.resolution;
    const s = span(res);
    const old = { seeds: merged.seeds, count: merged.count, x: merged.x, y: merged.y, z: merged.z, members: merged.members, offsets: merged.offsets };
    Object.assign(merged, { seeds: [], count: [], x: [], y: [], z: [], members: [], offsets: [0], points: [] });
    for (let m = 0; m < old.seeds.length; m++) {
      const n = old.count[m];
      if (n === 1 || n >= this.#minPoints) {
        merged.seeds.push(old.seeds[m]);
        merged.count.push(n);
        merged.x.push(old.x[m]);
        merged.y.push(old.y[m]);
        merged.z.push(old.z[m]);
        for (let k = old.offsets[m]; k < old.offsets[m + 1]; k++) merged.members.push(old.members[k]);
        merged.offsets.push(merged.members.length);
        merged.points.push(-1);
        continue;
      }
      const cells = old.members.slice(old.offsets[m], old.offsets[m + 1]).sort((a, b) => c.start[a] - c.start[b]);
      for (const i of cells) {
        for (let p = c.start[i]; p < c.end[i]; p++) {
          if (!this.#active(p)) continue;
          const [x, y, z] = [this.#sum(p, p + 1, 0), this.#sum(p, p + 1, 1), this.#sum(p, p + 1, 2)];
          if (!region.inside(x, y, z)) continue;
          const seed = c.count.length;
          c.add(Math.floor(this.#keys[p] / s), res, 1, x, y, z, p, p + 1, c.group[i]);
          merged.seeds.push(seed);
          merged.count.push(1);
          merged.x.push(x);
          merged.y.push(y);
          merged.z.push(z);
          merged.members.push(seed);
          merged.offsets.push(merged.members.length);
          merged.points.push(p);
        }
      }
    }
  }

  /** Calls `fn(prefix, start, end)` for each `res` cell of the cells from `a` to `b`. */
  #split(a, b, res, fn) {
    const s = span(res);
    while (a < b) {
      const prefix = Math.floor(this.#keys[a] / s);
      const end = gallop(this.#keys, a, b, (prefix + 1) * s);
      fn(prefix, a, end);
      a = end;
    }
  }

  /** Ranges of whole `finest` cells that may be in `region`, as [start, end, ...]. */
  #near(region, finest) {
    const keys = this.#keys;
    const ranges = [];
    const visit = (prefix, res, a, b) => {
      const s = span(res);
      a = lowerBound(keys, a, b, prefix * s);
      b = lowerBound(keys, a, b, (prefix + 1) * s);
      if (a === b || this.#totals.count(a, b) === 0) return;
      const overlap = region.overlap(prefix, res);
      if (overlap === NONE) return;
      if (overlap === PARTIAL && res < finest && b - a > FEW) {
        for (let d = 0; d < 7; d++) visit(8 * prefix + d, res + 1, a, b);
      } else ranges.push(a, b);
    };
    const segments = this.#segments;
    for (let g = 0; g + 1 < segments.length; g++) {
      this.#split(segments[g], segments[g + 1], 0, (base, a, b) => visit(base, 0, a, b));
    }
    return ranges;
  }

  #check(res) {
    if (!Number.isInteger(res) || res < 0 || res > 15) throw new RangeError('res must be an integer from 0 to 15');
    if (res > this.resolution) throw new RangeError(`resolution ${res} is finer than the index (${this.resolution})`);
  }

  /**
   * Groups the cells by their parent at `res`, in ascending cell order; in
   * an index with groups, by group and parent, in group then cell order.
   * Each center is the mean of the cells' centers, on the sphere.
   */
  cluster(res) {
    this.#check(res);
    const c = new Candidates(this.#groupValues);
    const segments = this.#segments;
    for (let g = 0; g + 1 < segments.length; g++) {
      this.#split(segments[g], segments[g + 1], res, (prefix, a, b) => this.#add(c, prefix, res, a, b));
    }
    const n = c.count.length;
    const out = { cells: new BigUint64Array(n), counts: Uint32Array.from(c.count), centers: new Float64Array(2 * n) };
    const words = new Uint32Array(out.cells.buffer);
    for (let m = 0; m < n; m++) {
      writeCell(words, m, c.prefix[m], res);
      out.centers[2 * m] = Math.atan2(c.z[m], Math.hypot(c.x[m], c.y[m])) * DEG;
      out.centers[2 * m + 1] = Math.atan2(c.y[m], c.x[m]) * DEG;
    }
    if (c.values) out.groups = c.group.map((g) => c.values[g]);
    const agg = this.#aggregator;
    if (agg) out.properties = c.start.map((a, m) => agg.range(a, c.end[m]));
    this.#results.set(out, (m) => [c.start[m], c.end[m]]);
    return out;
  }

  /**
   * Clusters what a flat (Web Mercator) map shows, by distance on screen.
   *
   * `bounds` is [west, south, east, north] in degrees, like GeoJSON and
   * supercluster, or [[west, south], [east, north]] like MapLibre's
   * `getBounds().toArray()`. It can cross the antimeridian, as `west > east`
   * or with longitudes beyond 180. `zoom` is for 512-pixel tiles, like
   * MapLibre, Mapbox and `clusterGlobeView`: subtract 1 from the zoom of maps
   * with 256-pixel tiles, like Leaflet and Google Maps.
   *
   * From the largest to the smallest, each cluster absorbs those within
   * `radius` pixels (default 40). Clusters are returned in that order, if
   * their center is inside `bounds`. In an index with groups, clusters of
   * different groups merge only within `radius / options.separation`
   * (default Infinity: never).
   */
  clusterView(bounds, zoom, radius = 40, options = undefined) {
    const view = new View(bounds, zoom, radius);
    const separation = separationOption(options);
    const finest = this.resolution;
    const coarse = view.resolution(1, finest);
    const ranges = this.#near(view, coarse);
    // Mercator stretches cells away from the equator, so they need a finer
    // resolution there. Each coarse cell picks its own from its first cell.
    const c = new Candidates(this.#groupValues);
    for (let r = 0; r < ranges.length; r += 2) {
      this.#split(ranges[r], ranges[r + 1], coarse, (_, a, b) => {
        const p = this.#totals.first(a, b);
        if (p < 0) return;
        const sinLat = this.#sum(p, p + 1, 2);
        const res = view.resolution(Math.sqrt(Math.max(1 - sinLat * sinLat, 0)), finest);
        this.#split(a, b, res, (prefix, start, end) => this.#add(c, prefix, res, start, end));
      });
    }
    return this.#output(view.merge(c, this.#minPoints, separation), view);
  }

  /**
   * Clusters what a globe shows, by distance on the sphere.
   *
   * The view is the circle of `viewRadius` degrees around `lat`, `lng` (up
   * to 180: the whole globe). From the largest to the smallest, each cluster
   * absorbs those within `mergeRadius` degrees, measured along the sphere.
   * Clusters are returned in that order, if their center is inside the view.
   * `options.separation` is as for `clusterView`.
   */
  clusterGlobe(lat, lng, viewRadius, mergeRadius, options = undefined) {
    const separation = separationOption(options);
    return this.#cap(new Cap(lat, lng, viewRadius, mergeRadius), separation);
  }

  /**
   * Clusters what a globe map shows, with the merge distance in pixels.
   *
   * The view is what the map shows when looking straight down at `lat`,
   * `lng`, at the renderer's `zoom` (512-pixel tiles), on a map of `width` ×
   * `height` CSS pixels. Tilt and rotation are not taken into account. The
   * merge distance, `radius` pixels (default 40), is exact at the center of
   * the map; towards the horizon, the same distance looks shorter.
   *
   * `renderer` says how the globe's size depends on the zoom: "maplibre"
   * (default) and "deck.gl" scale it with the latitude of the center,
   * "mapbox" does so only from zoom 3 to 5. `fov` is the vertical field of
   * view in degrees (default 36.87, the renderers' default). `separation`
   * is as for `clusterView`.
   */
  clusterGlobeView(view) {
    const cap = Cap.fromView(view);
    const out = this.#cap(cap, separationOption(view, 'view'));
    out.viewRadius = cap.view * DEG;
    out.mergeRadius = cap.radius * DEG;
    return out;
  }

  #cap(cap, separation) {
    const res = cap.resolution(this.resolution);
    const ranges = this.#near(cap, res);
    const c = new Candidates(this.#groupValues);
    for (let r = 0; r < ranges.length; r += 2) {
      this.#split(ranges[r], ranges[r + 1], res, (prefix, a, b) => this.#add(c, prefix, res, a, b));
    }
    return this.#output(cap.merge(c, this.#minPoints, separation), cap);
  }
}
