// H3 cells: decoding, centers, and grouping by parent, without an H3 library.
//
// Each cell is decoded from its bits to its position on an icosahedron face
// (integer i, j, k), like H3 does. On a face, the gnomonic projection of a
// cell's center is a linear function of i and j: Class III resolutions only
// add a fixed rotation. The center is that point, normalized: no trigonometry
// per cell. Clusters sum the centers as unit vectors, so their center is the
// mean position on the sphere.

// Tables generated from h3o (BSD-3-Clause), a port of Uber H3 (Apache-2.0).
/** Home face and i, j, k of each base cell. */
const BASE = [1,1,0,0,2,1,1,0,1,0,0,0,2,1,0,0,0,2,0,0,1,1,1,0,1,0,0,1,2,0,0,0,0,1,0,0,2,0,1,0,1,0,1,0,1,0,1,1,3,1,0,0,3,1,1,0,11,2,0,0,4,1,0,0,0,0,0,0,6,0,1,0,0,0,0,1,2,0,1,1,7,0,0,1,2,0,0,1,0,1,1,0,6,0,0,1,10,2,0,0,6,0,0,0,3,0,0,0,11,1,0,0,4,1,1,0,3,0,1,0,0,0,1,1,4,0,0,0,5,0,1,0,0,0,1,0,7,0,1,0,11,1,1,0,7,0,0,0,10,1,0,0,12,2,0,0,6,1,0,1,7,1,0,1,4,0,0,1,3,0,0,1,3,0,1,1,4,0,1,0,6,1,0,0,11,0,0,0,8,0,0,1,5,0,0,1,14,2,0,0,5,0,0,0,12,1,0,0,10,1,1,0,4,0,1,1,12,1,1,0,7,1,0,0,11,0,1,0,10,0,0,0,13,2,0,0,10,0,0,1,11,0,0,1,9,0,1,0,8,0,1,0,6,2,0,0,8,0,0,0,9,0,0,1,14,1,0,0,5,1,0,1,16,0,1,1,8,1,0,1,5,1,0,0,12,0,0,0,7,2,0,0,12,0,1,0,10,0,1,0,9,0,0,0,13,1,0,0,16,0,0,1,15,0,1,1,15,0,1,0,16,0,1,0,14,1,1,0,13,1,1,0,5,2,0,0,8,1,0,0,14,0,0,0,9,1,0,1,14,0,0,1,17,0,0,1,12,0,0,1,16,0,0,0,17,0,1,1,15,0,0,1,16,1,0,1,9,1,0,0,15,0,0,0,13,0,0,0,8,2,0,0,13,0,1,0,17,1,0,1,19,0,1,0,14,0,1,0,19,0,1,1,17,0,1,0,13,0,0,1,17,0,0,0,16,1,0,0,9,2,0,0,15,1,0,1,15,1,0,0,18,0,1,1,18,0,0,1,19,0,0,1,17,1,0,0,19,0,0,0,18,0,1,0,18,1,0,1,19,2,0,0,19,1,0,0,18,0,0,0,19,1,0,1,18,1,0,0];
const PENTAGONS = new Set([4,14,24,38,49,58,63,72,83,97,107,117]);
/** Face centers on the unit sphere: x, y, z. */
const CENTER = [0.2199307791404606,0.6583691780274996,0.7198475378926182,-0.2139234834501421,0.1478171829550703,0.9656017935214205,0.1092625278784797,-0.481195157287321,0.8697775121287253,0.7428567301586791,-0.3593941678278028,0.5648005936517033,0.8112534709140969,0.3448953237639384,0.472138773641393,-0.1055498149613921,0.9794457296411413,0.1718874610009365,-0.8075407579970092,0.1533552485898818,0.5695261994882688,-0.2846148069787907,-0.8644080972654206,0.4144792552473539,0.7405621473854482,-0.6673299564565524,-0.0789837646326737,0.8512303986474293,0.4722343788582681,-0.2289137388687808,-0.7405621473854481,0.6673299564565524,0.0789837646326737,-0.8512303986474292,-0.4722343788582682,0.2289137388687808,0.1055498149613919,-0.9794457296411413,-0.1718874610009365,0.8075407579970092,-0.1533552485898819,-0.5695261994882688,0.2846148069787908,0.8644080972654204,-0.4144792552473539,-0.7428567301586791,0.3593941678278027,-0.5648005936517033,-0.811253470914097,-0.3448953237639382,-0.472138773641393,-0.2199307791404607,-0.6583691780274996,-0.7198475378926182,0.213923483450142,-0.1478171829550704,-0.9656017935214205,-0.1092625278784796,0.481195157287321,-0.8697775121287253];
/** Azimuth of each face's i axis, from its center. */
const AXES = [5.6199582685239395,5.7603390817141875,0.78021365439343,0.4304693639799999,6.130269123335111,2.692877706530643,2.982963003477244,3.532912002790141,3.494305004259568,3.0032141694995382,5.930472956509812,0.13837848409025486,0.4487149470591504,0.15862965011254937,5.891865957979238,2.711123289609793,3.294508837434268,3.80481969224544,3.6644388790551923,2.361378999196363];
/** For each face and quadrant (ij, ki, jk): neighbor face, translation i, j, k, ccw 60° rotations. */
const NEIGHBORS = [4,2,0,2,1,1,2,2,0,5,5,0,2,2,3,0,2,0,2,1,2,2,2,0,5,6,0,2,2,3,1,2,0,2,1,3,2,2,0,5,7,0,2,2,3,2,2,0,2,1,4,2,2,0,5,8,0,2,2,3,3,2,0,2,1,0,2,2,0,5,9,0,2,2,3,10,2,2,0,3,14,2,0,2,3,0,0,2,2,3,11,2,2,0,3,10,2,0,2,3,1,0,2,2,3,12,2,2,0,3,11,2,0,2,3,2,0,2,2,3,13,2,2,0,3,12,2,0,2,3,3,0,2,2,3,14,2,2,0,3,13,2,0,2,3,4,0,2,2,3,5,2,2,0,3,6,2,0,2,3,15,0,2,2,3,6,2,2,0,3,7,2,0,2,3,16,0,2,2,3,7,2,2,0,3,8,2,0,2,3,17,0,2,2,3,8,2,2,0,3,9,2,0,2,3,18,0,2,2,3,9,2,2,0,3,5,2,0,2,3,19,0,2,2,3,16,2,0,2,1,19,2,2,0,5,10,0,2,2,3,17,2,0,2,1,15,2,2,0,5,11,0,2,2,3,18,2,0,2,1,16,2,2,0,5,12,0,2,2,3,19,2,0,2,1,17,2,2,0,5,13,0,2,2,3,15,2,0,2,1,18,2,2,0,5,14,0,2,2,3];

