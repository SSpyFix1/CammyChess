// Play vs computer bots and pass-and-play against a friend.
import { Chess, START_FEN } from '../chess.js';
import { BOTS } from '../engine.js';
import { Clock, esc } from '../game-view.js';
import { findOpening } from '../openings.js';
import { getProfile, addGame, updateRating, settings } from '../storage.js';
import { play as sfx } from '../sound.js';
import { modal, closeModal, toast, confirmDialog, download } from '../ui.js';

export const TIME_CONTROLS = [
  { id: 'none', label: 'No clock', cat: 'Casual', base: 0, inc: 0 },
  { id: '1+0', label: '1 min', cat: 'Bullet', base: 60e3, inc: 0 },
  { id: '2+1', label: '2 | 1', cat: 'Bullet', base: 120e3, inc: 1e3 },
  { id: '3+0', label: '3 min', cat: 'Blitz', base: 180e3, inc: 0 },
  { id: '3+2', label: '3 | 2', cat: 'Blitz', base: 180e3, inc: 2e3 },
  { id: '5+0', label: '5 min', cat: 'Blitz', base: 300e3, inc: 0 },
  { id: '10+0', label: '10 min', cat: 'Rapid', base: 600e3, inc: 0 },
  { id: '15+10', label: '15 | 10', cat: 'Rapid', base: 900e3, inc: 10e3 },
  { id: '30+0', label: '30 min', cat: 'Classical', base: 1800e3, inc: 0 },
];

const BOT_LINES = {
  hello: ['Good luck, have fun!', 'Let\'s play!', 'Ready when you are.', 'May the best player win.'],
  win: ['Good game! That one went my way.', 'GG! Want a rematch?', 'Thanks for the game!'],
  lose: ['Well played! You got me.', 'Impressive — GG!', 'I\'ll get you next time.'],
  draw: ['A fair result. GG!', 'Nobody wins today.'],
};
const pick = (a) => a[Math.floor(Math.random() * a.length)];

export function tcLabel(id) {
  const t = TIME_CONTROLS.find((x) => x.id === id);
  return t ? (t.id === 'none' ? 'Untimed' : `${t.cat} ${t.label}`) : id;
}

// ---------- Setup dialog ----------
export function openPlaySetup(app, preset = {}) {
  const prof = getProfile();
  const state = { opponent: preset.opponent || 'bot', botId: preset.botId || suggestBot(prof.ratings.bot), color: preset.color || 'random', tc: preset.tc || 'none', fen: preset.fen || '' };
  modal(`
    <h2>New game</h2>
    <div class="seg" data-k="opponent">
      <button data-v="bot">🤖 Computer</button>
      <button data-v="local">👥 Friend (same device)</button>
    </div>
    <div class="bot-grid ${state.opponent === 'bot' ? '' : 'hidden'}">
      ${BOTS.map((b) => `
        <button class="bot-card" data-bot="${b.id}">
          <span class="bot-emoji">${b.emoji}</span>
          <span class="bot-name">${esc(b.name)}</span>
          <span class="bot-elo">${b.elo}</span>
          <span class="bot-bio">${esc(b.bio)}</span>
        </button>`).join('')}
    </div>
    <label class="field-label">Play as</label>
    <div class="seg" data-k="color">
      <button data-v="w">♔ White</button><button data-v="random">🎲 Random</button><button data-v="b">♚ Black</button>
    </div>
    <label class="field-label">Time control</label>
    <div class="tc-grid" data-k="tc">
      ${TIME_CONTROLS.map((t) => `<button data-v="${t.id}"><b>${t.label}</b><small>${t.cat}</small></button>`).join('')}
    </div>
    <details class="adv"><summary>Start from a custom position (FEN)</summary>
      <input class="input" name="fen" placeholder="${START_FEN}" value="${esc(state.fen)}">
    </details>
    <div class="row end gap"><button class="btn primary big" data-start>Play</button></div>
  `, {
    wide: true,
    onOpen: (card, close) => {
      const sync = () => {
        card.querySelectorAll('[data-k]').forEach((g) => g.querySelectorAll('[data-v]').forEach((b) => b.classList.toggle('on', b.dataset.v === state[g.dataset.k])));
        card.querySelectorAll('.bot-card').forEach((b) => b.classList.toggle('on', b.dataset.bot === state.botId));
        card.querySelector('.bot-grid').classList.toggle('hidden', state.opponent !== 'bot');
      };
      sync();
      card.addEventListener('click', (e) => {
        const v = e.target.closest('[data-v]');
        if (v) { state[v.closest('[data-k]').dataset.k] = v.dataset.v; sync(); }
        const b = e.target.closest('[data-bot]');
        if (b) { state.botId = b.dataset.bot; sync(); }
        if (e.target.closest('[data-start]')) {
          const fen = card.querySelector('[name=fen]').value.trim();
          if (fen) {
            try { const c = new Chess(fen); const err = c.validate(); if (err) throw new Error(err); if (c.isGameOver()) throw new Error('That position is already over'); }
            catch (err) { toast('Invalid FEN: ' + err.message); return; }
          }
          close();
          new PlayController(app, { ...state, fen }).start();
        }
      });
    },
  });
}

