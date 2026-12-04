// Game Review: engine analysis of every move with classifications,
// accuracy scores, an evaluation graph and key-moment navigation.
import { Chess, START_FEN } from '../chess.js';
import { esc, fmtEval, winChance } from '../game-view.js';
import { OPENINGS } from '../openings.js';
import { toast } from '../ui.js';

export const CLASSES = {
  brilliant: { icon: '!!', label: 'Brilliant' },
  great: { icon: '!', label: 'Great move' },
  best: { icon: '★', label: 'Best move' },
  excellent: { icon: '✦', label: 'Excellent' },
  good: { icon: '✓', label: 'Good' },
  book: { icon: '📖', label: 'Book move' },
  forced: { icon: '□', label: 'Forced' },
  inaccuracy: { icon: '?!', label: 'Inaccuracy' },
  mistake: { icon: '?', label: 'Mistake' },
  miss: { icon: '✗', label: 'Miss' },
  blunder: { icon: '??', label: 'Blunder' },
};
const ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
const BOOK_LINES = new Set();
for (const [, , line] of OPENINGS) {
  const parts = line.split(' ');
  for (let i = 1; i <= parts.length; i++) BOOK_LINES.add(parts.slice(0, i).join(' '));
}

const cache = new Map();

function material(fen) {
  const v = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  let w = 0, b = 0;
  for (const ch of fen.split(' ')[0]) {
    const t = ch.toLowerCase();
    if (!(t in v)) continue;
    if (ch === t) b += v[t]; else w += v[t];
  }
  return { w, b };
}

const wp = (score) => 100 * winChance(score.mate !== undefined && score.mate !== null ? (score.cp > 0 || score.mate > 0 ? 10000 : -10000) : score.cp);

export function classify(moves, fens, results) {
  const out = [];
  const startIsStd = fens[0] === START_FEN;
  let bookOver = !startIsStd;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const before = results[i], after = results[i + 1];
    const white = m.color === 'w';
    const wpBefore = white ? wp(before.score) : 100 - wp(before.score);
    const wpAfter = white ? wp(after.score) : 100 - wp(after.score);
    const loss = Math.max(0, wpBefore - wpAfter);
    const accuracy = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
    let cls;
    const sanLine = moves.slice(0, i + 1).map((x) => x.san).join(' ');
    const isBest = before.best && before.best.from === m.from && before.best.to === m.to && (before.best.promotion || undefined) === (m.promotion || undefined);
    const legalCount = new Chess(fens[i]).moves().length;
    if (!bookOver && BOOK_LINES.has(sanLine)) cls = 'book';
    else {
      bookOver = true;
      if (legalCount === 1) cls = 'forced';
      else if (isBest || loss < 1) {
        cls = 'best';
        // Brilliant: the best move gives up material and the position stays fine.
        if (after.pv && after.pv[0] && wpAfter > 45) {
          const c = new Chess(fens[i + 1]);
          const reply = c.move(after.pv[0]);
          if (reply) {
            const mb = material(fens[i]), ma = material(c.fen());
            const meBefore = white ? mb.w - mb.b : mb.b - mb.w;
            const meAfter = white ? ma.w - ma.b : ma.b - ma.w;
            if (meBefore - meAfter >= 2 && !m.promotion) cls = 'brilliant';
          }
        }
        if (cls === 'best' && i > 0 && out[i - 1] && ['mistake', 'blunder'].includes(out[i - 1].cls) && loss < 1) cls = 'great';
      } else if (loss < 3) cls = 'excellent';
      else if (loss < 7) cls = 'good';
      else if (loss < 13) cls = 'inaccuracy';
      else if (loss < 22) cls = i > 0 && out[i - 1] && ['mistake', 'blunder'].includes(out[i - 1].cls) ? 'miss' : 'mistake';
      else cls = 'blunder';
    }
    out.push({ cls, loss, accuracy, icon: CLASSES[cls].icon, label: CLASSES[cls].label, best: before.bestSan, bestUci: before.best, isBest, scoreAfter: after.score });
  }
  return out;
}

export function summarize(ann, moves) {
  const s = { w: { acc: [], counts: {} }, b: { acc: [], counts: {} } };
  ann.forEach((a, i) => {
    const c = moves[i].color;
    if (a.cls !== 'book' && a.cls !== 'forced') s[c].acc.push(a.accuracy);
    s[c].counts[a.cls] = (s[c].counts[a.cls] || 0) + 1;
  });
  for (const c of ['w', 'b']) {
    const arr = s[c].acc;
    // blend of arithmetic and harmonic mean punishes big mistakes more
    const mean = arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : 100;
    const harm = arr.length ? arr.length / arr.reduce((x, y) => x + 1 / Math.max(y, 1), 0) : 100;
    s[c].accuracy = Math.round(((mean + harm) / 2) * 10) / 10;
  }
  return s;
}

export class ReviewController {
  constructor(app, record) {
    this.app = app;
    this.view = app.view;
    this.record = record;
  }