/** Largest i + j + k on a face, and unit translation, at Class II resolutions. */
const MAX_DIM = [2, -1, 14, -1, 98, -1, 686, -1, 4802, -1, 33614, -1, 235298, -1, 1647086, -1, 11529602];
const UNIT_SCALE = [1, -1, 7, -1, 49, -1, 343, -1, 2401, -1, 16807, -1, 117649, -1, 823543, -1, 5764801];
const RES0_U_GNOMONIC = 0.381966011250105;
const AP7_ROT_RADS = 0.3334731722518321;
const SQRT3_2 = 0.8660254037844386;
/** A digit rotated 60° clockwise. */
const CW = [0, 3, 6, 2, 5, 1, 4];

/** Per resolution: the linear map from i, j to the gnomonic plane. */
const PLANE = [];
for (let res = 0; res <= 15; res++) {
  const scale = RES0_U_GNOMONIC / Math.sqrt(7) ** res;
  const angle = res % 2 ? AP7_ROT_RADS : 0;
  PLANE.push(scale * Math.cos(angle), scale * Math.sin(angle));
}

/** Per face: center and the plane's axes, as x, y, z of C, E1, E2. */
const FACE = new Float64Array(20 * 9);
for (let f = 0; f < 20; f++) {
  const [cx, cy, cz] = CENTER.slice(3 * f, 3 * f + 3);
  // Local north and east at the face center.
  let [nx, ny, nz] = [-cz * cx, -cz * cy, 1 - cz * cz];
  const n = Math.hypot(nx, ny, nz);
  [nx, ny, nz] = [nx / n, ny / n, nz / n];
  const [ex, ey, ez] = [ny * cz - nz * cy, nz * cx - nx * cz, nx * cy - ny * cx];
  const [cos, sin] = [Math.cos(AXES[f]), Math.sin(AXES[f])];
  FACE.set([cx, cy, cz, cos * nx + sin * ex, cos * ny + sin * ey, cos * nz + sin * ez,
    sin * nx - cos * ex, sin * ny - cos * ey, sin * nz - cos * ez], 9 * f);
}

