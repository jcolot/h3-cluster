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
/** A digit rotated 60° counterclockwise. */
const CCW = [0, 5, 3, 1, 6, 4, 2];
/** For each face, and i, j, k from 0 to 2: base cell × 8 + its 60° counterclockwise rotations. */
const FACE_BASE = [128,144,192,264,240,259,393,387,403,64,45,85,176,128,144,329,264,240,32,5,21,121,64,45,249,176,128,16,48,112,80,88,139,193,187,203,0,13,77,40,16,48,145,80,88,33,29,61,65,0,13,129,40,16,56,168,304,72,152,275,113,163,291,24,109,237,8,56,168,49,72,152,34,101,213,1,24,109,17,8,56,208,336,464,232,344,499,305,379,515,96,229,357,104,208,336,169,232,344,35,125,253,25,96,229,57,104,208,248,328,392,352,424,491,465,523,603,120,181,269,224,248,328,337,352,424,36,69,133,97,120,181,209,224,248,400,384,395,256,243,267,195,147,131,560,536,531,419,400,384,299,256,243,664,699,683,595,560,536,457,419,400,200,184,195,136,91,83,115,51,19,360,312,299,283,200,184,219,136,91,504,475,459,451,360,312,371,283,200,288,160,115,272,155,75,307,171,59,440,320,219,435,288,160,411,272,155,576,483,371,587,440,320,571,435,288,512,376,307,496,347,235,467,339,211,672,552,411,659,512,376,611,496,347,776,715,571,787,672,552,771,659,512,600,520,467,488,427,355,395,331,251,752,688,611,651,600,520,531,488,427,856,835,771,811,752,688,683,651,600,456,472,507,592,627,635,667,739,763,296,315,363,416,456,472,563,592,627,192,187,203,259,296,315,403,416,456,368,480,579,448,547,643,507,619,723,216,323,443,280,368,480,363,448,547,112,163,291,139,216,323,203,280,368,568,712,779,584,731,827,579,707,843,408,555,675,432,568,712,443,584,731,304,379,515,275,408,555,291,432,568,768,832,859,784,883,923,779,891,955,608,691,755,656,768,832,675,784,883,464,523,603,499,608,691,515,656,768,680,696,667,808,819,803,859,899,915,528,539,563,648,680,696,755,808,819,392,387,403,491,528,539,603,648,680,760,736,664,632,624,595,505,475,459,872,864,805,745,760,736,617,632,624,940,949,917,849,872,864,721,745,760,720,616,504,640,544,451,577,483,371,848,744,637,793,720,616,705,640,544,939,877,765,905,848,744,841,793,720,840,704,576,824,728,587,777,715,571,904,792,645,929,840,704,889,824,728,938,853,725,969,904,792,953,929,840,952,888,776,920,880,787,857,835,771,968,928,829,961,952,888,897,920,880,937,909,845,945,968,928,913,961,952,912,896,856,800,816,811,665,699,683,944,960,925,865,912,896,737,800,816,936,973,957,873,944,960,761,865,912];
/** Pentagons: faces where leaving the deleted K axis rotates clockwise. */
const CW_OFFSET = { 14: [2, 6], 24: [1, 5], 38: [3, 7], 49: [0, 9], 58: [4, 8], 63: [11, 15], 72: [12, 16], 83: [10, 19], 97: [13, 17], 107: [14, 18] };

/** Per resolution: the linear map from i, j to the gnomonic plane. */
const PLANE = [];
for (let res = 0; res <= 15; res++) {
  const scale = RES0_U_GNOMONIC / Math.sqrt(7) ** res;
  const angle = res % 2 ? AP7_ROT_RADS : 0;
  PLANE.push(scale * Math.cos(angle), scale * Math.sin(angle));
}

