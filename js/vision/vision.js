// Turns camera frames of a calibrated board into per-square colour
// descriptors and compares them. Pure functions, no DOM.
//
// Grid squares are indexed g = row * 8 + col in *image* orientation: row 0
// is the edge of the board between the first two corners tapped (after
// ordering, the top of the image). `rot` (0-3) says how that grid maps onto
// real chess squares, so the camera can look at the board from any side.
import { boardToImage, applyH } from './geometry.js';

const FILES = 'abcdefgh';
export const CELLS = 4;            // descriptor is CELLS x CELLS colour cells per square
export const SUB = 3;              // SUB x SUB sample points per cell
export const INSET = 0.2;          // ignore this fraction of the square at each edge
export const DESC = CELLS * CELLS * 3;

// Chess square name for grid cell (row, col) under rotation rot.
export function gridToSquare(row, col, rot) {
  let r = row, c = col;
  for (let k = 0; k < rot; k++) [r, c] = [c, 7 - r];
  return FILES[c] + (8 - r);
}

// Inverse of gridToSquare: grid index for a chess square.
export function squareToGrid(square, rot) {
  for (let g = 0; g < 64; g++) if (gridToSquare(g >> 3, g & 7, rot) === square) return g;
  return -1;
}

export function isDarkSquare(square) {
  return (FILES.indexOf(square[0]) + parseInt(square[1], 10)) % 2 === 1; // a1 is dark
}

// Precompute the pixel offsets (into an RGBA buffer of width w, height h)
// sampled for every cell of every square. corners: 4 clockwise image points.
export function buildSampler(corners, w, h) {
  const H = boardToImage(corners);
  if (!H) return null;
  const per = SUB * SUB;
  const idx = new Int32Array(64 * CELLS * CELLS * per);
  let k = 0;
  const span = 1 - 2 * INSET;
  for (let g = 0; g < 64; g++) {
    const row = g >> 3, col = g & 7;
    for (let cy = 0; cy < CELLS; cy++) {
      for (let cx = 0; cx < CELLS; cx++) {
        for (let sy = 0; sy < SUB; sy++) {
          for (let sx = 0; sx < SUB; sx++) {
            const u = col + INSET + span * (cx + (sx + 0.5) / SUB) / CELLS;
            const v = row + INSET + span * (cy + (sy + 0.5) / SUB) / CELLS;
            const [x, y] = applyH(H, u, v);
            const px = Math.min(w - 1, Math.max(0, Math.round(x)));
            const py = Math.min(h - 1, Math.max(0, Math.round(y)));
            idx[k++] = (py * w + px) * 4;
          }
        }
      }
    }
  }
  return { idx, H, w, h };
}

// Descriptor of every square: Float32Array(64 * DESC), RGB means per cell.
// Brightness is normalised over the whole board, so camera auto-exposure
// and gentle lighting changes do not look like moves.
export function extractFeatures(rgba, sampler) {
  const { idx } = sampler;
  const per = SUB * SUB;
  const nCells = 64 * CELLS * CELLS;
  const out = new Float32Array(nCells * 3);
  let total = 0;
  for (let cell = 0, k = 0; cell < nCells; cell++) {
    let r = 0, g = 0, b = 0;
    for (let s = 0; s < per; s++, k++) {
      const o = idx[k];
      r += rgba[o]; g += rgba[o + 1]; b += rgba[o + 2];
    }
    out[cell * 3] = r / per; out[cell * 3 + 1] = g / per; out[cell * 3 + 2] = b / per;
    total += r + g + b;
  }
  const mean = total / (nCells * per * 3);
  const gain = mean > 1 ? 110 / mean : 1;
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  return out;
}

// Average several descriptor frames (reduces sensor noise).
export function averageFeatures(frames) {
  const out = new Float32Array(frames[0].length);
  for (const f of frames) for (let i = 0; i < out.length; i++) out[i] += f[i];
  for (let i = 0; i < out.length; i++) out[i] /= frames.length;
  return out;
}

