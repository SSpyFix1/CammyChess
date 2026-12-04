import { test } from 'node:test';
import assert from 'node:assert/strict';
import { turnCandidates } from '../js/vision/geometry.js';

const near = (a, b) => a.forEach(([x, y], i) => {
  assert.ok(Math.abs(x - b[i][0]) < 1e-9 && Math.abs(y - b[i][1]) < 1e-9, `${a[i]} vs ${b[i]}`);
});
const norm = (pts, w, h) => pts.map(([x, y]) => [x / w, y / h]);

test('a phone turned with auto-rotate keeps the scene upright around the same centre', () => {
  // board drawn at 340..940 x 60..660 in a 1280x720 picture; the 720x1280 picture shows it at 60..660 x 340..940
  const before = norm([[340, 60], [940, 60], [940, 660], [340, 660]], 1280, 720);
  const after = norm([[60, 340], [660, 340], [660, 940], [60, 940]], 720, 1280);
  near(turnCandidates(before, [1280, 720], [720, 1280]).find((c) => c.kind === 'upright').corners, after);
  // and back again
  near(turnCandidates(after, [720, 1280], [1280, 720]).find((c) => c.kind === 'upright').corners, before);
});

test('a picture rotated a quarter turn moves each corner with it, in the same order', () => {
  const before = [[0.25, 0.1], [0.75, 0.1], [0.75, 0.9], [0.25, 0.9]];
  const { corners: cw } = turnCandidates(before, [1280, 720], [720, 1280]).find((c) => c.kind === 'cw');
  near(cw, [[0.9, 0.25], [0.9, 0.75], [0.1, 0.75], [0.1, 0.25]]); // the top-left corner is now top-right
  const { corners: back } = turnCandidates(cw, [720, 1280], [1280, 720]).find((c) => c.kind === 'ccw');
  near(back, before);
});
