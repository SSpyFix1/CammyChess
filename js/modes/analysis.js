// Analysis board with live engine, FEN/PGN import/export and a board editor.
import { Chess, START_FEN } from '../chess.js';
import { esc, fmtEval } from '../game-view.js';
import { findOpening } from '../openings.js';
import { settings } from '../storage.js';
import { pieceUrl } from '../pieces.js';
import { modal, toast, download, copyText } from '../ui.js';

export class AnalysisController {
  constructor(app, { pgn = null, fen = null, ply = null } = {}) {
    this.app = app;
    this.view = app.view;
    this.init = { pgn, fen, ply };
    this.engineOn = true;
    this.allowBranching = true;
  }

  start() {
    this.app.go('game');
    const view = this.view;
    view.setController(this);
    view.setClock(null);
    view.gameOver = false;
    const c = new Chess();
    try {
      if (this.init.pgn) c.loadPgn(this.init.pgn);
      else if (this.init.fen) c.load(this.init.fen);
    } catch (e) { toast('Could not load: ' + e.message); }
    view.reset(c);
    view.annotations = null;
    if (this.init.ply != null) view.cursor = Math.min(this.init.ply, view.moves.length);
    const h = c.header || {};
    view.setPlayers({ name: h.White && h.White !== '?' ? h.White : 'White', avatar: '♔' }, { name: h.Black && h.Black !== '?' ? h.Black : 'Black', avatar: '♚' });
    this.renderPanel();
    view.render();
  }

  destroy() { this.destroyed = true; this.app.engine.stop(); this.view.board.setAutoShapes([]); }

  movable() { return 'both'; }

  onUserMove(from, to, promotion) {
    const view = this.view;
    // If the move matches the next move in the line, just step forward.
    const next = view.moves[view.cursor];
    if (next && next.from === from && next.to === to && (!promotion || next.promotion === promotion)) {
      view.navigate('next');
      return true;
    }
    view.truncateToCursor();
    return !!view.play({ from, to, promotion });
  }

  onRender(c) {
    this.updateInfo(c);
    this.analyze(c);
  }

  async analyze(c) {
    const view = this.view;
    this.app.engine.stop();
    view.board.setAutoShapes([]);
    const lines = view.panel.querySelector('.engine-lines');
    if (!this.engineOn) { view.hideEval(); if (lines) lines.innerHTML = '<div class="muted small">Engine off</div>'; return; }
    const res = c.gameResult();
    if (res) {
      view.showEval({ cp: res.result === '1-0' ? 10000 : res.result === '0-1' ? -10000 : 0, mate: res.reason === 'checkmate' ? 0 : undefined });
      if (lines) lines.innerHTML = `<div class="engine-line"><b>${res.result.replace('1/2-1/2', '½-½')}</b> ${esc(res.reason)}</div>`;
      return;
    }
    const fen = c.fen();
    this.currentFen = fen;
    const startPly = parseInt(fen.split(' ')[5], 10);
    const white = c.turn === 'w';
    try {
      await this.app.engine.analyze(fen, {
        timeMs: 6000, depth: 30,
        onInfo: (info) => {
          if (this.destroyed || this.currentFen !== fen) return;
          view.showEval(info.score);
          if (info.best) view.board.setAutoShapes([{ from: info.best.from, to: info.best.to, color: 'e' }]);
          const el = view.panel.querySelector('.engine-lines');
          if (!el) return;
          let n = startPly, side = white;
          const pv = info.pv.slice(0, 12).map((san, i) => {
            const prefix = side ? `${n}. ` : (i === 0 ? `${n}… ` : '');
            if (!side) n++;
            side = !side;
            return `<span class="pv-move" data-i="${i}">${prefix}${esc(san)}</span>`;
          }).join(' ');
          el.innerHTML = `<div class="engine-line"><span class="eval-chip ${info.score.cp >= 0 ? 'w' : 'b'}">${fmtEval(info.score)}</span><span class="pv">${pv}</span></div><div class="muted small">depth ${info.depth} · ${(info.nodes / 1000).toFixed(0)}k nodes</div>`;
          el.dataset.pv = JSON.stringify(info.pv);
        },
      });
    } catch { /* stopped */ }
  }

  updateInfo(c) {
    const p = this.view.panel;
    const fenInput = p.querySelector('[name=fen]');
    if (fenInput && document.activeElement !== fenInput) fenInput.value = c.fen();
    const op = p.querySelector('.opening-name');
    if (op) {
      const sans = this.view.moves.slice(0, this.view.cursor).map((m) => m.san);
      const o = this.view.fens[0] === START_FEN ? findOpening(sans) : null;
      op.textContent = o ? `${o.eco} · ${o.name}` : '';
    }
  }