  start() {
    this.app.go('game');
    const view = this.view;
    view.setController(this);
    view.setClock(null);
    view.gameOver = true;
    const c = new Chess();
    try { c.loadPgn(this.record.pgn); } catch (e) { toast('Could not load game: ' + e.message); return; }
    view.reset(c);
    view.annotations = null;
    const h = c.header || {};
    this.names = { w: this.record.white || h.White || 'White', b: this.record.black || h.Black || 'Black' };
    view.setPlayers(
      { name: this.names.w, rating: h.WhiteElo && h.WhiteElo !== '?' ? h.WhiteElo : null, avatar: '♔' },
      { name: this.names.b, rating: h.BlackElo && h.BlackElo !== '?' ? h.BlackElo : null, avatar: '♚' });
    view.setOrientation(this.record.humanColor || 'w');
    view.navigate('first');
    this.renderLoading();
    this.run();
  }

  destroy() {
    this.destroyed = true;
    this.app.reviewEngine.stop();
    this.view.board.setAutoShapes([]);
    this.view.annotations = null;
  }

  async run() {
    const view = this.view;
    const key = this.record.pgn;
    let results = cache.get(key);
    if (!results) {
      try {
        const res = await this.app.reviewEngine.review(view.fens, {
          depth: 6, timeMs: 350,
          onProgress: (p) => {
            if (this.destroyed) return;
            const bar = view.panel.querySelector('.progress-fill');
            if (bar) bar.style.width = `${Math.round(((p.index + 1) / p.total) * 100)}%`;
            const t = view.panel.querySelector('.progress-text');
            if (t) t.textContent = `Analyzing move ${Math.ceil((p.index + 1) / 2)} of ${Math.ceil(p.total / 2)}…`;
          },
        });
        results = res.results;
      } catch { return; }
      cache.set(key, results);
    }
    if (this.destroyed) return;
    this.results = results;
    this.ann = classify(view.moves, view.fens, results);
    this.summary = summarize(this.ann, view.moves);
    view.annotations = this.ann;
    this.renderPanel();
    view.render();
  }

  movable() { return null; }

  onRender() {
    if (!this.ann) return;
    const view = this.view;
    const i = view.cursor - 1;
    const res = this.results[view.cursor];
    view.showEval(res.score);
    const shapes = [];
    const box = view.panel.querySelector('.review-comment');
    if (i >= 0) {
      const a = this.ann[i];
      const m = view.moves[i];
      if (!a.isBest && a.bestUci && a.cls !== 'book' && a.cls !== 'forced') shapes.push({ from: a.bestUci.from, to: a.bestUci.to, color: 'g' });
      view.board.setMarks({ [m.to]: 'cls-' + a.cls });
      if (box) {
        let text = `<b>${esc(m.san)}</b> is ${/^[aeiou]/i.test(a.label) ? 'an' : 'a'} ${a.label.toLowerCase()}.`;
        if (a.cls === 'book') text = `<b>${esc(m.san)}</b> is a book move.`;
        if (a.cls === 'forced') text = `<b>${esc(m.san)}</b> was the only legal move.`;
        if (a.cls === 'brilliant') text = `<b>${esc(m.san)}</b> is brilliant! A great sacrifice.`;
        if (a.cls === 'great') text = `<b>${esc(m.san)}</b> is a great move — it punishes the opponent's mistake.`;
        if (!a.isBest && a.best && !['book', 'forced'].includes(a.cls)) text += ` The best move was <b>${esc(a.best)}</b>.`;
        box.className = `review-comment cls-bg-${a.cls}`;
        box.innerHTML = `<span class="cls cls-${a.cls}">${a.icon}</span><div>${text}<div class="small muted">Evaluation ${fmtEval(res.score)}</div></div>`;
      }
    } else {
      view.board.setMarks({});
      if (box) { box.className = 'review-comment'; box.innerHTML = '<span class="cls cls-book">♟</span><div>Starting position. Use the arrows or the keyboard to step through the game.</div>'; }
    }
    view.board.setAutoShapes(shapes);
    this.renderGraphCursor();
  }

  renderLoading() {
    this.view.panel.innerHTML = `
      <div class="panel-head"><div class="panel-title">⭐ Game Review</div><div class="panel-sub">${esc(this.names.w)} vs ${esc(this.names.b)}</div></div>
      <div class="review-loading">
        <div class="coach">🦉</div>
        <p>Your coach is reviewing the game…</p>
        <div class="progress"><div class="progress-fill"></div></div>
        <div class="progress-text muted small">Starting engine…</div>
      </div>
      <div class="movelist"></div>`;
    this.view.setMoveListEl(this.view.panel.querySelector('.movelist'));
  }