// Decoding state, reused for every cell: the digits as in the index, the ones
// the position is computed from, and the position.
const digits = new Uint8Array(16);
const path = new Uint8Array(16);
let face = 0;
let i = 0;
let j = 0;
let k = 0;

function normalize() {
  const min = Math.min(i, j, k);
  i -= min;
  j -= min;
  k -= min;
}

/** One resolution finer: Class III rotates counterclockwise, Class II clockwise. */
function downAperture7(ccw) {
  const [a, b, c] = [i, j, k];
  if (ccw) {
    i = 3 * a + b;
    j = 3 * b + c;
    k = a + 3 * c;
  } else {
    i = 3 * a + c;
    j = a + 3 * b;
    k = b + 3 * c;
  }
  normalize();
}

/** One resolution coarser, from a Class II to a Class III resolution. */
function upAperture7() {
  const [a, b] = [i - k, j - k];
  [i, j, k] = [Math.round((2 * a + b) / 7), Math.round((3 * b - a) / 7), 0];
  normalize();
}

function rotate60(ccw) {
  [i, j, k] = ccw ? [i + k, i + j, j + k] : [i + j, j + k, i + k];
  normalize();
}

/** Moves to the adjacent face if the position is past the edge of its own. */
function adjustOverage(res, pent4) {
  const max = MAX_DIM[res];
  if (i + j + k <= max) return false;
  let quadrant = 0; // ij
  if (k > 0) {
    if (j > 0) quadrant = 2; // jk
    else {
      quadrant = 1; // ki
      if (pent4) {
        // Rotate around the pentagon for its missing sequence.
        i -= max;
        rotate60(false);
        i += max;
      }
    }
  }
  const o = 15 * face + 5 * quadrant;
  face = NEIGHBORS[o];
  for (let r = 0; r < NEIGHBORS[o + 4]; r++) rotate60(true);
  const unit = UNIT_SCALE[res];
  i += NEIGHBORS[o + 1] * unit;
  j += NEIGHBORS[o + 2] * unit;
  k += NEIGHBORS[o + 3] * unit;
  normalize();
  return true;
}

const firstAxe = (res) => {
  for (let r = 1; r <= res; r++) if (path[r]) return path[r];
  return 0;
};

/**
 * Checks the cell in `hi`, `lo` (`cells[at]` for errors), and reads its digits
 * into `digits` and `path`. Returns its resolution.
 */
