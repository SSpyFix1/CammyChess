// Rated puzzles, daily puzzle and Puzzle Rush.
import { Chess } from '../chess.js';
import { PUZZLES } from '../puzzles.js';
import { esc, fmtClock } from '../game-view.js';
import { getProfile, updateRating, save } from '../storage.js';
import { play as sfx } from '../sound.js';
import { modal, toast } from '../ui.js';

const THEME_NAMES = {
  mateIn1: 'Mate in 1', mateIn2: 'Mate in 2', mateIn3: 'Mate in 3', backRank: 'Back-rank mate', smotheredMate: 'Smothered mate',
  arabianMate: 'Arabian mate', epauletteMate: 'Epaulette mate', opening: 'Opening', endgame: 'Endgame', fork: 'Fork', skewer: 'Skewer',
  pin: 'Pin', advantage: 'Win material', kingsideAttack: 'Kingside attack', exchange: 'Exchange', discoveredAttack: 'Discovered attack',
  sacrifice: 'Sacrifice', promotion: 'Promotion', pawnFork: 'Pawn fork', rookLadder: 'Rook ladder', deflection: 'Deflection',
};
export const themeName = (t) => THEME_NAMES[t] || t;

export function dailyPuzzle() {
  const day = Math.floor(Date.now() / 86400000);
  return PUZZLES[(day * 7919) % PUZZLES.length];
}

function pickPuzzle(rating, exclude = new Set(), theme = null) {
  const prof = getProfile();
  let pool = PUZZLES.filter((p) => !exclude.has(p.id) && (!theme || p.themes.includes(theme)));
  const unsolved = pool.filter((p) => !prof.puzzlesSolved[p.id]);
  if (unsolved.length) pool = unsolved;
  if (!pool.length) pool = PUZZLES.slice();
  pool.sort((a, b) => Math.abs(a.rating - rating) - Math.abs(b.rating - rating));
  const top = pool.slice(0, Math.min(5, pool.length));
  return top[Math.floor(Math.random() * top.length)];
}

const uciToMove = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });

export class PuzzleController {
  // kind: 'rated' | 'daily' | 'rush' | 'single'
  constructor(app, { kind = 'rated', puzzle = null, theme = null } = {}) {
    this.app = app;
    this.view = app.view;
    this.kind = kind;
    this.theme = theme;
    this.firstPuzzle = puzzle;
    this.seen = new Set();
    this.streak = 0;
    if (kind === 'rush') {
      this.rush = { score: 0, strikes: 0, timeLeft: 180000, results: [], level: 400 };
    }
  }

  start() {
    this.app.go('game');
    this.view.setController(this);
    this.view.setClock(null);
    this.view.hideEval();
    this.view.gameOver = false;
    if (this.kind === 'rush') this.startRushTimer();
    this.next(this.firstPuzzle);
  }

  destroy() {
    this.destroyed = true;
    clearInterval(this.rushTimer);
    clearTimeout(this.replyTimer);
    this.view.board.setMarks({});
  }

  next(p = null) {
    clearTimeout(this.replyTimer);
    const prof = getProfile();
    if (!p) {
      if (this.kind === 'rush') {
        p = pickPuzzle(this.rush.level, this.seen);
        this.rush.level += 60;
      } else p = pickPuzzle(prof.ratings.puzzle, this.seen, this.theme);
    }
    this.puzzle = p;
    this.seen.add(p.id);
    this.step = 0;
    this.failed = false;
    this.penalized = false;
    this.solved = false;
    this.hintLevel = 0;
    const c = new Chess(p.fen);
    this.player = c.turn;
    this.view.reset(c);
    this.view.annotations = null;
    this.view.board.setAutoShapes([]);
    this.view.board.setMarks({});
    this.view.setOrientation(this.player);
    const me = { name: prof.name, avatar: prof.avatar, rating: this.kind === 'rush' ? null : prof.ratings.puzzle };
    const opp = { name: 'Puzzle', avatar: '🧩', rating: this.kind === 'rush' ? null : p.rating };
    this.view.setPlayers(this.player === 'w' ? me : opp, this.player === 'w' ? opp : me);
    this.renderPanel();
  }

  movable() {
    if (this.solved || this.destroyed || this.view.gameOver) return null;
    if (!this.view.isLive()) return null;
    if (this.kind === 'rush' && this.failed) return null;
    return this.view.chess.turn === this.player ? this.player : null;
  }

  onUserMove(from, to, promotion) {
    const expected = this.puzzle.moves[this.step];
    const c = this.view.chess;
    const trial = new Chess(c.fen());
    const m = trial.move({ from, to, promotion });
    if (!m) return false;
    const isLast = this.step === this.puzzle.moves.length - 1;
    const correct = m.lan === expected || (isLast && trial.isCheckmate()) || (this.puzzle.mate && trial.isCheckmate());
    if (!correct) {
      // show the wrong move briefly then take it back
      this.view.play({ from, to, promotion });
      sfx('wrong');
      this.view.board.setMarks({ [to]: 'r' });
      this.onWrong();
      setTimeout(() => {
        if (this.destroyed) return;
        if (this.view.moves.length && this.view.moves[this.view.moves.length - 1].to === to) this.view.undo(1);
        this.view.board.setMarks({});
      }, 600);
      return true;
    }
    this.view.play({ from, to, promotion });
    this.view.board.setAutoShapes([]);
    this.step++;
    if (this.step >= this.puzzle.moves.length || trial.isCheckmate()) { this.onSolved(); return true; }
    this.setStatus('correct', 'Best move! Keep going…');
    sfx('correct');
    this.replyTimer = setTimeout(() => {
      if (this.destroyed) return;
      this.view.play(uciToMove(this.puzzle.moves[this.step]));
      this.step++;
      this.setStatus('turn');
    }, 450);
    return true;
  }