  renderPanel() {
    const s = this.summary;
    const coachLine = this.coachSummary();
    const row = (cls) => `<tr><td class="num">${s.w.counts[cls] || 0}</td><td><span class="cls cls-${cls}">${CLASSES[cls].icon}</span> ${CLASSES[cls].label}</td><td class="num">${s.b.counts[cls] || 0}</td></tr>`;
    this.view.panel.innerHTML = `
      <div class="panel-head"><div class="panel-title">⭐ Game Review</div><div class="panel-sub">${esc(this.names.w)} vs ${esc(this.names.b)}${this.record.result ? ' · ' + esc(this.record.result.replace('1/2-1/2', '½-½')) : ''}</div></div>
      <div class="coach-box"><div class="coach">🦉</div><div class="bubble">${esc(coachLine)}</div></div>
      <div class="acc-row">
        <div class="acc w"><small>${esc(this.names.w)}</small><b>${s.w.accuracy}</b><small>Accuracy</small></div>
        <div class="acc b"><small>${esc(this.names.b)}</small><b>${s.b.accuracy}</b><small>Accuracy</small></div>
      </div>
      <svg class="eval-graph" viewBox="0 0 300 70" preserveAspectRatio="none"></svg>
      <details class="cls-table-wrap"><summary>Move breakdown</summary><table class="cls-table">${ORDER.map(row).join('')}</table></details>
      <div class="review-comment"></div>
      <div class="movelist"></div>
      <div class="panel-actions">
        <div class="row gap"><button class="btn ghost" data-a="prevkey">◀ Key moment</button><button class="btn ghost" data-a="nextkey">Key moment ▶</button></div>
        <div class="row gap"><button class="btn" data-a="analyze">🔍 Analyze</button><button class="btn" data-a="new">＋ New game</button></div>
      </div>`;
    this.view.setMoveListEl(this.view.panel.querySelector('.movelist'));
    this.drawGraph();
    this.view.panel.querySelector('.panel-actions').addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'nextkey' || a === 'prevkey') this.jumpKey(a === 'nextkey' ? 1 : -1);
      else if (a === 'analyze') this.app.openAnalysis({ pgn: this.record.pgn, ply: this.view.cursor });
      else if (a === 'new') this.app.openPlaySetup();
    });
  }

  coachSummary() {
    const s = this.summary;
    const me = this.record.humanColor;
    const col = me || (s.w.accuracy >= s.b.accuracy ? 'w' : 'b');
    const acc = s[col].accuracy;
    const blunders = s[col].counts.blunder || 0;
    const brill = s[col].counts.brilliant || 0;
    const who = me ? 'You' : this.names[col];
    if (brill) return `${who} found a brilliant move! Accuracy ${acc}. Let's look at the key moments.`;
    if (acc >= 90) return `Outstanding play — ${who.toLowerCase() === 'you' ? 'you' : who} hit ${acc}% accuracy.`;
    if (acc >= 75) return `A solid game. ${blunders ? `Watch out for the ${blunders} blunder${blunders > 1 ? 's' : ''}.` : 'Only a few small slips.'}`;
    if (blunders) return `There were ${blunders} blunder${blunders > 1 ? 's' : ''} — step through the key moments to see the better moves.`;
    return 'Let\'s go through the game and find where things could improve.';
  }

  keyMoments() {
    return this.ann.map((a, i) => (['blunder', 'mistake', 'miss', 'brilliant', 'great'].includes(a.cls) ? i + 1 : null)).filter((x) => x !== null);
  }

  jumpKey(dir) {
    const keys = this.keyMoments();
    if (!keys.length) { toast('No key moments — a clean game!'); return; }
    const cur = this.view.cursor;
    const target = dir > 0 ? keys.find((k) => k > cur) : [...keys].reverse().find((k) => k < cur);
    if (target !== undefined) this.view.navigate(target);
    else toast(dir > 0 ? 'No more key moments' : 'This is the first key moment');
  }

  drawGraph() {
    const svg = this.view.panel.querySelector('.eval-graph');
    if (!svg) return;
    const n = this.results.length;
    const pts = this.results.map((r, i) => [n > 1 ? (i / (n - 1)) * 300 : 0, 70 - (wp(r.score) / 100) * 70]);
    const area = `M0,70 ${pts.map((p) => `L${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')} L300,70 Z`;
    const dots = this.ann.map((a, i) => (['blunder', 'mistake', 'brilliant', 'great', 'miss'].includes(a.cls) ? `<circle class="gdot cls-fill-${a.cls}" cx="${pts[i + 1][0]}" cy="${pts[i + 1][1]}" r="2.6"/>` : '')).join('');
    svg.innerHTML = `<rect width="300" height="70" class="g-bg"/><path d="${area}" class="g-area"/><line x1="0" y1="35" x2="300" y2="35" class="g-mid"/>${dots}<line class="g-cursor" x1="0" x2="0" y1="0" y2="70"/>`;
    svg.onclick = (e) => {
      const r = svg.getBoundingClientRect();
      const ply = Math.round(((e.clientX - r.left) / r.width) * (n - 1));
      this.view.navigate(ply);
    };
    this.renderGraphCursor();
  }

  renderGraphCursor() {
    const line = this.view.panel.querySelector('.g-cursor');
    if (!line || !this.results) return;
    const n = this.results.length;
    const x = n > 1 ? (this.view.cursor / (n - 1)) * 300 : 0;
    line.setAttribute('x1', x); line.setAttribute('x2', x);
  }
}