// How different one square looks between two descriptor frames: the mean
// colour distance of the most-changed half of its cells.
function squareDiff(a, b, g) {
  const n = CELLS * CELLS;
  const d = new Array(n);
  const base = g * DESC;
  for (let c = 0; c < n; c++) {
    const o = base + c * 3;
    const dr = a[o] - b[o], dg = a[o + 1] - b[o + 1], db = a[o + 2] - b[o + 2];
    d[c] = Math.sqrt(dr * dr + dg * dg + db * db);
  }
  d.sort((x, y) => y - x);
  let s = 0;
  const top = n >> 1;
  for (let i = 0; i < top; i++) s += d[i];
  return s / top;
}

// Float32Array(64) of per-square differences, grid-indexed.
export function gridDiffs(a, b) {
  const out = new Float32Array(64);
  for (let g = 0; g < 64; g++) out[g] = squareDiff(a, b, g);
  return out;
}

// Same, keyed by chess square name.
export function squareDiffs(a, b, rot) {
  const d = gridDiffs(a, b);
  const out = {};
  for (let g = 0; g < 64; g++) out[gridToSquare(g >> 3, g & 7, rot)] = d[g];
  return out;
}

export function median(values) {
  const v = Array.from(values).sort((x, y) => x - y);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

// k-th largest value (1-based).
export function kthLargest(values, k) {
  const v = Array.from(values).sort((x, y) => y - x);
  return v[Math.min(k, v.length) - 1];
}

function squareMean(f, g) {
  const out = [0, 0, 0];
  const n = CELLS * CELLS;
  for (let c = 0; c < n; c++) for (let ch = 0; ch < 3; ch++) out[ch] += f[g * DESC + c * 3 + ch];
  return out.map((x) => x / n);
}
const lum = (rgb) => 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];

function meanDesc(f, grids) {
  const out = new Float32Array(DESC);
  for (const g of grids) for (let i = 0; i < DESC; i++) out[i] += f[g * DESC + i];
  for (let i = 0; i < DESC; i++) out[i] /= grids.length || 1;
  return out;
}

function descDist(f, g, model) {
  let s = 0;
  const n = CELLS * CELLS;
  for (let c = 0; c < n; c++) {
    const o = g * DESC + c * 3;
    const dr = f[o] - model[c * 3], dg = f[o + 1] - model[c * 3 + 1], db = f[o + 2] - model[c * 3 + 2];
    s += Math.sqrt(dr * dr + dg * dg + db * db);
  }
  return s / n;
}

// Work out how the grid maps to chess squares from a frame of the starting
// position. Ranks 3-6 are empty and form a clean checkerboard, which tells
// us which axis the players sit on; White's pieces are brighter than
// Black's, which tells us which end White is at.
export function detectOrientation(f) {
  const lums = [];
  for (let g = 0; g < 64; g++) lums.push(lum(squareMean(f, g)));
  const result = [];
  for (let rot = 0; rot < 4; rot++) {
    const empty = { light: [], dark: [] };
    let white = 0, black = 0;
    for (let g = 0; g < 64; g++) {
      const sq = gridToSquare(g >> 3, g & 7, rot);
      const rank = parseInt(sq[1], 10);
      if (rank >= 3 && rank <= 6) empty[isDarkSquare(sq) ? 'dark' : 'light'].push(g);
      else if (rank <= 2) white += lums[g];
      else black += lums[g];
    }
    // spread of the "empty" squares around their colour's mean: low when
    // the guess is right, because then they really are empty
    let spread = 0;
    for (const k of ['light', 'dark']) {
      const m = meanDesc(f, empty[k]);
      for (const g of empty[k]) spread += descDist(f, g, m);
    }
    spread /= 32;
    // empty dark squares should be darker than empty light ones
    const parity = mean(empty.light.map((g) => lums[g])) - mean(empty.dark.map((g) => lums[g]));
    result.push({ rot, spread, brightness: (white - black) / 16, parity });
  }
  // choose the axis (rot 0/2 vs 1/3) by spread, then the end by brightness
  const axisA = (result[0].spread + result[2].spread) / 2;
  const axisB = (result[1].spread + result[3].spread) / 2;
  const pair = axisA <= axisB ? [result[0], result[2]] : [result[1], result[3]];
  const best = pair[0].brightness >= pair[1].brightness ? pair[0] : pair[1];
  const axisConfidence = Math.abs(axisA - axisB) / Math.max(axisA, axisB, 1e-6);
  return { rot: best.rot, axisConfidence, colorConfidence: Math.abs(pair[0].brightness), parityOk: best.parity > 0, candidates: result };
}

