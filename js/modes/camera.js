// Board Cam: play a bot on a real chessboard. A camera (laptop webcam or
// phone) watches the board; your moves are read from the camera, the bot's
// replies are shown (and spoken) for you to make on the board, and the game
// is saved for review like any other.
import { Chess } from '../chess.js';
import { BOTS } from '../engine.js';
import { esc } from '../game-view.js';
import { settings } from '../storage.js';
import { modal, toast } from '../ui.js';
import { PlayController } from './play.js';
import { CameraFeed, cameraSupported } from '../vision/camera.js';
import { PhoneHost, phoneLinkSupported, phoneUrl } from '../vision/phonelink.js';
import { qrSvg } from '../qr.js';
import { orderCorners, isGoodQuad, boardToImage, applyH, turnCandidates } from '../vision/geometry.js';
import { squareDiffs, gridDiffs, median, detectOrientation, learnModel, classify, squareToGrid, averageFeatures } from '../vision/vision.js';
import { inferMove, sanToSpeech } from '../vision/infer.js';

const PREFS_KEY = 'cammychess.camera';
// sensitivity 1..10 -> smallest descriptor change that counts as a moved piece
const SENS_BASE = [26, 23, 20, 17, 14, 12, 10, 8, 7, 6];

function loadPrefs() {
  try { return { sens: 5, speak: true, overlay: true, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; }
  catch { return { sens: 5, speak: true, overlay: true }; }
}
function savePrefs(p) { try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* ignore */ } }

function speak(text) {
  if (!('speechSynthesis' in window) || !text) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.0;
    speechSynthesis.speak(u);
  } catch { /* speech not available */ }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shapeOf = ([w, h]) => (w > h ? 'landscape' : 'portrait');

// Full-page copy of the app, for when it runs embedded in a frame that blocks cameras.
const STANDALONE_URL = 'https://sspyfix1.github.io/CammyChess/#/camera';
const inFrame = () => { try { return window.self !== window.top; } catch { return true; } };

// True when the page is embedded somewhere that forbids camera access.
function cameraBlockedByFrame() {
  const policy = document.permissionsPolicy || document.featurePolicy;
  try { if (policy && policy.allowsFeature && !policy.allowsFeature('camera')) return true; } catch { /* unknown */ }
  return false;
}

function openInTabHtml() {
  return inFrame() ? `<p><a class="btn primary" href="${STANDALONE_URL}" target="_blank" rel="noopener">Open CammyChess in its own tab ↗</a></p>` : '';
}

// ---------- Setup dialog ----------
// Why this device's own camera can't be used here, or '' if it can.
function deviceCameraProblem() {
  if (cameraBlockedByFrame()) return 'frame';
  if (!cameraSupported() || !window.isSecureContext) return 'insecure';
  return '';
}

export function openCameraSetup(app, preset = {}) {
  const problem = deviceCameraProblem();
  const phoneOk = phoneLinkSupported();
  if (problem && !phoneOk) {
    modal(problem === 'frame'
      ? `<h2>📷 Board Cam</h2>
        <p>This copy of CammyChess is embedded in another page that doesn't allow camera access.</p>
        ${openInTabHtml() || '<p class="muted small">Open CammyChess directly in a browser tab to use the camera.</p>'}`
      : `<h2>📷 Board Cam</h2>
        <p>Your browser won't give this page access to a camera.</p>
        <p class="muted small">Cameras only work on pages served over <b>https://</b> (or from <code>localhost</code> on the same computer). Open CammyChess from its https address, or see the README for how to run it on your phone.</p>`);
    return;
  }
  const prefs = loadPrefs();
  let source = preset.source || prefs.source || 'device';
  if (problem) source = 'phone';
  if (!phoneOk) source = 'device';
  const state = { botId: preset.botId || 'juniper', color: preset.color || 'w', speak: prefs.speak, source };
  const deviceNote = problem === 'frame' ? 'This page is embedded somewhere that blocks cameras, so use your phone.'
    : problem ? "This page can't open a camera here (it needs https), so use your phone." : '';
  modal(`
    <h2>📷 Play on a real board</h2>
    <p class="muted small">Point a camera at your chessboard. CammyChess reads your moves, then shows the bot's reply for you to make on the board.</p>
    <label class="field-label">Camera</label>
    <div class="seg" data-k="source">
      <button data-v="device" ${problem ? 'disabled' : ''}>💻 This device</button><button data-v="phone" ${phoneOk ? '' : 'disabled'}>📱 My phone</button>
    </div>
    <p class="muted small cam-source-note">${deviceNote || 'With <b>My phone</b>, your phone films the board and the game plays on this screen.'}
      <a href="#/phonecam" data-phonecam>On your phone, and the game is on a computer? Use this phone as the camera →</a></p>
    <div class="bot-grid">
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
    <label class="setting"><span>Read the bot's moves aloud<small>Handy when you're looking at the board, not the screen</small></span><span class="switch"><input type="checkbox" data-speak ${state.speak ? 'checked' : ''}><span></span></span></label>
    <div class="row end gap"><button class="btn primary big" data-start>Set up camera →</button></div>
  `, {
    wide: true,
    onOpen: (card, close) => {
      const sync = () => {
        card.querySelectorAll('[data-k=color] [data-v]').forEach((b) => b.classList.toggle('on', b.dataset.v === state.color));
        card.querySelectorAll('[data-k=source] [data-v]').forEach((b) => b.classList.toggle('on', b.dataset.v === state.source));
        card.querySelectorAll('.bot-card').forEach((b) => b.classList.toggle('on', b.dataset.bot === state.botId));
      };
      sync();
      card.addEventListener('click', (e) => {
        const v = e.target.closest('[data-v]');
        if (v && !v.disabled) { state[v.closest('[data-k]').dataset.k] = v.dataset.v; sync(); }
        const b = e.target.closest('[data-bot]');
        if (b) { state.botId = b.dataset.bot; sync(); }
        if (e.target.closest('[data-phonecam]')) { close(); return; }
        if (e.target.closest('[data-start]')) {
          state.speak = card.querySelector('[data-speak]').checked;
          savePrefs({ ...loadPrefs(), speak: state.speak, source: state.source });
          close();
          new CameraController(app, { botId: state.botId, color: state.color, speak: state.speak, source: state.source }).start();
        }
      });
    },
  });
}