  renderPanel() {
    const p = this.view.panel;
    p.innerHTML = `
      <div class="panel-head">
        <div class="panel-title">🔍 Analysis</div>
        <div class="opening-name muted small"></div>
      </div>
      <div class="engine-box">
        <label class="switch"><input type="checkbox" name="engine" ${this.engineOn ? 'checked' : ''}><span></span> CammyEngine</label>
        <div class="engine-lines"></div>
      </div>
      <div class="movelist"></div>
      <div class="field-row"><input class="input mono" name="fen" spellcheck="false" aria-label="FEN"><button class="btn sm" data-a="loadfen">Load</button></div>
      <div class="panel-actions">
        <div class="row gap"><button class="btn ghost" data-a="import">📋 Import PGN</button><button class="btn ghost" data-a="export">⬇ Export</button></div>
        <div class="row gap"><button class="btn ghost" data-a="editor">✏️ Board editor</button><button class="btn ghost" data-a="reset">⟲ Reset</button></div>
        <div class="row gap"><button class="btn ghost" data-a="play">🤖 Play from here</button><button class="btn ghost" data-a="review">⭐ Review</button></div>
      </div>`;
    this.view.setMoveListEl(p.querySelector('.movelist'));
    p.querySelector('[name=engine]').addEventListener('change', (e) => { this.engineOn = e.target.checked; this.analyze(this.view.viewChess()); });
    p.querySelector('.engine-lines').addEventListener('click', (e) => {
      const i = e.target.closest('.pv-move')?.dataset.i;
      if (i === undefined) return;
      const pv = JSON.parse(e.currentTarget.dataset.pv || '[]');
      this.view.truncateToCursor();
      for (const san of pv.slice(0, parseInt(i, 10) + 1)) this.view.play(san, { sound: false, animate: false });
      this.view.render();
    });
    p.querySelector('[name=fen]').addEventListener('keydown', (e) => { if (e.key === 'Enter') this.loadFen(e.target.value); });
    p.querySelector('.panel-actions').addEventListener('click', (e) => this.action(e.target.closest('[data-a]')?.dataset.a));
    p.querySelector('[data-a=loadfen]').addEventListener('click', () => this.loadFen(p.querySelector('[name=fen]').value));
    this.updateInfo(this.view.viewChess());
  }

  loadFen(fen) {
    try {
      const c = new Chess(fen.trim());
      const err = c.validate();
      if (err) throw new Error(err);
      this.view.reset(c);
    } catch (e) { toast('Invalid FEN: ' + e.message); }
  }

  action(a) {
    if (!a) return;
    const view = this.view;
    if (a === 'reset') { view.reset(new Chess()); view.setPlayers({ name: 'White', avatar: '♔' }, { name: 'Black', avatar: '♚' }); }
    else if (a === 'import') this.importDialog();
    else if (a === 'export') this.exportDialog();
    else if (a === 'editor') openEditor(this.app, view.viewChess().fen(), (fen) => { this.loadFen(fen); });
    else if (a === 'play') this.app.openPlaySetup({ fen: view.viewChess().fen() });
    else if (a === 'review') {
      if (!view.moves.length) { toast('Play or import some moves first'); return; }
      this.app.openReview({ pgn: view.chess.pgn(), white: view.players.w.name, black: view.players.b.name, mode: 'analysis' });
    }
  }

  importDialog() {
    modal(`<h2>Import game</h2><p class="muted small">Paste a PGN or a FEN.</p><textarea class="input mono" rows="10" name="pgn" placeholder='[Event "..."]\n1. e4 e5 2. Nf3 ...'></textarea><div class="row end gap"><label class="btn ghost file-btn">Open .pgn file<input type="file" accept=".pgn,.txt" hidden></label><button class="btn primary" data-go>Import</button></div>`, {
      onOpen: (card, close) => {
        const ta = card.querySelector('textarea');
        card.querySelector('input[type=file]').addEventListener('change', async (e) => {
          const f = e.target.files[0];
          if (f) ta.value = await f.text();
        });
        card.querySelector('[data-go]').addEventListener('click', () => {
          const text = ta.value.trim();
          const c = new Chess();
          try {
            if (/^([rnbqkpRNBQKP1-8]+\/){7}/.test(text)) c.load(text);
            else c.loadPgn(text);
          } catch (e) { toast(e.message); return; }
          close();
          this.view.reset(c);
          const h = c.header || {};
          this.view.setPlayers({ name: h.White && h.White !== '?' ? h.White : 'White', avatar: '♔' }, { name: h.Black && h.Black !== '?' ? h.Black : 'Black', avatar: '♚' });
          this.view.navigate('first');
          toast(`Loaded ${c.history().length} moves`);
        });
      },
    });
  }

