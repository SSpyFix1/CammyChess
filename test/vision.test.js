// Board-camera vision: geometry, orientation and move detection, run on
// synthetic camera images of a board seen in perspective.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../js/chess.js';
import { homography, applyH, orderCorners, isGoodQuad, boardToImage } from '../js/vision/geometry.js';
import { buildSampler, extractFeatures, squareDiffs, detectOrientation, learnModel, classify, gridToSquare, squareToGrid, isDarkSquare } from '../js/vision/vision.js';
import { inferMove, moveSquares, sanToSpeech } from '../js/vision/infer.js';

const W = 480, H = 360;
const CORNERS = [[92, 48], [398, 62], [452, 330], [40, 318]]; // clockwise from top-left

// Seeded random numbers so the tests are repeatable.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Draw a camera frame of `chess` seen through the given corners. Pieces
// are discs, plus a second blob "above" each one (towards the far edge of
// the image) the way a tall piece covers part of the square behind it.
function render(chess, rot, { corners = CORNERS, noise = 6, seed = 1, brightness = 1 } = {}) {
  const toBoard = homography(corners, [[0, 0], [8, 0], [8, 8], [0, 8]]);
  const board = chess.boardArray();
  const pieceAt = (sq) => board[8 - parseInt(sq[1], 10)]['abcdefgh'.indexOf(sq[0])];
  const grid = [];
  for (let g = 0; g < 64; g++) grid.push(pieceAt(gridToSquare(g >> 3, g & 7, rot)));
  const rand = rng(seed);
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [u, v] = applyH(toBoard, x + 0.5, y + 0.5);
      let rgb = [70, 72, 80];
      if (u >= 0 && u < 8 && v >= 0 && v < 8) {
        const col = Math.floor(u), row = Math.floor(v);
        const sq = gridToSquare(row, col, rot);
        rgb = isDarkSquare(sq) ? [150, 104, 72] : [226, 198, 160];
        // pieces: base disc in this square, top blob reaching into the square below in the image
        for (const [dr, oy, rad] of [[0, 0, 0.32], [1, -0.55, 0.24]]) {
          const pr = row + dr;
          if (pr > 7) continue;
          const p = grid[pr * 8 + col];
          if (!p) continue;
          const cx = col + 0.5, cy = pr + 0.5 + oy;
          if ((u - cx) ** 2 + (v - cy) ** 2 < rad * rad) rgb = p.color === 'w' ? [240, 236, 222] : [42, 36, 34];
        }
      }
      const o = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) out[o + c] = rgb[c] * brightness + (rand() - 0.5) * 2 * noise;
      out[o + 3] = 255;
    }
  }
  return out;
}

const sampler = buildSampler(CORNERS, W, H);

test('homography maps the four corners exactly', () => {
  const Hm = boardToImage(CORNERS);
  const board = [[0, 0], [8, 0], [8, 8], [0, 8]];
  for (let i = 0; i < 4; i++) {
    const [x, y] = applyH(Hm, ...board[i]);
    assert.ok(Math.abs(x - CORNERS[i][0]) < 1e-6 && Math.abs(y - CORNERS[i][1]) < 1e-6);
  }
});

test('corners are ordered clockwise from the top-left whatever the tap order', () => {
  const shuffled = [CORNERS[2], CORNERS[0], CORNERS[3], CORNERS[1]];
  assert.deepEqual(orderCorners(shuffled), CORNERS);
  assert.ok(isGoodQuad(CORNERS));
  assert.ok(!isGoodQuad([[0, 0], [100, 0], [0, 100], [100, 100]])); // self-intersecting
});

test('grid/square mapping round-trips for every rotation', () => {
  for (let rot = 0; rot < 4; rot++) {
    const seen = new Set();
    for (let g = 0; g < 64; g++) {
      const sq = gridToSquare(g >> 3, g & 7, rot);
      seen.add(sq);
      assert.equal(squareToGrid(sq, rot), g);
    }
    assert.equal(seen.size, 64);
  }
  assert.equal(gridToSquare(7, 0, 0), 'a1');
  assert.ok(isDarkSquare('a1') && !isDarkSquare('h1') && isDarkSquare('h8'));
});

test('board orientation is detected from the starting position', () => {
  for (let rot = 0; rot < 4; rot++) {
    const f = extractFeatures(render(new Chess(), rot, { seed: rot + 3 }), sampler);
    const o = detectOrientation(f);
    assert.equal(o.rot, rot, `rotation ${rot}`);
    assert.ok(o.parityOk);
  }
});