// ---------- Overlay drawing (shared by calibration and the live preview) ----------
function sizeCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function drawOverlay(canvas, { points = [], corners = null, rot = 0, labels = false, heat = null, marks = null }) {
  const { ctx, w, h } = sizeCanvas(canvas);
  if (corners) {
    const H = boardToImage(corners.map(([x, y]) => [x * w, y * h]));
    if (H) {
      const P = (u, v) => applyH(H, u, v);
      const quad = (row, col) => [P(col, row), P(col + 1, row), P(col + 1, row + 1), P(col, row + 1)];
      const fill = (row, col, style) => {
        ctx.beginPath();
        quad(row, col).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.fillStyle = style;
        ctx.fill();
      };
      if (heat) {
        for (const [sq, v] of Object.entries(heat)) {
          if (v <= 0) continue;
          const g = squareToGrid(sq, rot);
          fill(g >> 3, g & 7, `rgba(255, 138, 61, ${Math.min(0.75, v * 0.45).toFixed(2)})`);
        }
      }
      if (marks) {
        for (const [sq, color] of Object.entries(marks)) {
          const g = squareToGrid(sq, rot);
          fill(g >> 3, g & 7, color);
        }
      }
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(90, 169, 255, .75)';
      ctx.beginPath();
      for (let i = 0; i <= 8; i++) {
        let [x1, y1] = P(i, 0), [x2, y2] = P(i, 8);
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
        [x1, y1] = P(0, i); [x2, y2] = P(8, i);
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      }
      ctx.stroke();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#5aa9ff';
      ctx.beginPath();
      [[0, 0], [8, 0], [8, 8], [0, 8]].forEach(([u, v], i) => { const [x, y] = P(u, v); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.closePath();
      ctx.stroke();
      if (labels) {
        ctx.font = 'bold 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const sq of ['a1', 'h1', 'a8', 'h8', 'e1', 'e8']) {
          const g = squareToGrid(sq, rot);
          const [x, y] = P((g & 7) + 0.5, (g >> 3) + 0.5);
          const white = sq[1] === '1';
          ctx.fillStyle = white ? 'rgba(255,255,255,.92)' : 'rgba(20,24,34,.88)';
          ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = white ? '#151a24' : '#fff';
          ctx.fillText(sq, x, y + 0.5);
        }
      }
    }
  }
  for (const [x, y] of points) {
    ctx.fillStyle = 'rgba(255, 138, 61, .95)';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x * w, y * h, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
}

// ---------- Controller ----------
export class CameraController extends PlayController {
  constructor(app, opts) {
    super(app, { ...opts, opponent: 'bot', tc: 'none', fen: '', mode: 'camera', event: null });
    this.opts.event = `Board Cam vs ${this.bot.name}`;
    this.prefs = loadPrefs();
    if (opts.speak !== undefined) this.prefs.speak = opts.speak;
    this.feed = opts.feed || new CameraFeed();
    this.source = opts.source === 'phone' ? 'phone' : 'device';
    this.phone = null;          // PhoneHost while a phone is (or will be) the camera
    this.phoneState = null;
    this.cameraOff = null;      // 'turned' while finding the board after the picture turned, 'lost' if it couldn't
    this.cornerSets = {};       // last good corners for a portrait and a landscape picture
    this.phase = 'calibrate';   // calibrate | human | thinking | replicate | sync
    this.ref = null;            // descriptors of the board as of the last accepted position
    this.model = null;          // what empty squares / White / Black pieces look like
    this.rot = this.prefs.rot || 0;
    this.status = null;
    this.choices = null;        // uncertain-move candidates offered to the player
    this.heat = null;
  }

  get base() { return SENS_BASE[(this.prefs.sens || 5) - 1]; }

  start() {
    super.start();
    this.view.board.setAutoShapes([]);
    this.feed.shouldRun = () => !this.destroyed && !!this.view.root.offsetParent;
    this.feed.onStill = (f) => this.onStill(f);
    this.feed.onMotion = () => this.renderStatus();
    this.feed.onFrame = (f, motion) => this.onFrame(f, motion);
    this.feed.motionBase = Math.max(6, this.base * 0.65);
    this.feed.onTurned = (info) => setTimeout(() => this.onTurned(info), 0);
    this.keepAwake();
    this.openCalibration();
  }

  destroy() {
    super.destroy();
    this.feed.stop();
    this.closePhone();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    if (this.wakeLock) { this.wakeLock.release().catch(() => {}); this.wakeLock = null; }
  }

  // --- phone camera ---
  startPhone() {
    if (this.phone && !this.phone.closed) return this.phone;
    const host = new PhoneHost();
    this.phone = host;
    host.onStream = async (stream) => {
      if (host !== this.phone) return;
      await this.feed.startStream(stream);
      if (this.phase !== 'calibrate') this.mountPreview();
      this.onPhoneChange && this.onPhoneChange();
    };
    host.onState = (s) => {
      if (host !== this.phone) return;
      const was = this.phoneState;
      this.phoneState = s;
      this.onPhoneChange && this.onPhoneChange();
      if (this.phase === 'calibrate' || this.over) return;
      if (s === 'lost' || s === 'relay-down') {
        this.status = { kind: 'bad', text: 'Lost the phone camera. Make sure the CammyChess camera page is still open on your phone; it reconnects by itself.' };
        this.renderStatus();
      } else if (s === 'connected' && (was === 'lost' || was === 'connecting')) {
        if (this.status && this.status.text.startsWith('Lost the phone')) this.status = null;
        toast('Phone camera reconnected');
        this.renderStatus();
      }
    };
    host.start().catch(() => { if (host === this.phone) { this.phoneState = 'relay-down'; this.onPhoneChange && this.onPhoneChange(); } });
    return host;
  }

  closePhone() {
    if (this.phone) this.phone.close();
    this.phone = null;
    this.phoneState = null;
  }

  notifyPhone(text) {
    if (this.phone) this.phone.notify(text);
  }

  // Remembers corners for the current shape of picture, for the next game.
  saveCorners(corners, write = true) {
    const shape = shapeOf([this.feed.canvas.width, this.feed.canvas.height]);
    this.prefs.cornerSets = { ...(this.prefs.cornerSets || {}), [shape]: corners };
    delete this.prefs.corners; // older single set, shape unknown
    if (write) savePrefs(this.prefs);
  }

  // --- the camera picture turned between portrait and landscape ---
  onTurned(info) {
    if (this.over || this.destroyed) return;
    if (this._calibTurned) { this._calibTurned(); return; } // corner setup is open: tap them again
    if (this.phase === 'calibrate' || !this.ref) return;
    if (info.corners) this.cornerSets[shapeOf(info.from)] = info.corners;
    this.cameraOff = 'turned';
    this.choices = null;
    this.heat = null;
    this.renderStatus();
    // wait for the picture to settle; a phone flipping back and forth restarts the wait
    clearTimeout(this._turnTimer);
    this._turnTimer = setTimeout(() => this.refindBoard(), 1200);
  }

  async refindBoard() {
    if (this.over || this.destroyed || this._refinding) return;
    this._refinding = true;
    try {
      const feed = this.feed;
      const { width: w, height: h } = feed.canvas;
      const shape = shapeOf([w, h]);
      const other = shape === 'portrait' ? 'landscape' : 'portrait';
      const candidates = [];
      // corners that worked the last time the picture had this shape (the phone was turned back)
      if (this.cornerSets[shape]) candidates.push(this.cornerSets[shape]);
      if (this.cornerSets[other]) {
        const from = shape === 'portrait' ? [Math.max(w, h), Math.min(w, h)] : [Math.min(w, h), Math.max(w, h)];
        for (const c of turnCandidates(this.cornerSets[other], from, [w, h])) candidates.push(c.corners);
      }
      let best = null;
      for (const c of candidates) {
        if (c.some(([x, y]) => x < -0.01 || x > 1.01 || y < -0.01 || y > 1.01)) continue; // board would be out of the picture
        if (!isGoodQuad(c.map(([x, y]) => [x * w, y * h]), 12)) continue;
        feed.setCorners(c);
        const frames = [];
        for (let i = 0; i < 3; i++) { await wait(90); const f = feed.features(); if (f) frames.push(f); }
        if (!frames.length || this.destroyed) continue;
        // how far the typical square is from how it looked before: small when the grid sits on the board again
        const score = median(Array.from(gridDiffs(this.ref, averageFeatures(frames))));
        if (!best || score < best.score) best = { corners: c, score };
      }
      if (this.destroyed || this.over) return;
      if (feed.canvas.width !== w || feed.canvas.height !== h) return; // turned again meanwhile; that schedules another try
      if (best && best.score <= this.base * 0.75) {
        feed.setCorners(best.corners);
        this.cornerSets[shape] = best.corners;
        this.saveCorners(best.corners);
        savePrefs(this.prefs);
        this.cameraOff = null;
        toast('Camera turned: found the board again');
        this.notifyPhone('✓ Found the board again. Lock the phone\'s rotation so it stays put.');
      } else {
        // keep a grid on the picture so a turn back is still noticed; moves aren't read meanwhile
        if (best) feed.setCorners(best.corners);
        this.cameraOff = 'lost';
        this.notifyPhone('⚠️ The picture turned. Turn the phone back, or set the corners again on the computer.');
      }
      this.renderStatus();
    } finally {
      this._refinding = false;
    }
  }

  async keepAwake() {
    try { if (navigator.wakeLock) this.wakeLock = await navigator.wakeLock.request('screen'); } catch { /* not allowed */ }
  }

  // --- turn flow ---
  movable() {
    // on-screen moves are a fallback for when the camera can't read a move
    if (this.phase !== 'human') return null;
    return super.movable();
  }

  onUserMove(from, to, promotion) {
    const fromCamera = this._cameraMove;
    const ok = super.onUserMove(from, to, promotion);
    if (ok && !fromCamera && !this.over && !this.cameraOff) {
      // entered on screen: trust that the real board now shows this position
      const f = this.feed.stillFeatures();
      if (f) this.ref = f;
      toast('Move entered on screen — make sure your real board matches');
    }
    return ok;
  }

  afterMove(m) {
    this.choices = null;
    this.heat = null;
    if (m.color === this.human) this.phase = 'thinking';
    else { this.phase = 'replicate'; this.expected = m; }
    super.afterMove(m);
    if (m.color !== this.human) this.announceBotMove(m);
    this.renderStatus();
  }

  maybeBotTurn() {
    if (this.phase === 'calibrate' || this.phase === 'sync') return;
    return super.maybeBotTurn();
  }

  announceBotMove(m) {
    this.view.board.setAutoShapes([{ from: m.from, to: m.to, color: 'b' }]);
    this.notifyPhone(`${this.bot.emoji} ${this.bot.name} plays ${m.san}: ${m.from} → ${m.to}`);
    if (this.prefs.speak) speak(`${this.bot.name} plays ${sanToSpeech(m.san)}`);
  }

  onRender() {
    if (this.phase === 'replicate' && this.expected && this.view.isLive()) {
      this.view.board.setAutoShapes([{ from: this.expected.from, to: this.expected.to, color: 'b' }]);
    } else super.onRender();
  }

  takeback() {
    if (this.over || this.thinking) return;
    const before = this.view.moves.length;
    super.takeback();
    if (this.view.moves.length === before) return;
    this.view.board.setAutoShapes([]);
    this.expected = null;
    this.enterSync('Put the pieces back the way the screen shows, then tap “Board matches”.');
  }

  end(result, reason) {
    super.end(result, reason);
    this.notifyPhone('🏁 Game over');
    this.feed.stop();
    this.closePhone();
    this.renderStatus();
  }

  action(a) {
    if (a === 'rematch') {
      new CameraController(this.app, { botId: this.bot.id, color: this.human === 'w' ? 'b' : 'w', speak: this.prefs.speak, source: this.source }).start();
    } else if (a === 'new') openCameraSetup(this.app, { botId: this.bot.id, source: this.source });
    else if (a === 'resync') this.resync();
    else if (a === 'calibrate') this.openCalibration();
    else if (a === 'scan') this.scanNow();
    else if (a === 'done') this.confirmReplicated();
    else super.action(a);
  }

  enterSync(text) {
    this.phase = 'sync';
    this.status = { kind: 'warn', text };
    this.renderStatus();
    this.renderActions();
  }

  // The player says the real board matches the screen: take it as the new reference.
  resync() {
    if (this.over) return;
    if (this.cameraOff) { toast('The camera picture turned: set the corners again first (📐)'); return; }
    const f = this.feed.stillFeatures();
    if (!f) { toast('Camera not ready'); return; }
    this.ref = f;
    // relearn piece colours from the current position: copes with light changing during the game
    const c = this.view.chess;
    this.model = learnModel(f, this.rot, (sq) => { const p = c.get(sq); return p ? p.color : 'e'; }, this.model);
    this.choices = null;
    this.heat = null;
    this.status = null;
    this.expected = null;
    this.view.board.setMarks({});
    this.view.board.setAutoShapes([]);
    this.phase = this.view.chess.turn === this.human ? 'human' : 'thinking';
    toast('Board synced');
    this.renderStatus();
    this.renderActions();
    this.resumeBot();
  }

  // Start the bot's search if it is the bot's turn and it isn't already thinking.
  resumeBot() {
    if (this.phase === 'thinking' && !this.thinking && !this.over) super.maybeBotTurn();
  }

  scanNow() {
    const f = this.feed.stillFeatures();
    if (f) this.onStill(f, true);
  }

  confirmReplicated() {
    if (this.phase !== 'replicate') return;
    const f = this.cameraOff ? null : this.feed.stillFeatures();
    if (f) this.ref = f;
    this.finishReplicate();
  }

  finishReplicate() {
    if (this.expected) this.notifyPhone('♟ Your move');
    this.phase = 'human';
    this.expected = null;
    this.heat = null;
    this.status = null;
    this.view.board.setAutoShapes([]);
    this.view.board.setMarks({});
    this.renderStatus();
    this.renderActions();
  }

  // --- vision ---
  onFrame(f, motion) {
    if (!this.prefs.overlay) return;
    const now = performance.now();
    if (now - (this._lastDraw || 0) < 120) return;
    this._lastDraw = now;
    const canvas = this.view.panel.querySelector('.cam-preview canvas');
    if (canvas && this.feed.corners) {
      drawOverlay(canvas, { corners: this.feed.corners, rot: this.rot, heat: this.heat });
    }
    const badge = this.view.panel.querySelector('.cam-motion');
    if (badge) badge.classList.toggle('on', motion > this.feed.motionBase);
  }

  onStill(f, manual = false) {
    if (this.over || !this.ref || !this.model) return;
    if (this.cameraOff) { if (manual) toast('Set the corners again first (📐)'); return; }
    if (this.phase !== 'human' && this.phase !== 'replicate') return;
    const diffs = squareDiffs(this.ref, f, this.rot);
    const occupancy = classify(f, this.model);
    const before = this.phase === 'replicate' ? new Chess(this.expected.before) : this.view.chess;
    const res = inferMove(before.moves({ verbose: true }), diffs, { base: this.base, occupancy });
    this.heat = {};
    for (const s of res.changed) this.heat[s] = diffs[s] / res.threshold - 0.5;
    if (res.status === 'disturbed') {
      this.status = { kind: 'bad', text: 'The whole board looks different. If the camera or board moved, recalibrate. If only the light changed, tap “Board matches”.' };
      this.renderStatus();
      return;
    }
    if (res.status === 'none') {
      if (manual) toast('No change seen on the board');
      this.heat = null;
      this.status = null;
      this.choices = null;
      this.renderStatus();
      return;
    }
    if (this.phase === 'human') this.readHumanMove(res, f);
    else this.checkReplicated(res, f);
  }

  readHumanMove(res, f) {
    if (res.status === 'high') { this.acceptHumanMove(res.best, f); return; }
    // uncertain: offer the likeliest moves
    const choices = res.candidates.filter((c) => c.score > -1).slice(0, 3);
    this.choices = choices.length ? { list: choices, features: f } : null;
    this.status = { kind: 'warn', text: choices.length ? 'Not sure which move you played. Pick it below, or drag it on the screen board.' : 'Something changed, but it doesn\'t look like a legal move. Check the board, or drag your move on the screen board.' };
    this.renderStatus();
  }

  async acceptHumanMove(cand, f) {
    let promotion;
    if (cand.promotions.length) promotion = settings().autoQueen ? 'q' : await this.askPromotion(cand.move.color);
    if (this.phase !== 'human' || this.over) return;
    this.ref = f;
    this.choices = null;
    this.status = null;
    this._cameraMove = true;
    try { this.onUserMove(cand.move.from, cand.move.to, promotion); } finally { this._cameraMove = false; }
  }

  checkReplicated(res, f) {
    const exp = this.expected;
    const best = res.best;
    const matches = best && best.move.from === exp.from && best.move.to === exp.to;
    if (matches && (res.status === 'high' || best.minRatio >= 0.6)) {
      this.ref = f;
      if (this.prefs.speak && 'speechSynthesis' in window) speechSynthesis.cancel();
      this.finishReplicate();
      return;
    }
    if (res.status === 'high' && best) {
      this.status = { kind: 'bad', text: `That looks like ${best.move.san}, but ${this.bot.name} played ${exp.san}. Move the pieces so the board matches the screen.` };
    } else {
      this.status = { kind: 'warn', text: `Not sure that matches ${exp.san}. Check the board, then tap “Done” if it's right.` };
    }
    this.renderStatus();
  }

  askPromotion(color) {
    return new Promise((resolve) => {
      const names = { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' };
      const glyph = color === 'w' ? { q: '♕', r: '♖', b: '♗', n: '♘' } : { q: '♛', r: '♜', b: '♝', n: '♞' };
      modal(`<h2>Promote to…</h2><div class="promo-pick">${Object.keys(names).map((k) => `<button class="btn" data-p="${k}"><span>${glyph[k]}</span>${names[k]}</button>`).join('')}</div>`, {
        dismissable: false,
        onOpen: (card, close) => card.addEventListener('click', (e) => {
          const p = e.target.closest('[data-p]')?.dataset.p;
          if (p) { close(); resolve(p); }
        }),
      });
    });
  }

  // --- calibration ---
  openCalibration() {
    const feed = this.feed;
    // start from the current corners, or the ones saved for this shape of picture (set once the camera is live)
    let points = feed.corners ? feed.corners.slice() : [];
    let rot = this.rot;
    let detected = null;
    let drag = -1;
    const closeFn = modal(`
      <h2>📐 Set up the camera</h2>
      <ol class="cam-steps">
        <li>Set up your board in the <b>starting position</b>.</li>
        <li>Point the camera at it so the whole board is in view and hold it steady (a stand or a stack of books works well). Looking down from above, or from behind one side, both work.</li>
        <li>Tap the <b>4 corners of the playing area</b> (where the squares meet the border). Drag a dot to fine-tune it.</li>
      </ol>
      <div class="cam-calib">
        <div class="cam-stage"><div class="cam-wait muted">Starting camera…</div><div class="cam-pair hidden"></div><canvas class="cam-tap"></canvas></div>
      </div>
      <div class="cam-calib-msg muted small"></div>
      <div class="row gap wrap cam-calib-tools">
        <select class="input cam-select" aria-label="Camera"></select>
        <button class="btn ghost" data-c="reset">⟲ Reset corners</button>
        <button class="btn ghost" data-c="rotate" title="Turn the board labels if White's side is wrong">↻ Rotate</button>
      </div>
      <div class="row end gap"><button class="btn ghost" data-c="cancel">Cancel</button><button class="btn primary big" data-c="go" disabled>Start game</button></div>
    `, {
      wide: true,
      dismissable: false,
      onOpen: (card, close) => {
        const stage = card.querySelector('.cam-stage');
        const canvas = card.querySelector('.cam-tap');
        const msg = card.querySelector('.cam-calib-msg');
        const go = card.querySelector('[data-c=go]');
        const select = card.querySelector('.cam-select');
        stage.insertBefore(feed.video, canvas);
        feed.video.play().catch(() => {});

        const ordered = () => (points.length === 4 ? orderCorners(points) : null);
        const redraw = () => {
          const corners = ordered();
          drawOverlay(canvas, { points, corners, rot, labels: !!corners });
          go.disabled = !corners;
        };
        const analyse = async () => {
          const corners = ordered();
          if (!corners) { msg.textContent = `Tap corner ${points.length + 1} of 4.`; redraw(); return; }
          if (!isGoodQuad(corners, 0.04)) { msg.textContent = 'Those corners don\'t make a board shape — tap Reset and try again.'; go.disabled = true; drawOverlay(canvas, { points }); return; }
          feed.setCorners(corners);
          const frames = [];
          for (let i = 0; i < 4; i++) { const f = feed.features(); if (f) frames.push(f); await wait(60); }
          if (!frames.length) return;
          if (this.view.moves.length) {
            // mid-game the pieces aren't in the starting position, so keep the known orientation
            msg.innerHTML = 'Check the <b>a1</b> and <b>h8</b> labels sit on the right squares; tap <b>Rotate</b> if not.';
            redraw();
            return;
          }
          detected = detectOrientation(averageFeatures(frames));
          rot = detected.rot;
          msg.innerHTML = detected.axisConfidence < 0.15
            ? '⚠️ Couldn\'t clearly see the starting position. Check the corners and that all 32 pieces are on their squares.'
            : `Found White's side. <b>a1</b> should be on White's left. If the labels are wrong, tap <b>Rotate</b>.`;
          redraw();
        };

        this._calibTurned = () => {
          points = [];
          detected = null;
          feed.setCorners(null);
          msg.innerHTML = '⚠️ The camera picture turned (did the phone rotate?). Lock its rotation, then tap the 4 corners again.';
          redraw();
        };

        const toNorm = (e) => {
          const r = canvas.getBoundingClientRect();
          return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
        };
        canvas.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          const p = toNorm(e);
          const r = canvas.getBoundingClientRect();
          drag = points.findIndex(([x, y]) => Math.hypot((x - p[0]) * r.width, (y - p[1]) * r.height) < 22);
          if (drag >= 0) { canvas.setPointerCapture(e.pointerId); return; }
          if (points.length < 4) { points.push(p); analyse(); }
        });
        canvas.addEventListener('pointermove', (e) => {
          if (drag < 0) return;
          points[drag] = toNorm(e);
          drawOverlay(canvas, { points, corners: ordered(), rot, labels: false });
        });
        canvas.addEventListener('pointerup', () => { if (drag >= 0) { drag = -1; analyse(); } });

        card.addEventListener('click', async (e) => {
          const c = e.target.closest('[data-c]')?.dataset.c;
          if (c === 'reset') { points = []; detected = null; feed.setCorners(null); analyse(); }
          else if (c === 'rotate') { rot = (rot + 1) % 4; redraw(); }
          else if (c === 'cancel') {
            this.onPhoneChange = null;
            this._calibTurned = null;
            close();
            if (!this.model) { this.destroy(); location.hash = '#/home'; }
            else this.mountPreview();
          } else if (c === 'go') {
            const corners = ordered();
            if (!corners) return;
            go.disabled = true;
            feed.setCorners(corners);
            await wait(300);
            this._calibTurned = null;
            await this.finishCalibration(corners, rot);
            this.onPhoneChange = null;
            close();
          }
        });
        select.addEventListener('change', async () => {
          if (select.value === 'phone') { this.source = 'phone'; feed.stop(); startPhoneCam(); return; }
          const wasPhone = this.source === 'phone';
          this.source = 'device';
          this.closePhone();
          try { await feed.start(select.value); feed.video.play().catch(() => {}); this.prefs.deviceId = select.value; savePrefs(this.prefs); }
          catch (err) { toast('Could not open that camera'); }
          if (wasPhone) { savePrefs({ ...this.prefs, source: 'device' }); goLive(); }
          setTimeout(analyse, 400);
        });

        const pair = card.querySelector('.cam-pair');
        const fillSelect = async () => {
          const cams = deviceCameraProblem() ? [] : await CameraFeed.listCameras();
          const usingPhone = this.source === 'phone';
          select.innerHTML = cams.filter((d) => d.deviceId).map((d, i) => `<option value="${esc(d.deviceId)}" ${!usingPhone && d.deviceId === feed.deviceId ? 'selected' : ''}>${esc(d.label || `Camera ${i + 1}`)}</option>`).join('')
            + (phoneLinkSupported() ? `<option value="phone" ${usingPhone ? 'selected' : ''}>📱 Phone camera</option>` : '');
          select.classList.toggle('hidden', select.options.length < 2);
        };
        const goLive = () => {
          if (!points.length && !feed.corners) {
            const saved = this.prefs.cornerSets && this.prefs.cornerSets[shapeOf([feed.canvas.width, feed.canvas.height])];
            if (saved) points = saved.map((p) => p.slice());
          }
          stage.classList.add('live');
          stage.classList.remove('pairing');
          pair.classList.add('hidden');
          fillSelect();
          requestAnimationFrame(() => analyse());
        };
        const startPhoneCam = () => {
          stage.classList.remove('live');
          stage.classList.add('pairing');
          pair.classList.remove('hidden');
          const host = this.startPhone();
          const url = phoneUrl(host.code);
          const site = url.split('#')[0].replace(/^https?:\/\//, '').replace(/\/$/, '');
          pair.innerHTML = `
            <div class="cam-qr">${qrSvg(url)}</div>
            <div class="cam-pair-text">
              <b>Scan this with your phone's camera</b>
              <ol>
                <li>Scan the code. Or on your phone open <b>${esc(site)}</b>, go to Real Board, tap “Use this phone as the camera” and type <b class="cam-code">${esc(host.code)}</b>.</li>
                <li>Allow the camera on your phone.</li>
                <li>Stand the phone where it sees the whole board. Its picture appears here, and you tap the corners on this screen.</li>
              </ol>
              <div class="cam-pair-state muted small"></div>
            </div>`;
          const stateEl = pair.querySelector('.cam-pair-state');
          this.onPhoneChange = () => {
            if (feed.running && feed.remote && !stage.classList.contains('live')) { goLive(); toast('Phone camera connected'); }
            const s = this.phoneState;
            stateEl.textContent = {
              waiting: 'Waiting for your phone…',
              connecting: 'Phone found, connecting…',
              connected: 'Connected',
              lost: "Couldn't connect to the phone. Keep the camera page open on it; it keeps trying. Both devices on the same Wi-Fi works best.",
              'relay-down': "Can't reach the pairing service. Check this computer's internet connection.",
            }[s] || 'Waiting for your phone…';
            if (stage.classList.contains('live') && s === 'lost') msg.textContent = '⚠️ Lost the phone camera. Keep the camera page open on your phone; it reconnects by itself.';
          };
          this.onPhoneChange();
          fillSelect();
        };

        const startCam = async () => {
          if (this.source === 'phone') {
            if (feed.running && feed.remote) goLive();
            else startPhoneCam();
            return;
          }
          try {
            if (!feed.running) await feed.start(this.prefs.deviceId).catch(() => feed.start());
          } catch (err) {
            const wait = stage.querySelector('.cam-wait');
            wait.textContent = err && err.name === 'NotAllowedError'
              ? 'Camera access was blocked. Allow the camera for this site in your browser settings, then try again.'
              : 'No camera could be opened. ' + (err && err.message ? err.message : '');
            if (inFrame()) wait.insertAdjacentHTML('beforeend', `<br><br>CammyChess is running inside another page, which may block cameras. ${openInTabHtml()}`);
            if (phoneLinkSupported()) {
              wait.insertAdjacentHTML('beforeend', '<br><br><button class="btn primary" data-use-phone>📱 Use my phone instead</button>');
              wait.querySelector('[data-use-phone]').onclick = () => { this.source = 'phone'; startPhoneCam(); };
            }
            return;
          }
          goLive();
        };
        new ResizeObserver(() => redraw()).observe(canvas);
        startCam();
      },
    });
    this._closeCalibration = closeFn;
  }

  async finishCalibration(corners, rot) {
    const frames = [];
    for (let i = 0; i < 6; i++) { const f = this.feed.features(); if (f) frames.push(f); await wait(70); }
    if (!frames.length) { toast('Camera not ready'); return; }
    const f = averageFeatures(frames);
    this.rot = rot;
    this.saveCorners(corners, false);
    this.prefs.rot = rot;
    savePrefs(this.prefs);
    clearTimeout(this._turnTimer);
    this.cameraOff = null;
    this.cornerSets = { [shapeOf([this.feed.canvas.width, this.feed.canvas.height])]: corners };
    const firstTime = !this.model;
    const c = this.view.chess;
    // the real board is in the position on screen (the start, or the current game when recalibrating)
    this.model = learnModel(f, rot, (sq) => { const p = c.get(sq); return p ? p.color : 'e'; }, this.model);
    this.ref = f;
    this.mountPreview();
    if (firstTime || this.phase === 'calibrate' || this.phase === 'sync') {
      this.phase = c.turn === this.human ? 'human' : 'thinking';
      this.status = null;
      this.renderStatus();
      this.renderActions();
      this.resumeBot();
    } else {
      this.renderStatus();
    }
  }

  mountPreview() {
    const box = this.view.panel.querySelector('.cam-preview');
    if (!box || this.over) return;
    // the grid canvas sits in a frame exactly the size of the picture, so it lines up whatever the picture's shape
    const frame = box.querySelector('.cam-frame');
    frame.insertBefore(this.feed.video, frame.firstChild);
    this.feed.video.play().catch(() => {});
    box.classList.toggle('hidden', !this.feed.running);
  }

  // --- panel ---
  renderPanel() {
    const p = this.view.panel;
    p.innerHTML = `
      <div class="panel-head">
        <div class="panel-title">📷 ${this.bot.emoji} vs ${esc(this.bot.name)} <small>(${this.bot.elo})</small></div>
        <div class="panel-sub">Board Cam · ${this.rated ? 'Rated' : 'Unrated'}</div>
        <div class="opening-name muted small"></div>
      </div>
      <div class="cam-status"></div>
      <div class="cam-preview hidden"><div class="cam-frame"><canvas></canvas></div><span class="cam-motion">✋ moving</span></div>
      <div class="cam-tools row gap">
        <button class="btn sm" data-a="resync" title="The real board matches the screen: use it as the reference">✓ Board matches</button>
        <button class="btn sm ghost" data-a="scan" title="Read the board again now">🔄 Scan</button>
        <button class="btn sm ghost" data-a="calibrate" title="Tap the corners again">📐</button>
      </div>
      <div class="bot-chat"></div>
      <div class="movelist"></div>
      <div class="panel-actions"></div>
      <details class="cam-settings"><summary>Camera settings</summary>
        <label class="setting"><span>Sensitivity<small>Raise it if moves are missed; lower it if shadows count as moves</small></span><input type="range" min="1" max="10" step="1" value="${this.prefs.sens}" data-pref="sens"></label>
        <label class="setting"><span>Read the bot's moves aloud</span><span class="switch"><input type="checkbox" data-pref="speak" ${this.prefs.speak ? 'checked' : ''}><span></span></span></label>
        <label class="setting"><span>Show grid on the camera view</span><span class="switch"><input type="checkbox" data-pref="overlay" ${this.prefs.overlay ? 'checked' : ''}><span></span></span></label>
      </details>`;
    this.view.setMoveListEl(p.querySelector('.movelist'));
    if (this.chat.length) this.say(this.chat.pop());
    this.updateOpening();
    p.querySelector('.cam-tools').addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a) this.action(a);
    });
    p.querySelector('.cam-status').addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a) { this.action(a); return; }
      const i = e.target.closest('[data-choice]')?.dataset.choice;
      if (i !== undefined && this.choices) {
        const ch = this.choices;
        if (i === 'none') { this.choices = null; this.status = { kind: 'warn', text: 'Drag your move on the screen board, or fix the real board and wait for it to be read again.' }; this.renderStatus(); return; }
        this.acceptHumanMove(ch.list[+i], ch.features);
      }
    });
    p.querySelector('.cam-settings').addEventListener('change', (e) => {
      const k = e.target.dataset.pref;
      if (!k) return;
      this.prefs[k] = e.target.type === 'checkbox' ? e.target.checked : parseInt(e.target.value, 10);
      savePrefs(this.prefs);
      if (k === 'sens') this.feed.motionBase = Math.max(6, this.base * 0.65);
      if (k === 'overlay' && !this.prefs.overlay) { const cv = p.querySelector('.cam-preview canvas'); if (cv) sizeCanvas(cv); }
      if (k === 'speak' && !this.prefs.speak && 'speechSynthesis' in window) speechSynthesis.cancel();
    });
    if (this.feed.running && this.phase !== 'calibrate') this.mountPreview();
    this.renderStatus();
    this.renderActions();
  }

  renderStatus() {
    const el = this.view.panel.querySelector('.cam-status');
    if (!el) return;
    const tools = this.view.panel.querySelector('.cam-tools');
    if (tools) tools.classList.toggle('hidden', this.over || this.phase === 'calibrate');
    let html;
    if (this.over) {
      html = `<div class="cs-main">🏁 Game over</div><div class="cs-sub">Open <b>Game Review</b> below to go through it move by move.</div>`;
      this.view.panel.querySelector('.cam-preview')?.classList.add('hidden');
    } else if (this.phase === 'calibrate') {
      html = `<div class="cs-main">📐 Camera setup</div><div class="cs-sub">Follow the steps to point the camera at your board.</div><button class="btn sm" data-a="calibrate">Open camera setup</button>`;
    } else if (this.phase === 'thinking') {
      html = `<div class="cs-main">🤔 ${esc(this.bot.name)} is thinking…</div><div class="cs-sub">Keep your hands off the board for a moment.</div>`;
    } else if (this.phase === 'replicate') {
      const m = this.expected;
      html = `<div class="cs-main">${this.bot.emoji} ${esc(this.bot.name)} plays <b class="cs-move">${esc(m.san)}</b></div>
        <div class="cs-sub">Make this move on your board: <b>${m.from} → ${m.to}</b>${m.flags & 16 ? ' (and the rook h → f)' : m.flags & 32 ? ' (and the rook a → d)' : ''}${m.captured ? ', removing the captured piece' : ''}${m.promotion ? `, promoting to a ${{ q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[m.promotion]}` : ''}.</div>
        <button class="btn sm primary" data-a="done">✓ Done</button>`;
    } else if (this.phase === 'sync') {
      html = `<div class="cs-main">↺ Match the board</div><div class="cs-sub">${esc(this.status ? this.status.text : '')}</div><button class="btn sm primary" data-a="resync">✓ Board matches</button>`;
    } else {
      html = `<div class="cs-main">♟ Your move</div><div class="cs-sub">Make your move on the real board. It's read once your hand is out of the way.</div>`;
    }
    if (!this.over && this.status && this.phase !== 'sync') {
      html += `<div class="cs-alert ${this.status.kind}">${esc(this.status.text)}</div>`;
    }
    if (!this.over && this.cameraOff && this.phase !== 'calibrate') {
      // shown until the board is found again, whatever else happens meanwhile
      html += this.cameraOff === 'lost'
        ? `<div class="cs-alert bad">The camera picture turned and the board isn't where it was. Turn the phone back the way it was, or set the corners again.</div><button class="btn sm primary" data-a="calibrate">📐 Set corners again</button>`
        : '<div class="cs-alert warn">The camera picture turned (did the phone rotate?). Finding the board again…</div>';
    }
    if (!this.over && this.choices && this.phase === 'human') {
      html += `<div class="cs-choices">${this.choices.list.map((c, i) => `<button class="btn sm" data-choice="${i}">${esc(c.move.san)}</button>`).join('')}<button class="btn sm ghost" data-choice="none">Something else</button></div>`;
    }
    el.className = 'cam-status' + (this.phase === 'replicate' && !this.over ? ' bot' : '');
    el.innerHTML = html;
    const marks = {};
    if (this.choices && this.phase === 'human') for (const s of this.choices.list[0].squares) marks[s] = 'y';
    if (this.phase === 'human' || this.phase === 'replicate') this.view.board.setMarks(marks);
  }
}