  exportDialog() {
    const pgn = this.view.chess.pgn({ White: this.view.players.w.name, Black: this.view.players.b.name });
    const fen = this.view.viewChess().fen();
    modal(`<h2>Export</h2>
      <label class="field-label">FEN (current position)</label>
      <div class="field-row"><input class="input mono" readonly value="${esc(fen)}"><button class="btn sm" data-copy="fen">Copy</button></div>
      <label class="field-label">PGN</label>
      <textarea class="input mono" rows="9" readonly>${esc(pgn)}</textarea>
      <div class="row end gap"><button class="btn" data-copy="pgn">Copy PGN</button><button class="btn primary" data-dl>Download .pgn</button></div>`, {
      onOpen: (card) => card.addEventListener('click', (e) => {
        const c = e.target.closest('[data-copy]')?.dataset.copy;
        if (c) copyText(c === 'fen' ? fen : pgn);
        if (e.target.closest('[data-dl]')) download('cammychess-analysis.pgn', pgn);
      }),
    });
  }
}

// ---------- Board editor ----------
export function openEditor(app, fen, onDone) {
  const c = new Chess();
  try { c.load(fen); } catch { c.load(START_FEN); }
  const set = settings().pieceSet;
  let tool = { color: 'w', type: 'p' };
  const squares = [];
  for (let r = 8; r >= 1; r--) for (const f of 'abcdefgh') squares.push(f + r);
  const palette = (color) => ['k', 'q', 'r', 'b', 'n', 'p'].map((t) => `<button class="pal" data-c="${color}" data-t="${t}" style="background-image:url('${pieceUrl(color, t, set)}')"></button>`).join('');
  const parts = fen.split(' ');
  modal(`
    <h2>Board editor</h2>
    <div class="editor">
      <div class="pal-row">${palette('b')}<button class="pal trash" data-t="x" title="Eraser">🗑</button></div>
      <div class="editor-board"></div>
      <div class="pal-row">${palette('w')}</div>
      <div class="editor-opts">
        <select class="input" name="turn"><option value="w">White to move</option><option value="b">Black to move</option></select>
        <label><input type="checkbox" name="K"> O-O ♔</label><label><input type="checkbox" name="Q"> O-O-O ♔</label>
        <label><input type="checkbox" name="k"> O-O ♚</label><label><input type="checkbox" name="q"> O-O-O ♚</label>
      </div>
      <div class="row gap"><button class="btn ghost sm" data-a="start">Starting position</button><button class="btn ghost sm" data-a="clear">Clear board</button></div>
    </div>
    <div class="row end gap"><button class="btn primary" data-a="done">Analyze position</button></div>`, {
    wide: true,
    onOpen: (card, close) => {
      const boardEl = card.querySelector('.editor-board');
      card.querySelector('[name=turn]').value = parts[1] || 'w';
      for (const k of 'KQkq') card.querySelector(`[name=${k}]`).checked = (parts[2] || '').includes(k);
      const draw = () => {
        boardEl.innerHTML = squares.map((s, i) => {
          const p = c.get(s);
          const dark = (Math.floor(i / 8) + i) % 2;
          return `<div class="ed-sq ${dark ? 'dark' : 'light'}" data-s="${s}" ${p ? `style="background-image:url('${pieceUrl(p.color, p.type, set)}')"` : ''}></div>`;
        }).join('');
      };
      const selectTool = () => card.querySelectorAll('.pal').forEach((b) => b.classList.toggle('on', b.dataset.t === tool.type && (tool.type === 'x' || b.dataset.c === tool.color)));
      draw(); selectTool();
      let painting = false;
      const paint = (s) => {
        const cur = c.get(s);
        if (tool.type === 'x') c.put(null, s);
        else if (cur && cur.type === tool.type && cur.color === tool.color && !painting) c.put(null, s);
        else c.put(tool, s);
        draw();
      };
      boardEl.addEventListener('pointerdown', (e) => { const s = e.target.dataset.s; if (s) { paint(s); painting = true; } });
      boardEl.addEventListener('pointerover', (e) => { const s = e.target.dataset.s; if (s && painting && e.buttons) paint(s); });
      window.addEventListener('pointerup', () => { painting = false; }, { once: false });
      boardEl.addEventListener('contextmenu', (e) => { e.preventDefault(); const s = e.target.dataset.s; if (s) { c.put(null, s); draw(); } });
      card.addEventListener('click', (e) => {
        const pal = e.target.closest('.pal');
        if (pal) { tool = { color: pal.dataset.c || 'w', type: pal.dataset.t }; selectTool(); return; }
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (a === 'start') { c.load(START_FEN); for (const k of 'KQkq') card.querySelector(`[name=${k}]`).checked = true; draw(); }
        if (a === 'clear') { for (const s of squares) c.put(null, s); draw(); }
        if (a === 'done') {
          const board = c.fen().split(' ')[0];
          let castle = '';
          for (const k of 'KQkq') if (card.querySelector(`[name=${k}]`).checked) castle += k;
          const newFen = `${board} ${card.querySelector('[name=turn]').value} ${castle || '-'} - 0 1`;
          try {
            const test = new Chess(newFen);
            const err = test.validate();
            if (err) throw new Error(err);
          } catch (err) { toast(err.message); return; }
          close();
          onDone(newFen);
        }
      });
    },
  });
}
