// Projective geometry for mapping the camera image of a chessboard to a
// flat 8x8 grid. Pure functions, no DOM: shared by the app and the tests.

// Solve the 8x8 linear system for the homography that maps each src[i] to
// dst[i] (four [x, y] pairs). Returns a 3x3 matrix as a flat array of 9.
export function homography(src, dst) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve(A, b);
  if (!h) return null;
  return [...h, 1];
}

// Gaussian elimination with partial pivoting. Returns null if singular.
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-12) return null;
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

export function applyH(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

// Put four tapped points in clockwise order starting at the top-left one
// (image coordinates, y pointing down), whatever order they were tapped in.
export function orderCorners(pts) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const sorted = [...pts].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let start = 0;
  for (let i = 1; i < 4; i++) if (sorted[i][0] + sorted[i][1] < sorted[start][0] + sorted[start][1]) start = i;
  return [0, 1, 2, 3].map((i) => sorted[(start + i) % 4]);
}

// True when the quadrilateral is convex and not tiny: a sanity check on taps.
export function isGoodQuad(q, minSide = 20) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < minSide) return false;
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (cross === 0) return false;
    if (sign && Math.sign(cross) !== sign) return false;
    sign = Math.sign(cross);
  }
  return true;
}

// Homography from board coordinates (0..8 on both axes; (0,0) is the
// top-left corner of the grid as seen in the image) to image pixels.
export function boardToImage(corners) {
  return homography([[0, 0], [8, 0], [8, 8], [0, 8]], corners);
}

// Where the board's corners (normalised, as tapped) may have gone when the
// camera picture switches between portrait and landscape (from/to: [w, h]):
//   upright  the phone was turned and the picture kept upright (auto-rotate):
//            same scene, same centre, frame now wider or taller
//   cw/ccw   the picture itself turned a quarter turn (the phone didn't move,
//            but its orientation sensor flipped)
// Corner order is kept, so each grid square still maps to the same board square.
export function turnCandidates(corners, from, to) {
  const [w0, h0] = from, [w1, h1] = to;
  const s = Math.sqrt((w1 * h1) / (w0 * h0));
  return [
    { kind: 'upright', corners: corners.map(([x, y]) => [(x * w0 * s + (w1 - w0 * s) / 2) / w1, (y * h0 * s + (h1 - h0 * s) / 2) / h1]) },
    { kind: 'cw', corners: corners.map(([x, y]) => [1 - y, x]) },
    { kind: 'ccw', corners: corners.map(([x, y]) => [y, 1 - x]) },
  ];
}