export function parse(hi, lo, at) {
  if (hi >>> 27 !== 1 || (hi >>> 24) & 7) throw new TypeError(`cells[${at}] is not an H3 cell`);
  const res = (hi >>> 20) & 15;
  const base = (hi >>> 13) & 127;
  if (base > 121) throw new TypeError(`cells[${at}] is not an H3 cell`);
  for (let r = 1; r <= 15; r++) {
    const p = 3 * (15 - r);
    const d = (p >= 32 ? hi >>> (p - 32) : p > 29 ? (lo >>> p) | (hi << (32 - p)) : lo >>> p) & 7;
    if ((r <= res) === (d === 7)) throw new TypeError(`cells[${at}] is not an H3 cell`);
    digits[r] = d;
    path[r] = d;
  }
  const pentagon = PENTAGONS.has(base);
  if (pentagon) {
    const first = firstAxe(res);
    if (first === 1) throw new TypeError(`cells[${at}] is not an H3 cell`); // deleted sequence
    if (first === 5) for (let r = 1; r <= res; r++) path[r] = CW[path[r]];
  }
  return res;
}

/**
 * Decodes the cell in `hi`, `lo` into `face`, `i`, `j`, `k`, and writes its
 * center as a unit vector at `out[o]`. Returns its resolution.
 */
export function decode(hi, lo, at, out, o) {
  const res = parse(hi, lo, at);
  const base = (hi >>> 13) & 127;
  const pentagon = PENTAGONS.has(base);
  face = BASE[4 * base];
  i = BASE[4 * base + 1];
  j = BASE[4 * base + 2];
  k = BASE[4 * base + 3];
  for (let r = 1; r <= res; r++) {
    downAperture7(r % 2 === 1);
    const d = path[r];
    i += (d >> 2) & 1;
    j += (d >> 1) & 1;
    k += d & 1;
    normalize();
  }

  if (pentagon || res > 0 || i || j || k) {
    const [i0, j0, k0] = [i, j, k];
    const class3 = res % 2 === 1;
    if (class3) downAperture7(false);
    const res2 = class3 ? res + 1 : res;
    if (adjustOverage(res2, pentagon && firstAxe(res) === 4)) {
      if (pentagon) while (adjustOverage(res2, false));
      if (class3) upAperture7();
    } else if (class3) {
      [i, j, k] = [i0, j0, k0];
    }
  }

  // Center: the point of the face's gnomonic plane, normalized.
  const [a, b] = [i - k, j - k];
  const [x, y] = [a - 0.5 * b, b * SQRT3_2];
  const [c, s] = [PLANE[2 * res], PLANE[2 * res + 1]];
  const [u, v] = [c * x - s * y, s * x + c * y];
  const f = 9 * face;
  const px = FACE[f] + u * FACE[f + 3] + v * FACE[f + 6];
  const py = FACE[f + 1] + u * FACE[f + 4] + v * FACE[f + 7];
  const pz = FACE[f + 2] + u * FACE[f + 5] + v * FACE[f + 8];
  const n = Math.sqrt(px * px + py * py + pz * pz);
  out[o] = px / n;
  out[o + 1] = py / n;
  out[o + 2] = pz / n;
  return res;
}

/**
 * Positions of the low and high 32 bits of a 64-bit number, in a Uint32Array
 * over the same memory: they depend on the machine's byte order.
 */
export const LO = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1 ? 0 : 1;
export const HI = 1 - LO;

/**
 * Calls `fn(hi, lo, index)` for each cell: a BigUint64Array, or an array of
 * hex strings or bigints.
 */
export function each(cells, fn) {
  if (cells instanceof BigUint64Array) {
    const words = new Uint32Array(cells.buffer, cells.byteOffset, 2 * cells.length);
    for (let n = 0; n < cells.length; n++) fn(words[2 * n + HI], words[2 * n + LO], n);
  } else {
    if (!cells || typeof cells.length !== 'number') throw new TypeError('cells must be a BigUint64Array or an array of H3 cells');
    for (let n = 0; n < cells.length; n++) {
      const s = cells[n];
      if (typeof s === 'bigint' && s >= 0n && s < 1n << 64n) {
        fn(Number(s >> 32n), Number(s & 0xffffffffn), n);
      } else if (typeof s === 'string' && /^[0-9a-f]{1,16}$/i.test(s)) {
        fn(s.length > 8 ? parseInt(s.slice(0, -8), 16) : 0, parseInt(s.slice(-8), 16), n);
      } else {
        throw new TypeError(`cells[${n}] is not an H3 cell`);
      }
    }
  }
}