// Occupant of each square in the starting position.
export function startOccupant(sq) {
  const rank = parseInt(sq[1], 10);
  return rank <= 2 ? 'w' : rank >= 7 ? 'b' : 'e';
}

// Learn what empty squares, White pieces and Black pieces look like on
// light and dark squares, from a frame of a known position (by default the
// starting position). occupant(square) gives 'e', 'w' or 'b'. A group with
// no examples (say, no White piece on a light square late in the game)
// keeps its look from `prev`.
export function learnModel(f, rot, occupant = startOccupant, prev = null) {
  const groups = { e: { light: [], dark: [] }, w: { light: [], dark: [] }, b: { light: [], dark: [] } };
  for (let g = 0; g < 64; g++) {
    const sq = gridToSquare(g >> 3, g & 7, rot);
    groups[occupant(sq)][isDarkSquare(sq) ? 'dark' : 'light'].push(g);
  }
  const model = { rot, classes: {} };
  for (const cls of ['e', 'w', 'b']) {
    model.classes[cls] = {};
    for (const shade of ['light', 'dark']) {
      const list = groups[cls][shade];
      model.classes[cls][shade] = list.length || !prev ? meanDesc(f, list) : prev.classes[cls][shade];
    }
  }
  // typical distance between an empty square and an occupied one, and the
  // spread of empty squares around their own mean: sets the scale for
  // turning distances into probabilities
  let occ = 0, emp = 0, nOcc = 0, nEmp = 0;
  for (const cls of ['e', 'w', 'b']) {
    for (const shade of ['light', 'dark']) {
      for (const g of groups[cls][shade]) {
        const d = descDist(f, g, model.classes.e[shade]);
        if (cls === 'e') { emp += d; nEmp++; } else { occ += d; nOcc++; }
      }
    }
  }
  model.occupiedDist = nOcc ? occ / nOcc : prev ? prev.occupiedDist : 40;
  model.emptyDist = nEmp ? emp / nEmp : prev ? prev.emptyDist : 5;
  return model;
}

// Per chess square, how likely it is to hold nothing ('e'), a White piece
// ('w') or a Black piece ('b'): { e4: { e, w, b }, ... }.
export function classify(f, model) {
  const out = {};
  const tau = Math.max(3, 0.15 * Math.max(model.occupiedDist, model.emptyDist * 3));
  for (let g = 0; g < 64; g++) {
    const sq = gridToSquare(g >> 3, g & 7, model.rot);
    const shade = isDarkSquare(sq) ? 'dark' : 'light';
    const d = {};
    let min = Infinity;
    for (const cls of ['e', 'w', 'b']) { d[cls] = descDist(f, g, model.classes[cls][shade]); min = Math.min(min, d[cls]); }
    let sum = 0;
    const p = {};
    for (const cls of ['e', 'w', 'b']) { p[cls] = Math.exp(-(d[cls] - min) / tau); sum += p[cls]; }
    for (const cls of ['e', 'w', 'b']) p[cls] /= sum;
    out[sq] = p;
  }
  return out;
}

function mean(a) { return a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0; }