function suggestBot(rating) {
  let best = BOTS[0];
  for (const b of BOTS) if (Math.abs(b.elo - rating) < Math.abs(best.elo - rating)) best = b;
  return best.id;
}

// ---------- Controller ----------
export class PlayController {
  constructor(app, opts) {
    this.app = app;
    this.view = app.view;
    this.opts = opts;
    this.bot = opts.opponent === 'bot' ? BOTS.find((b) => b.id === opts.botId) : null;
    this.over = false;
    this.thinking = false;
    this.rated = !!this.bot && !opts.fen;
    this.chat = [];
  }

  start() {
    const app = this.app, view = this.view;
    app.go('game');
    this.human = this.opts.color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : this.opts.color;
    view.setController(this);
    view.gameOver = false;
    view.reset(new Chess(this.opts.fen || START_FEN));
    view.annotations = null;
    view.hideEval();
    const prof = getProfile();
    const me = { name: prof.name, rating: this.bot ? prof.ratings.bot : null, avatar: prof.avatar };
    if (this.bot) {
      const b = { name: this.bot.name, rating: this.bot.elo, avatar: this.bot.emoji };
      view.setPlayers(this.human === 'w' ? me : b, this.human === 'w' ? b : me);
      view.setOrientation(this.human);
    } else {
      view.setPlayers({ name: 'White', avatar: '♔' }, { name: 'Black', avatar: '♚' });
      view.setOrientation(view.chess.turn);
    }
    const tc = TIME_CONTROLS.find((t) => t.id === this.opts.tc);
    this.tc = tc && tc.base ? tc : null;
    view.setClock(this.tc ? new Clock(this.tc.base, this.tc.inc, (c) => this.onFlag(c)) : null);
    this.renderPanel();
    if (this.bot) this.say(pick(BOT_LINES.hello));
    sfx('start');
    this.maybeBotTurn();
  }

  destroy() {
    this.destroyed = true;
    if (this.view.clock) this.view.clock.stop();
    this.view.setClock(null);
    this.app.engine.stop();
  }

  movable() {
    if (this.over || this.thinking) return null;
    if (!this.view.isLive()) return null;
    const turn = this.view.chess.turn;
    if (!this.bot) return turn;
    return turn === this.human ? this.human : null;
  }

  onUserMove(from, to, promotion) {
    const m = this.view.play({ from, to, promotion });
    if (!m) return false;
    this.afterMove(m);
    return true;
  }

  afterMove(m) {
    const view = this.view;
    if (view.clock) view.clock.switchAfter(m.color);
    this.updateOpening();
    const res = view.chess.gameResult();
    if (res) { this.end(res.result, res.reason); return; }
    if (!this.bot && this.autoFlip()) setTimeout(() => !this.over && view.setOrientation(view.chess.turn), 350);
    this.renderActions();
    this.maybeBotTurn();
  }

  autoFlip() { return this.opts.autoFlip !== false && settings().autoFlipLocal !== false; }

  async maybeBotTurn() {
    if (!this.bot || this.over || this.view.chess.turn === this.human) return;
    this.thinking = true;
    this.renderActions();
    const fen = this.view.chess.fen();
    const history = this.view.fens.slice(0, -1);
    const started = Date.now();
    let maxTime = Infinity;
    if (this.view.clock) {
      const left = this.view.clock.time[this.view.chess.turn];
      maxTime = Math.max(150, Math.min(left / 30 + this.tc.inc * 0.8, 8000));
    }
    let move;
    try { move = await this.app.engine.botMove(fen, this.bot.id, history, maxTime); }
    catch { return; }
    if (this.destroyed || this.over || this.view.chess.fen() !== fen) return;
    // small natural delay so instant moves feel less robotic
    const minDelay = this.view.clock ? 150 : 450;
    const wait = Math.max(0, minDelay - (Date.now() - started));
    await new Promise((r) => setTimeout(r, wait));
    if (this.destroyed || this.over || this.view.chess.fen() !== fen) return;
    this.thinking = false;
    if (!move) return;
    const m = this.view.play(move);
    if (m) this.afterMove(m);
    this.renderActions();
  }