// Play through a game with every special move and check each move is read
// correctly from the before/after frames.
test('moves are detected from camera frames, including special moves', () => {
  // two en passant captures, castling for both sides, a capturing promotion, checks
  const line = ('e4 Nf6 e5 d5 exd6 cxd6 Nf3 Nc6 Bc4 g6 O-O Bg7 d4 O-O d5 Na5 Bb3 Nxb3 axb3 b5 Nc3 b4 Ne2 a5 c4 bxc3 ' +
    'bxc3 a4 Rb1 a3 Bd2 a2 Ra1 Rb8 Qc1 Rxb3 Rb1 axb1=Q Qxb1 Rxb1 Rxb1 Bf5 Rb8 Qxb8 Nf4 Qb1+ Bc1 Qxc1+ Ne1 Ne4 g4 Bxg4 f3').split(' ');
  for (const rot of [0, 1, 2, 3]) {
    const c = new Chess();
    const f0 = extractFeatures(render(c, rot, { seed: 11 }), sampler);
    const model = learnModel(f0, rot);
    let ref = f0;
    line.forEach((san, i) => {
      const legal = c.moves({ verbose: true });
      const played = c.move(san);
      assert.ok(played, san);
      const now = extractFeatures(render(c, rot, { seed: 100 + i, brightness: 0.92 + (i % 5) * 0.03 }), sampler);
      const diffs = squareDiffs(ref, now, rot);
      const res = inferMove(legal, diffs, { base: 14, occupancy: classify(now, model) });
      assert.equal(res.status, "high", `${san} (rot ${rot}): ${res.status} ${JSON.stringify(res.candidates.slice(0, 3).map((x) => [x.move.san, +x.score.toFixed(2), +x.minRatio.toFixed(2)]))} ${JSON.stringify(Object.entries(diffs).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([s, v]) => s + ":" + v.toFixed(0)))} t=${res.threshold.toFixed(1)}`);
      assert.equal(res.best.move.from + res.best.move.to, played.from + played.to, san);
      if (played.promotion) assert.ok(res.best.promotions.includes('q'));
      ref = now;
    });
  }
});

test('castling is read as castling, not as a king step', () => {
  const c = new Chess('r3k2r/pppqbppp/2npbn2/4p3/4P3/2NPBN2/PPPQBPPP/R3K2R w KQkq - 0 1');
  for (const san of ['O-O-O', 'O-O']) {
    const pos = new Chess(c.fen());
    const legal = pos.moves({ verbose: true });
    const before = extractFeatures(render(pos, 0, { seed: 5 }), sampler);
    const played = pos.move(san);
    const after = extractFeatures(render(pos, 0, { seed: 6 }), sampler);
    const diffs = squareDiffs(before, after, 0);
    const res = inferMove(legal, diffs, { base: 14 });
    assert.equal(res.status, 'high');
    assert.equal(res.best.move.san, played.san);
  }
});

test('an unchanged board reports no move', () => {
  const c = new Chess();
  const a = extractFeatures(render(c, 0, { seed: 1 }), sampler);
  const b = extractFeatures(render(c, 0, { seed: 2, brightness: 1.08 }), sampler);
  const diffs = squareDiffs(a, b, 0);
  const res = inferMove(c.moves({ verbose: true }), diffs, { base: 14 });
  assert.equal(res.status, 'none');
});

test('a shifted camera is reported as disturbed', () => {
  const c = new Chess();
  const a = extractFeatures(render(c, 0, { seed: 1 }), sampler);
  const moved = CORNERS.map(([x, y]) => [x + 22, y + 15]);
  const b = extractFeatures(render(c, 0, { seed: 2, corners: moved }), sampler);
  const diffs = squareDiffs(a, b, 0);
  const res = inferMove(c.moves({ verbose: true }), diffs, { base: 14 });
  assert.equal(res.status, 'disturbed');
});

test('move squares cover castling rooks and en passant captures', () => {
  const c = new Chess('4k3/8/8/3pP3/8/8/8/R3K2R w KQ d6 0 1');
  const ms = c.moves({ verbose: true });
  const ep = ms.find((m) => m.san === 'exd6');
  assert.deepEqual(moveSquares(ep).changed.sort(), ['d5', 'd6', 'e5']);
  assert.deepEqual(moveSquares(ms.find((m) => m.san === 'O-O')).changed.sort(), ['e1', 'f1', 'g1', 'h1']);
  assert.deepEqual(moveSquares(ms.find((m) => m.san === 'O-O-O')).changed.sort(), ['a1', 'c1', 'd1', 'e1']);
});

test('moves are spoken naturally', () => {
  assert.equal(sanToSpeech('Nf3'), 'Knight to f3');
  assert.equal(sanToSpeech('exd5'), 'e pawn takes d5');
  assert.equal(sanToSpeech('Qxf7#'), 'Queen takes f7, checkmate');
  assert.equal(sanToSpeech('O-O+'), 'Castles kingside, check');
  assert.equal(sanToSpeech('e8=Q'), 'Pawn to e8, promotes to queen');
  assert.equal(sanToSpeech('Rad1'), 'Rook a to d1');
});