  onWrong() {
    const firstFail = !this.failed;
    this.failed = true;
    if (this.kind === 'rush') {
      this.rush.strikes++;
      this.rush.results.push({ id: this.puzzle.id, ok: false });
      this.renderRushBar();
      if (this.rush.strikes >= 3) { this.endRush(); return; }
      this.setStatus('wrong', 'Wrong — next puzzle!');
      this.replyTimer = setTimeout(() => !this.destroyed && this.next(), 1100);
      return;
    }
    if (firstFail) this.penalize();
    this.setStatus('wrong', 'That\'s not it. Try again!');
  }

  // First mistake (or hint/solution) on a rated puzzle costs rating points.
  penalize() {
    this.failed = true;
    if (this.penalized || this.kind === 'single' || this.kind === 'rush') return;
    this.penalized = true;
    this.lastDelta = updateRating('puzzle', this.puzzle.rating, 0, 24);
    this.streak = 0;
    getProfile().puzzleStreak = 0;
    save();
    const prof = getProfile();
    const me = this.player === 'w' ? 'w' : 'b';
    this.view.players[me] = { ...this.view.players[me], rating: prof.ratings.puzzle };
    this.view.renderPlayers();
  }

  onSolved() {
    this.solved = true;
    sfx('correct');
    const prof = getProfile();
    if (this.kind === 'rush') {
      this.rush.score++;
      this.rush.results.push({ id: this.puzzle.id, ok: true });
      this.renderRushBar();
      this.setStatus('solved', 'Solved!');
      this.replyTimer = setTimeout(() => !this.destroyed && this.next(), 500);
      return;
    }
    if (!this.failed && this.kind !== 'single') {
      this.lastDelta = updateRating('puzzle', this.puzzle.rating, 1, 24);
      this.streak++;
      prof.puzzleStreak = (prof.puzzleStreak || 0) + 1;
    }
    prof.puzzlesSolved[this.puzzle.id] = { at: Date.now(), clean: !this.failed };
    save();
    this.setStatus('solved', this.failed ? 'Solved (with mistakes)' : 'Puzzle solved! 🎉');
  }

  hint() {
    if (this.solved) return;
    const mv = uciToMove(this.puzzle.moves[this.step]);
    this.hintLevel++;
    this.penalize();
    if (this.hintLevel === 1) this.view.board.setMarks({ [mv.from]: 'b' });
    else this.view.board.setAutoShapes([{ from: mv.from, to: mv.to, color: 'b' }]);
  }

  showSolution() {
    if (this.solved) return;
    this.penalize();
    this.solved = true;
    clearTimeout(this.replyTimer);
    const playNext = () => {
      if (this.destroyed || this.step >= this.puzzle.moves.length) { this.setStatus('solved', 'Solution shown'); return; }
      this.view.play(uciToMove(this.puzzle.moves[this.step]));
      this.step++;
      this.replyTimer = setTimeout(playNext, 650);
    };
    playNext();
  }

  // ---------- Rush ----------
  startRushTimer() {
    let last = performance.now();
    this.rushTimer = setInterval(() => {
      const now = performance.now();
      this.rush.timeLeft -= now - last;
      last = now;
      if (this.rush.timeLeft <= 0) { this.rush.timeLeft = 0; this.endRush(); }
      this.renderRushBar();
    }, 100);
  }