  onFlag(color) {
    if (this.over) return;
    // flagging against a lone king (or insufficient mating material) is a draw
    const c = new Chess(this.view.chess.fen());
    const opp = color === 'w' ? 'b' : 'w';
    let oppHasMaterial = false;
    for (const row of c.boardArray()) for (const p of row) if (p && p.color === opp && p.type !== 'k') oppHasMaterial = true;
    if (!oppHasMaterial) this.end('1/2-1/2', 'timeout vs insufficient material');
    else this.end(color === 'w' ? '0-1' : '1-0', 'timeout');
  }

  async resign() {
    if (this.over) return;
    if (settings().confirmResign && !(await confirmDialog('Resign this game?', 'Resign'))) return;
    const loser = this.bot ? this.human : this.view.chess.turn;
    this.end(loser === 'w' ? '0-1' : '1-0', 'resignation');
  }

  async offerDraw() {
    if (this.over) return;
    if (!this.bot) {
      if (await confirmDialog('Both players agree to a draw?', 'Agree draw')) this.end('1/2-1/2', 'agreement');
      return;
    }
    if (this.view.moves.length < 20) { this.say('It\'s too early for a draw — let\'s play on!'); return; }
    toast(`${this.bot.name} is considering your offer…`);
    let res;
    try { res = await this.app.engine.analyze(this.view.chess.fen(), { timeMs: 500 }); } catch { return; }
    if (this.over || this.destroyed) return;
    const botSign = this.human === 'w' ? -1 : 1;
    const botEval = (res.score.cp || 0) * botSign;
    if (botEval < 60) { this.say('I accept the draw.'); this.end('1/2-1/2', 'agreement'); }
    else this.say('No thanks, I\'d like to keep playing.');
  }

  takeback() {
    if (this.over || !this.bot || this.thinking) return;
    const n = this.view.chess.turn === this.human ? 2 : 1;
    if (this.view.moves.length < n) return;
    this.rated = false;
    this.view.undo(n);
    this.updateOpening();
    this.renderPanel();
    toast('Move taken back — this game is now unrated');
  }

  async hint() {
    if (this.over || this.thinking || !this.view.isLive()) return;
    this.rated = false;
    this.renderActions();
    let res;
    try { res = await this.app.engine.analyze(this.view.chess.fen(), { timeMs: 900 }); } catch { return; }
    if (res.best) this.view.board.setAutoShapes([{ from: res.best.from, to: res.best.to, color: 'b' }]);
  }

  onRender() { if (this.view.board.autoShapes.length) this.view.board.setAutoShapes([]); }

  end(result, reason) {
    if (this.over) return;
    this.over = true;
    this.thinking = false;
    const view = this.view;
    view.gameOver = true;
    if (view.clock) view.clock.stop();
    this.app.engine.stop();
    sfx('end');
    const prof = getProfile();
    let delta = null;
    let score = null;
    if (this.bot) {
      score = result === '1/2-1/2' ? 0.5 : (result === '1-0') === (this.human === 'w') ? 1 : 0;
      if (this.rated && view.moves.length >= 2) delta = updateRating('bot', this.bot.elo, score);
      this.say(pick(score === 1 ? BOT_LINES.lose : score === 0 ? BOT_LINES.win : BOT_LINES.draw));
    }
    const names = {
      w: this.bot ? (this.human === 'w' ? prof.name : this.bot.name) : 'White',
      b: this.bot ? (this.human === 'b' ? prof.name : this.bot.name) : 'Black',
    };
    const opening = findOpening(view.chess.history());
    const headers = {
      Event: this.opts.event || (this.bot ? `vs ${this.bot.name}` : 'Pass and play'), White: names.w, Black: names.b, Result: result,
      WhiteElo: this.bot ? (this.human === 'w' ? prof.ratings.bot - (delta || 0) : this.bot.elo) : '?',
      BlackElo: this.bot ? (this.human === 'b' ? prof.ratings.bot - (delta || 0) : this.bot.elo) : '?',
      TimeControl: this.tc ? `${this.tc.base / 1000}+${this.tc.inc / 1000}` : '-', Termination: reason,
    };
    if (opening) { headers.ECO = opening.eco; headers.Opening = opening.name; }
    this.record = addGame({
      mode: this.opts.mode || (this.bot ? 'bot' : 'local'), white: names.w, black: names.b,
      whiteElo: headers.WhiteElo, blackElo: headers.BlackElo, result, reason,
      pgn: view.chess.pgn(headers), tc: this.opts.tc, opening: opening ? opening.name : null,
      humanColor: this.bot ? this.human : null, botId: this.bot ? this.bot.id : null,
      rated: this.rated, ratingDelta: delta, plies: view.moves.length,
    });
    view.renderPlayers();
    this.renderPanel();
    this.showResult(result, reason, score, delta);
  }