const vector = new Float64Array(3);

/** Center of a cell, as [lat, lng] in degrees. */
export function cellToLatLng(cell) {
  each([cell], (hi, lo) => {
    try {
      decode(hi, lo, 0, vector, 0);
    } catch {
      throw new TypeError(`${typeof cell === 'bigint' ? cell.toString(16) : cell} is not an H3 cell`);
    }
  });
  const [x, y, z] = vector;
  return [(Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI, (Math.atan2(y, x) * 180) / Math.PI];
}

/**
 * Groups `cells` by their parent at `res`, in ascending parent order. Cells
 * can have any resolution from `res` to 15.
 *
 * @param {BigUint64Array | ArrayLike<string | bigint>} cells
 * @param {number} res
 * @returns {{cells: BigUint64Array, counts: Uint32Array, centers: Float64Array}}
 *   Each cluster's parent cell, number of cells, and mean center as
 *   [lat, lng, lat, lng, ...] in degrees.
 */
export function cluster(cells, res) {
  if (!Number.isInteger(res) || res < 0 || res > 15) throw new RangeError('res must be an integer from 0 to 15');
  const index = new Map();
  const counts = [];
  let sums = new Float64Array(3 * 64);
  each(cells, (hi, lo, n) => {
    const cellRes = decode(hi, lo, n, vector, 0);
    if (cellRes < res) throw new RangeError(`cells[${n}] is coarser than res ${res}`);
    // Parent: base cell and the first `res` digits, as one number (< 2^52).
    let key = (hi >>> 13) & 127;
    for (let r = 1; r <= res; r++) key = key * 8 + digits[r];
    let c = index.get(key);
    if (c === undefined) {
      c = counts.length;
      index.set(key, c);
      counts.push(0);
      if (3 * counts.length > sums.length) {
        const grown = new Float64Array(2 * sums.length);
        grown.set(sums);
        sums = grown;
      }
    }
    counts[c]++;
    sums[3 * c] += vector[0];
    sums[3 * c + 1] += vector[1];
    sums[3 * c + 2] += vector[2];
  });
  const keys = Float64Array.from(index.keys()).sort();
  const out = {
    cells: new BigUint64Array(keys.length),
    counts: new Uint32Array(keys.length),
    centers: new Float64Array(2 * keys.length),
  };
  // Parent cell: mode 1, resolution, then the key, then unused digits (7).
  const words = new Uint32Array(out.cells.buffer);
  const shift = 3 * (15 - res);
  const header = 0x08000000 | (res << 20);
  // Unused digits: the low `shift` bits set, split in two words.
  const maskHi = shift > 32 ? 2 ** (shift - 32) - 1 : 0;
  const maskLo = shift >= 32 ? 2 ** 32 - 1 : 2 ** shift - 1;
  for (let n = 0; n < keys.length; n++) {
    const key = keys[n];
    const c = index.get(key);
    // key * 2^shift, as two 32-bit words (exact: key < 2^52), plus the mask,
    // which only fills bits the key leaves at zero.
    const scaled = key * 2 ** shift;
    const hi = Math.floor(scaled / 2 ** 32);
    words[2 * n + LO] = scaled - hi * 2 ** 32 + maskLo;
    words[2 * n + HI] = header + hi + maskHi;
    const [x, y, z] = [sums[3 * c], sums[3 * c + 1], sums[3 * c + 2]];
    out.counts[n] = counts[c];
    out.centers[2 * n] = (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI;
    out.centers[2 * n + 1] = (Math.atan2(y, x) * 180) / Math.PI;
  }
  return out;
}