  endRush() {
    if (this.rushEnded) return;
    this.rushEnded = true;
    clearInterval(this.rushTimer);
    clearTimeout(this.replyTimer);
    this.view.gameOver = true;
    const prof = getProfile();
    const best = prof.rushBest || 0;
    const record = this.rush.score > best;
    if (record) { prof.rushBest = this.rush.score; save(); }
    sfx('end');
    modal(`
      <div class="result-modal">
        <h2>Puzzle Rush over</h2>
        <div class="big-score">${this.rush.score}</div>
        <p class="muted">${record ? '🏆 New personal best!' : `Personal best: ${best}`}</p>
        <div class="rush-dots">${this.rush.results.map((r) => `<span class="${r.ok ? 'ok' : 'bad'}">${r.ok ? '✓' : '✗'}</span>`).join('')}</div>
        <div class="row gap center"><button class="btn primary" data-a="again">Play again</button><button class="btn" data-a="home">Home</button></div>
      </div>`, {
      onOpen: (card, close) => card.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (!a) return;
        close();
        if (a === 'again') new PuzzleController(this.app, { kind: 'rush' }).start();
        else this.app.go('home');
      }),
    });
    this.renderPanel();
  }

  renderRushBar() {
    const el = this.view.panel.querySelector('.rush-bar');
    if (!el) return;
    el.innerHTML = `
      <div class="rush-time ${this.rush.timeLeft < 30000 ? 'low' : ''}">${fmtClock(this.rush.timeLeft)}</div>
      <div class="rush-score">${this.rush.score}</div>
      <div class="rush-strikes">${[0, 1, 2].map((i) => `<span class="${i < this.rush.strikes ? 'hit' : ''}">✗</span>`).join('')}</div>`;
  }

  // ---------- panel ----------
  setStatus(kind, text) {
    const el = this.view.panel.querySelector('.puzzle-status');
    if (!el) return;
    const side = this.player === 'w' ? 'White' : 'Black';
    if (kind === 'turn') text = text || `Your turn — find the best move for ${side}.`;
    el.className = 'puzzle-status ' + kind;
    el.innerHTML = `<div class="ps-icon">${{ turn: this.player === 'w' ? '♔' : '♚', correct: '✓', wrong: '✗', solved: '★' }[kind]}</div><div>${esc(text)}${kind === 'solved' && this.lastDelta !== undefined && this.kind !== 'rush' && this.kind !== 'single' ? `<div class="small muted">Puzzle rating ${getProfile().ratings.puzzle} (${this.lastDelta >= 0 ? '+' : ''}${this.lastDelta})</div>` : ''}${kind === 'wrong' && this.lastDelta !== undefined && this.kind === 'rated' ? `<div class="small muted">Rating ${getProfile().ratings.puzzle} (${this.lastDelta})</div>` : ''}</div>`;
    this.renderButtons();
  }

  renderPanel() {
    const p = this.puzzle;
    const prof = getProfile();
    const heading = { rated: '🧩 Puzzles', daily: '📅 Daily Puzzle', rush: '⚡ Puzzle Rush', single: '🧩 Puzzle' }[this.kind];
    this.view.panel.innerHTML = `
      <div class="panel-head">
        <div class="panel-title">${heading}</div>
        ${this.kind === 'rush' ? '<div class="rush-bar"></div>' : `<div class="panel-sub">Rating ${p.rating} · ${p.themes.map(themeName).map(esc).join(', ')}</div>`}
      </div>
      <div class="puzzle-status"></div>
      ${this.kind === 'rated' ? `<div class="stat-row"><div><b>${prof.ratings.puzzle}</b><small>Your rating</small></div><div><b>${prof.puzzleStreak || 0}</b><small>Streak</small></div><div><b>${Object.keys(prof.puzzlesSolved).length}/${PUZZLES.length}</b><small>Solved</small></div></div>` : ''}
      <div class="movelist"></div>
      <div class="panel-actions"></div>`;
    this.view.setMoveListEl(this.view.panel.querySelector('.movelist'));
    if (this.kind === 'rush') this.renderRushBar();
    this.lastDelta = undefined;
    this.setStatus('turn');
    const el = this.view.panel.querySelector('.panel-actions');
    el.addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'hint') this.hint();
      else if (a === 'solution') this.showSolution();
      else if (a === 'next') this.next();
      else if (a === 'retry') this.next(this.puzzle);
      else if (a === 'analyze') this.app.openAnalysis({ fen: this.puzzle.fen });
      else if (a === 'rush') new PuzzleController(this.app, { kind: 'rush' }).start();
      else if (a === 'end') this.endRush();
    });
  }

  renderButtons() {
    const el = this.view.panel.querySelector('.panel-actions');
    if (!el) return;
    if (this.kind === 'rush') {
      el.innerHTML = this.rushEnded ? '<button class="btn primary" data-a="rush">⚡ Play again</button>' : '<button class="btn ghost" data-a="end">End run</button>';
      return;
    }
    el.innerHTML = this.solved
      ? `<button class="btn primary" data-a="next">Next puzzle →</button><div class="row gap"><button class="btn ghost" data-a="retry">↻ Retry</button><button class="btn ghost" data-a="analyze">🔍 Analyze</button></div>`
      : `<div class="row gap"><button class="btn ghost" data-a="hint">💡 Hint</button><button class="btn ghost" data-a="solution">👁 Solution</button></div><button class="btn" data-a="next">Skip →</button>`;
  }
}

// Theme picker dialog
export function openPuzzleThemes(app) {
  const counts = {};
  for (const p of PUZZLES) for (const t of p.themes) counts[t] = (counts[t] || 0) + 1;
  modal(`<h2>Puzzle themes</h2><div class="theme-grid">${Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([t, n]) => `<button class="theme-btn" data-t="${esc(t)}">${esc(themeName(t))}<small>${n}</small></button>`).join('')}</div>`, {
    onOpen: (card, close) => card.addEventListener('click', (e) => {
      const t = e.target.closest('[data-t]')?.dataset.t;
      if (!t) return;
      close();
      toast(`Theme: ${themeName(t)}`);
      new PuzzleController(app, { kind: 'rated', theme: t }).start();
    }),
  });
}