  showResult(result, reason, score, delta) {
    let title;
    if (this.bot) title = score === 1 ? 'You won! 🎉' : score === 0 ? `${this.bot.name} won` : 'Draw';
    else title = result === '1-0' ? 'White wins' : result === '0-1' ? 'Black wins' : 'Draw';
    modal(`
      <div class="result-modal">
        <h2>${title}</h2>
        <p class="muted">by ${esc(reason)} · ${result.replace('1/2-1/2', '½-½')}</p>
        ${delta !== null ? `<div class="rating-change ${delta >= 0 ? 'up' : 'down'}">Rating ${getProfile().ratings.bot} <b>${delta >= 0 ? '+' : ''}${delta}</b></div>` : this.bot ? '<p class="muted small">Unrated game</p>' : ''}
        <div class="col gap">
          <button class="btn primary big" data-a="review">⭐ Game Review</button>
          <div class="row gap"><button class="btn" data-a="rematch">↻ Rematch</button><button class="btn" data-a="new">New game</button></div>
        </div>
      </div>`, {
      onOpen: (card, close) => card.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (!a) return;
        close();
        this.action(a);
      }),
    });
  }

  action(a) {
    if (a === 'review') this.app.openReview(this.record);
    else if (a === 'rematch') {
      const color = this.bot ? (this.human === 'w' ? 'b' : 'w') : 'random';
      new PlayController(this.app, { ...this.opts, color }).start();
    } else if (a === 'new') openPlaySetup(this.app, this.opts);
    else if (a === 'analyze') this.app.openAnalysis({ pgn: this.view.chess.pgn(), ply: this.view.cursor });
    else if (a === 'pgn') download(`cammychess-${Date.now()}.pgn`, this.record ? this.record.pgn : this.view.chess.pgn());
    else if (a === 'resign') this.resign();
    else if (a === 'draw') this.offerDraw();
    else if (a === 'takeback') this.takeback();
    else if (a === 'hint') this.hint();
    else if (a === 'abort') { closeModal(); this.app.go('home'); }
  }

  updateOpening() {
    const el = this.view.panel.querySelector('.opening-name');
    if (!el) return;
    const o = findOpening(this.view.chess.history());
    el.textContent = o ? `${o.eco} · ${o.name}` : (this.view.fens[0] === START_FEN ? 'Starting position' : 'Custom position');
  }

  say(text) {
    if (!this.bot) return;
    this.chat.push(text);
    const el = this.view.panel.querySelector('.bot-chat');
    if (el) el.innerHTML = `<span class="bot-chat-avatar">${this.bot.emoji}</span><span class="bubble">${esc(text)}</span>`;
  }

  renderPanel() {
    const p = this.view.panel;
    const title = this.bot ? `${this.bot.emoji} vs ${esc(this.bot.name)} <small>(${this.bot.elo})</small>` : '👥 Pass & play';
    p.innerHTML = `
      <div class="panel-head">
        <div class="panel-title">${title}</div>
        <div class="panel-sub">${esc(tcLabel(this.opts.tc))} · ${this.bot ? (this.rated ? 'Rated' : 'Unrated') : 'Casual'}</div>
        <div class="opening-name muted small"></div>
      </div>
      ${this.bot ? '<div class="bot-chat"></div>' : ''}
      <div class="movelist"></div>
      <div class="panel-actions"></div>`;
    this.view.setMoveListEl(p.querySelector('.movelist'));
    if (this.bot && this.chat.length) this.say(this.chat.pop());
    this.updateOpening();
    this.renderActions();
  }

  renderActions() {
    const el = this.view.panel.querySelector('.panel-actions');
    if (!el) return;
    if (this.over) {
      const r = this.record;
      el.innerHTML = `
        <div class="result-strip">${r ? `${r.result.replace('1/2-1/2', '½-½')} · ${esc(r.reason)}` : ''}</div>
        <button class="btn primary" data-a="review">⭐ Game Review</button>
        <div class="row gap"><button class="btn" data-a="rematch">↻ Rematch</button><button class="btn" data-a="new">＋ New</button></div>
        <div class="row gap"><button class="btn ghost" data-a="analyze">🔍 Analyze</button><button class="btn ghost" data-a="pgn">⬇ PGN</button></div>`;
    } else {
      el.innerHTML = `
        ${this.thinking ? `<div class="thinking"><span class="dots"><i></i><i></i><i></i></span> ${esc(this.bot.name)} is thinking</div>` : ''}
        <div class="row gap">
          ${this.bot ? '<button class="btn ghost" data-a="hint" title="Show a good move (game becomes unrated)">💡 Hint</button><button class="btn ghost" data-a="takeback" title="Take back your last move (game becomes unrated)">↶ Takeback</button>' : ''}
        </div>
        <div class="row gap"><button class="btn" data-a="draw">½ Draw</button><button class="btn danger" data-a="resign">⚑ Resign</button></div>`;
    }
    if (!el._wired) {
      el._wired = true;
      el.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (a) this.action(a);
      });
    }
  }
}