/** Per resolution: the inverse map, from the gnomonic plane to i, j. */
const UNPLANE = [];
for (let res = 0; res <= 15; res++) {
  const scale = RES0_U_GNOMONIC / Math.sqrt(7) ** res;
  const angle = res % 2 ? AP7_ROT_RADS : 0;
  UNPLANE.push(Math.cos(angle) / scale, Math.sin(angle) / scale);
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
// the position is computed from, and, for `encode`, the position. `decode`
// keeps its position in local variables instead: V8 keeps those in registers,
// while every access to these is a memory load or store (3× slower).
const digits = new Uint8Array(16);
const path = new Uint8Array(16);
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
  const a = i;
  const b = j;
  const c = k;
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

/** One resolution coarser: the parent, counterclockwise to a Class II resolution. */
function upAperture7(ccw) {
  const a = i - k;
  const b = j - k;
  // Never halfway: the numerators are integers.
  if (ccw) {
    i = Math.round((3 * a - b) / 7);
    j = Math.round((a + 2 * b) / 7);
  } else {
    i = Math.round((2 * a + b) / 7);
    j = Math.round((3 * b - a) / 7);
  }
  k = 0;
  normalize();
}

// Position of a cell in closed form. The walk down the digits is linear: each
// digit adds its unit vector (its bits are i, j, k), scaled and rotated by the
// steps below it, and normalizing only removes (1, 1, 1) multiples. So the
// position at `res` is the base cell's, at `res`, plus a sum over the digits,
// which `decode` reads 3 at a time from tables. Unused digits add nothing.

/** Into `i`, `j`, `k`: what digit `d` at res `r` alone adds to the IJK at res `n`. */
function digitAt(n, r, d) {
  i = (d >> 2) & 1;
  j = (d >> 1) & 1;
  k = d & 1;
  for (let s = r + 1; s <= n; s++) downAperture7(s % 2 === 1);
}

/**
 * CHUNK[3 * (512 * (5 * n + g) + v)]: IJK at res `n` of digits 3g + 1 to
 * 3g + 3 when they read `v` (the first digit in the high bits). Digits past
 * `n`, and invalid 7s, add nothing. Built for each `n` when first used
 * (`BUILT`): all of it takes about 4 ms.
 */
const CHUNK = new Int32Array(16 * 5 * 512 * 3);
const BUILT = new Uint8Array(16);
function buildChunks(n) {
  BUILT[n] = 1;
  const unit = new Int32Array(16 * 8 * 3);
  for (let r = 1; r <= n; r++) {
    for (let d = 1; d < 7; d++) {
      digitAt(n, r, d);
      unit.set([i, j, k], 3 * (8 * r + d));
    }
  }
  // Digit 0, digits past `n` and 7s are 0 in `unit`.
  for (let g = 0; g < 5; g++) {
    let o = 3 * 512 * (5 * n + g);
    const r = 3 * (8 * (3 * g + 1));
    for (let a = r; a < r + 24; a += 3) {
      for (let b = r + 24; b < r + 48; b += 3) {
        for (let c = r + 48; c < r + 72; c += 3) {
          CHUNK[o++] = unit[a] + unit[b] + unit[c];
          CHUNK[o++] = unit[a + 1] + unit[b + 1] + unit[c + 1];
          CHUNK[o++] = unit[a + 2] + unit[b + 2] + unit[c + 2];
        }
      }
    }
  }
}

/** HOME[3 * (122 * n + base)]: the base cell's IJK at res `n`. */
const HOME = new Int32Array(16 * 122 * 3);
for (let b = 0; b < 122; b++) {
  i = BASE[4 * b + 1];
  j = BASE[4 * b + 2];
  k = BASE[4 * b + 3];
  for (let n = 0; n <= 15; n++) {
    if (n > 0) downAperture7(n % 2 === 1);
    HOME.set([i, j, k], 3 * (122 * n + b));
  }
}

/**
 * SEVENS[5 * res + g]: which digits of chunk `g` must be 7 (unused), as the
 * low bit of each digit. `c & c >> 1 & c >> 2 & 0o111` gives the 7s of chunk `c`.
 */
const SEVENS = new Uint16Array(16 * 5);
for (let n = 0; n <= 15; n++) {
  for (let g = 0; g < 5; g++) {
    for (let q = 0; q < 3; q++) if (3 * g + 1 + q > n) SEVENS[5 * n + g] |= 1 << (3 * (2 - q));
  }
}

const IS_PENTAGON = new Uint8Array(128);
for (const p of PENTAGONS) IS_PENTAGON[p] = 1;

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
 * Decodes the cell in `hi`, `lo` and writes its center as a unit vector at
 * `out[o]`. Returns its resolution.
 *
 * It checks the cell like `parse`, but does not fill `digits` and `path`.
 * Its position is in closed form, from `CHUNK` and `HOME`, and the steps of
 * `downAperture7`, `upAperture7` and `normalize` are inlined on local
 * variables: see the note on the decoding state.
 */
export function decode(hi, lo, at, out, o) {
  if (hi >>> 27 !== 1 || (hi >>> 24) & 7) throw new TypeError(`cells[${at}] is not an H3 cell`);
  const res = (hi >>> 20) & 15;
  const base = (hi >>> 13) & 127;
  if (base > 121) throw new TypeError(`cells[${at}] is not an H3 cell`);
  // The 15 digits, 3 at a time: bits 36-44, 27-35, 18-26, 9-17 and 0-8.
  const c0 = (hi >>> 4) & 511;
  const c1 = ((lo >>> 27) | (hi << 5)) & 511;
  const c2 = (lo >>> 18) & 511;
  const c3 = (lo >>> 9) & 511;
  const c4 = lo & 511;
  // Digits past `res` must be 7, and the others must not.
  const row = 5 * res;
  if (
    (c0 & (c0 >> 1) & (c0 >> 2) & 0o111) !== SEVENS[row] ||
    (c1 & (c1 >> 1) & (c1 >> 2) & 0o111) !== SEVENS[row + 1] ||
    (c2 & (c2 >> 1) & (c2 >> 2) & 0o111) !== SEVENS[row + 2] ||
    (c3 & (c3 >> 1) & (c3 >> 2) & 0o111) !== SEVENS[row + 3] ||
    (c4 & (c4 >> 1) & (c4 >> 2) & 0o111) !== SEVENS[row + 4]
  ) {
    throw new TypeError(`cells[${at}] is not an H3 cell`);
  }
  if (BUILT[res] === 0) buildChunks(res);
  let t = 1536 * row;
  let i = CHUNK[t + 3 * c0] + CHUNK[t + 1536 + 3 * c1] + CHUNK[t + 3072 + 3 * c2] + CHUNK[t + 4608 + 3 * c3] + CHUNK[t + 6144 + 3 * c4];
  t++;
  let j = CHUNK[t + 3 * c0] + CHUNK[t + 1536 + 3 * c1] + CHUNK[t + 3072 + 3 * c2] + CHUNK[t + 4608 + 3 * c3] + CHUNK[t + 6144 + 3 * c4];
  t++;
  let k = CHUNK[t + 3 * c0] + CHUNK[t + 1536 + 3 * c1] + CHUNK[t + 3072 + 3 * c2] + CHUNK[t + 4608 + 3 * c3] + CHUNK[t + 6144 + 3 * c4];
  const pentagon = IS_PENTAGON[base] === 1;
  let first = 0;
  if (pentagon) {
    // The first digit that is not 0: 1 is the deleted sequence, and 5 rotates
    // every digit 60° clockwise, so their sum too.
    for (let r = 1; r <= res && !first; r++) {
      const p = 3 * (15 - r);
      first = (p >= 32 ? hi >>> (p - 32) : p > 29 ? (lo >>> p) | (hi << (32 - p)) : lo >>> p) & 7;
    }
    if (first === 1) throw new TypeError(`cells[${at}] is not an H3 cell`);
    if (first === 5) {
      t = i + j;
      j += k;
      k += i;
      i = t;
    }
  }
  t = 3 * (122 * res + base);
  i += HOME[t];
  j += HOME[t + 1];
  k += HOME[t + 2];
  let m = i < j ? (i < k ? i : k) : j < k ? j : k;
  i -= m;
  j -= m;
  k -= m;
  let face = BASE[4 * base];

  if (pentagon || res > 0 || i || j || k) {
    // Overage is checked at a Class II resolution: down one, clockwise.
    const class3 = (res & 1) === 1;
    let oi = i;
    let oj = j;
    let ok = k;
    if (class3) {
      t = 3 * oi + ok;
      ok = oj + 3 * ok;
      oj = oi + 3 * oj;
      oi = t;
      m = oi < oj ? (oi < ok ? oi : ok) : oj < ok ? oj : ok;
      oi -= m;
      oj -= m;
      ok -= m;
    }
    const res2 = class3 ? res + 1 : res;
    const max = MAX_DIM[res2];
    const unit = UNIT_SCALE[res2];
    // Past the edge of its face: move to the adjacent one. Around a pentagon
    // that can take more than one move.
    let pent4 = pentagon && first === 4;
    let moved = false;
    while (oi + oj + ok > max) {
      moved = true;
      let quadrant = 0; // ij
      if (ok > 0) {
        if (oj > 0) quadrant = 2; // jk
        else {
          quadrant = 1; // ki
          if (pent4) {
            // Rotate around the pentagon for its missing sequence: 60°
            // clockwise about (max, 0, 0).
            oi -= max;
            t = oi + oj;
            oj += ok;
            ok += oi;
            oi = t;
            m = oi < oj ? (oi < ok ? oi : ok) : oj < ok ? oj : ok;
            oi = oi - m + max;
            oj -= m;
            ok -= m;
          }
        }
      }
      const n = 15 * face + 5 * quadrant;
      face = NEIGHBORS[n];
      // 60° counterclockwise rotations.
      for (let r = NEIGHBORS[n + 4]; r > 0; r--) {
        t = oi + ok;
        ok += oj;
        oj += oi;
        oi = t;
        m = oi < oj ? (oi < ok ? oi : ok) : oj < ok ? oj : ok;
        oi -= m;
        oj -= m;
        ok -= m;
      }
      oi += NEIGHBORS[n + 1] * unit;
      oj += NEIGHBORS[n + 2] * unit;
      ok += NEIGHBORS[n + 3] * unit;
      m = oi < oj ? (oi < ok ? oi : ok) : oj < ok ? oj : ok;
      oi -= m;
      oj -= m;
      ok -= m;
      if (!pentagon) break;
      pent4 = false;
    }
    if (moved) {
      if (class3) {
        // Back up one resolution, clockwise. Never halfway: the numerators
        // are integers.
        const a = oi - ok;
        const b = oj - ok;
        oi = Math.round((2 * a + b) / 7);
        oj = Math.round((3 * b - a) / 7);
        ok = 0;
        m = oi < oj ? (oi < 0 ? oi : 0) : oj < 0 ? oj : 0;
        oi -= m;
        oj -= m;
        ok -= m;
      }
      i = oi;
      j = oj;
      k = ok;
    }
  }

  // Center: the point of the face's gnomonic plane, normalized.
  const a = i - k;
  const b = j - k;
  const x = a - 0.5 * b;
  const y = b * SQRT3_2;
  const c = PLANE[2 * res];
  const s = PLANE[2 * res + 1];
  const u = c * x - s * y;
  const v = s * x + c * y;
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

/** The hex of a face's grid that contains the point x, y, into `i`, `j`, `k` (from DGGRID, via H3). */
function hex2dToIjk(x, y) {
  const a1 = Math.abs(x);
  const a2 = Math.abs(y);
  // First do a reverse conversion.
  const x2 = a2 / SQRT3_2;
  const x1 = a1 + x2 / 2;
  // Check if we have the center of a hex, otherwise round correctly.
  const m1 = Math.floor(x1);
  const m2 = Math.floor(x2);
  const r1 = x1 - m1;
  const r2 = x2 - m2;
  if (r1 < 0.5) {
    if (r1 < 1 / 3) {
      i = m1;
      j = m2 + (r2 >= (1 + r1) / 2 ? 1 : 0);
    } else {
      i = m1 + (1 - r1 <= r2 && r2 < 2 * r1 ? 1 : 0);
      j = m2 + (r2 >= 1 - r1 ? 1 : 0);
    }
  } else if (r1 < 2 / 3) {
    j = m2 + (r2 >= 1 - r1 ? 1 : 0);
    i = m1 + (2 * r1 - 1 >= r2 || r2 >= 1 - r1 ? 1 : 0);
  } else {
    i = m1 + 1;
    j = m2 + (r2 >= r1 / 2 ? 1 : 0);
  }
  // Now fold across the axes if necessary.
  if (x < 0) {
    const offset = j % 2;
    i -= 2 * (i - (j + offset) / 2) + offset;
  }
  if (y < 0) {
    i -= Math.trunc((2 * j + 1) / 2);
    j = -j;
  }
  k = 0;
  normalize();
}

// Digits of a position in closed form, up to 4 at a time. In a, b = i - k,
// j - k, one resolution finer is a linear map D of determinant 7, and the
// parent rounds D⁻¹: so the digit of a position depends only on it modulo the
// lattice D Z², and its parent is D⁻¹ of the position minus the digit's offset.
// Two steps finer, one counterclockwise and one clockwise, are exactly 7 I:
// (2a + b, 3b - a) and (3a - b, a + 2b) multiply to 7 I in either order. So 4
// digits depend only on a and b modulo 49, and the position 4 resolutions
// coarser is an exact division by 49 (2 digits: by 7). Fewer digits, at the coarsest resolutions, read the same tables.

/**
 * STEPS[3 * (2401 * s + 49 * (a mod 49) + (b mod 49))], for steps from a
 * resolution of parity p (1 for odd, counterclockwise) down n digits, s =
 * 4p + n - 1: the n digits (the finest in the low bits), and the a, b offset
 * they add. STEP_INV[5 * s]: the inverse of the n steps' linear map, as an
 * integer matrix and its determinant (7ⁿ). Built for each s when first used.
 */
const STEPS = new Int32Array(8 * 2401 * 3);
const STEP_INV = new Float64Array(8 * 5);
const STEP_BUILT = new Uint8Array(8);
function buildStep(s) {
  STEP_BUILT[s] = 1;
  const odd = s >= 4;
  const n = (s & 3) + 1;
  // The n steps' map, on the a, b axes.
  const down = (x, y) => {
    i = x;
    j = y;
    k = 0;
    normalize();
    for (let t = n - 1; t >= 0; t--) downAperture7((t & 1) === 0 ? odd : !odd);
    return [i - k, j - k];
  };
  const [m00, m10] = down(1, 0);
  const [m01, m11] = down(0, 1);
  const det = m00 * m11 - m01 * m10;
  STEP_INV.set([m11, -m01, -m10, m00, det], 5 * s);
  for (let x = 0; x < 49; x++) {
    for (let y = 0; y < 49; y++) {
      i = x;
      j = y;
      k = 0;
      normalize();
      let packed = 0;
      for (let t = 0; t < n; t++) {
        const ccw = (t & 1) === 0 ? odd : !odd;
        const ci = i;
        const cj = j;
        const ck = k;
        upAperture7(ccw);
        const pi = i;
        const pj = j;
        const pk = k;
        downAperture7(ccw);
        const di = ci - i;
        const dj = cj - j;
        const dk = ck - k;
        const min = Math.min(di, dj, dk);
        packed |= (4 * (di - min) + 2 * (dj - min) + (dk - min)) << (3 * t);
        i = pi;
        j = pj;
        k = pk;
      }
      // The parent, n resolutions coarser, at the finest: the offset is the rest.
      const [pa, pb] = [i - k, j - k];
      const e = 3 * (2401 * s + 49 * x + y);
      STEPS[e] = packed;
      STEPS[e + 1] = x - (m00 * pa + m01 * pb);
      STEPS[e + 2] = y - (m10 * pa + m11 * pb);
    }
  }
}

/** The first digit that is not 0, or 0. */
function firstDigit(res) {
  for (let r = 1; r <= res; r++) if (digits[r]) return digits[r];
  return 0;
}

function rotateDigits(res, table) {
  for (let r = 1; r <= res; r++) digits[r] = table[digits[r]];
}

/**
 * The cell at `res` that contains the point x, y, z of the unit sphere, as its
 * key: its base cell and digits, unused ones 7 (the low 52 bits of the cell).
 */
export function encode(x, y, z, res) {
  // Nearest face center.
  let f = 0;
  let best = Infinity;
  for (let n = 0; n < 20; n++) {
    const dx = x - CENTER[3 * n];
    const dy = y - CENTER[3 * n + 1];
    const dz = z - CENTER[3 * n + 2];
    const d = dx * dx + dy * dy + dz * dz;
    if (d < best) {
      best = d;
      f = n;
    }
  }
  // Gnomonic projection: the point of the face's tangent plane in the same
  // direction, in the plane's axes, then in the hex grid of `res`.
  const o = 9 * f;
  const dot = x * FACE[o] + y * FACE[o + 1] + z * FACE[o + 2];
  const u = (x * FACE[o + 3] + y * FACE[o + 4] + z * FACE[o + 5]) / dot;
  const v = (x * FACE[o + 6] + y * FACE[o + 7] + z * FACE[o + 8]) / dot;
  const c = UNPLANE[2 * res];
  const s = UNPLANE[2 * res + 1];
  hex2dToIjk(c * u + s * v, c * v - s * u);

  // Digits, from the finest, up to 4 at a time: see the note on STEPS. `| 0`
  // keeps a and b 32-bit integers (they are below 2²⁴), so that V8 uses integer
  // `%` and division, not floating point: 1.6× faster.
  let a = (i - k) | 0;
  let b = (j - k) | 0;
  for (let r = res; r >= 1; ) {
    const n = r < 4 ? r : 4;
    const s = 4 * (r & 1) + n - 1;
    if (STEP_BUILT[s] === 0) buildStep(s);
    const e = 3 * (2401 * s + 49 * ((a % 49 + 49) % 49) + ((b % 49 + 49) % 49));
    let packed = STEPS[e];
    for (let t = 0; t < n; t++, packed >>= 3) digits[r - t] = packed & 7;
    const x = (a - STEPS[e + 1]) | 0;
    const y = (b - STEPS[e + 2]) | 0;
    const m = 5 * s;
    a = ((STEP_INV[m] * x + STEP_INV[m + 1] * y) / STEP_INV[m + 4]) | 0;
    b = ((STEP_INV[m + 2] * x + STEP_INV[m + 3] * y) / STEP_INV[m + 4]) | 0;
    r -= n;
  }
  const min = a < b ? (a < 0 ? a : 0) : b < 0 ? b : 0;
  i = a - min;
  j = b - min;
  k = -min;

  // Base cell, and the digits in its orientation.
  const entry = FACE_BASE[27 * f + 9 * i + 3 * j + k];
  const base = entry >> 3;
  const rotations = entry & 7;
  if (IS_PENTAGON[base] === 1) {
    // Out of the deleted K axis.
    if (firstDigit(res) === 1) {
      const offset = CW_OFFSET[base];
      rotateDigits(res, offset && (offset[0] === f || offset[1] === f) ? CW : CCW);
    }
    for (let n = 0; n < rotations; n++) {
      // Rotating JK would give K, the deleted axis: rotate once more.
      const twice = firstDigit(res) === 3;
      rotateDigits(res, CCW);
      if (twice) rotateDigits(res, CCW);
    }
  } else {
    for (let n = 0; n < rotations; n++) rotateDigits(res, CCW);
  }

  let key = base;
  for (let r = 1; r <= res; r++) key = key * 8 + digits[r];
  const span = 2 ** (3 * (15 - res));
  return (key + 1) * span - 1;
}

/** The unit vector of `lat`, `lng` in degrees, into `out`. */
export function unitVector(lat, lng, out) {
  const la = lat * (Math.PI / 180);
  const ln = lng * (Math.PI / 180);
  const cos = Math.cos(la);
  out[0] = cos * Math.cos(ln);
  out[1] = cos * Math.sin(ln);
  out[2] = Math.sin(la);
}

/** The cell, as a hex string, from its key and resolution. */
function cellString(key, res) {
  const hi = Math.floor(key / 2 ** 32);
  return (0x08000000 + res * 2 ** 20 + hi).toString(16) + (key - hi * 2 ** 32).toString(16).padStart(8, '0');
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

/** The cell at `res` that contains `lat`, `lng` (degrees), as a hex string, like h3-js. */
export function latLngToCell(lat, lng, res) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new TypeError('lat and lng must be finite numbers');
  if (!Number.isInteger(res) || res < 0 || res > 15) throw new RangeError('res must be an integer from 0 to 15');
  unitVector(lat, lng, vector);
  return cellString(encode(vector[0], vector[1], vector[2], res), res);
}

/**
 * Reads one cell (a hex string or a bigint), checks it, and calls
 * `fn(hi, lo, res)`. Its digits are then in `digits` and `path`.
 */
export function readCell(cell, fn) {
  try {
    each([cell], (hi, lo) => fn(hi, lo, parse(hi, lo, 0)));
  } catch (e) {
    if (!(e instanceof TypeError) || !/^cells\[0\]/.test(e.message)) throw e;
    throw new TypeError(`${typeof cell === 'bigint' ? cell.toString(16) : String(cell)} is not an H3 cell`);
  }
}

/** Center of a cell, as [lat, lng] in degrees. */
export function cellToLatLng(cell) {
  readCell(cell, (hi, lo) => decode(hi, lo, 0, vector, 0));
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
  const below = 2 ** (3 * (15 - res));
  each(cells, (hi, lo, n) => {
    const cellRes = decode(hi, lo, n, vector, 0);
    if (cellRes < res) throw new RangeError(`cells[${n}] is coarser than res ${res}`);
    // Parent: base cell and the first `res` digits, as one number (< 2^52):
    // the low 52 bits of the cell, without the digits past `res`.
    const key = Math.floor(((hi & 0xfffff) * 2 ** 32 + lo) / below);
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
