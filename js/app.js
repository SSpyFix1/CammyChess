// CammyChess app shell: routing, home dashboard, profile, settings, openings.
import { Chess } from './chess.js';
import { GameView, esc } from './game-view.js';
import { Engine } from './engine-client.js';
import { pieceUrl } from './pieces.js';
import { BOTS } from './engine.js';
import { OPENINGS } from './openings.js';
import { getProfile, settings, setSetting, save, onChange, resetAll, exportData, importData, getGame } from './storage.js';
import { openPlaySetup, PlayController } from './modes/play.js';
import { PuzzleController, dailyPuzzle, openPuzzleThemes, themeName } from './modes/puzzles.js';
import { AnalysisController } from './modes/analysis.js';
import { ReviewController } from './modes/review.js';
import { OnlineController } from './modes/online.js';
import { CameraController, openCameraSetup } from './modes/camera.js';
import { openPhoneCam, closePhoneCam } from './modes/phonecam.js';
import { modal, toast, confirmDialog, download, closeModal } from './ui.js';

const BOARD_THEMES = [
  ['walnut', 'Walnut'], ['ocean', 'Ocean'], ['slate', 'Slate'], ['meadow', 'Meadow'],
  ['rose', 'Rose'], ['marble', 'Marble'], ['midnight', 'Midnight'], ['sunset', 'Sunset'],
];
const AVATARS = ['♞', '♛', '♜', '♝', '♚', '🦊', '🐼', '🦉', '🐙', '🦁', '🐸', '🐧', '🚀', '🔥', '🌙', '🍀'];

const app = {
  view: null,
  engine: null,
  reviewEngine: null,
  current: 'home',

  go(name) {
    this.current = name;
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.route === this.activeRoute));
    document.body.classList.remove('nav-open');
    window.scrollTo(0, 0);
  },

  openPlaySetup(preset) { openPlaySetup(this, preset); },
  openReview(record) { this.setRoute('review'); new ReviewController(this, record).start(); },
  openAnalysis(opts) { this.setRoute('analysis'); new AnalysisController(this, opts).start(); },

  setRoute(r, hash = r) {
    this.activeRoute = r;
    if (location.hash !== '#/' + hash) history.replaceState(null, '', '#/' + hash);
  },
};

// ---------- routing ----------
function route(r, arg) {
  app.setRoute(r, arg ? `${r}/${arg}` : r);
  if (r !== 'phonecam') closePhoneCam();
  switch (r) {
    case 'phonecam': closeModal(); openPhoneCam(arg); break;
    case 'play':
      if (!(app.view.ctrl instanceof PlayController) || app.view.ctrl.over) {
        app.view.setController(null);
        app.view.reset(new Chess());
        app.view.setPlayers({ name: 'Opponent', avatar: '❔' }, { name: getProfile().name, avatar: getProfile().avatar });
        app.view.panel.innerHTML = '<div class="panel-head"><div class="panel-title">♟ Play</div></div><div class="center-box"><button class="btn primary big" data-new>New game</button></div>';
        app.view.panel.querySelector('[data-new]').onclick = () => openPlaySetup(app);
        app.go('game');
        openPlaySetup(app);
      } else app.go('game');
      break;
    case 'camera':
      if (!(app.view.ctrl instanceof CameraController) || app.view.ctrl.over) {
        app.view.setController(null);
        app.view.reset(new Chess());
        app.view.setPlayers({ name: 'Bot', avatar: '🤖' }, { name: getProfile().name, avatar: getProfile().avatar });
        app.view.panel.innerHTML = '<div class="panel-head"><div class="panel-title">📷 Board Cam</div></div><div class="center-box"><p class="muted small">Play a bot on your real chessboard using your camera.</p><button class="btn primary big" data-new>New game</button></div>';
        app.view.panel.querySelector('[data-new]').onclick = () => openCameraSetup(app);
        app.go('game');
        openCameraSetup(app);
      } else app.go('game');
      break;
    case 'friend': app.go('game'); openPlaySetup(app, { opponent: 'local' }); app.activeRoute = 'play'; break;
    case 'online': new OnlineController(app, { join: arg || null }).start(); break;
    case 'puzzles': new PuzzleController(app, { kind: 'rated' }).start(); break;
    case 'daily': new PuzzleController(app, { kind: 'daily', puzzle: dailyPuzzle() }).start(); break;
    case 'rush': startRush(); break;
    case 'analysis': new AnalysisController(app, arg ? { fen: decodeURIComponent(arg).replace(/_/g, ' ') } : {}).start(); break;
    case 'openings': renderOpenings(); app.go('openings'); break;
    case 'profile': renderProfile(); app.go('profile'); break;
    case 'settings': renderSettings(); app.go('settings'); break;
    default: app.setRoute('home'); renderHome(); app.go('home');
  }
}

function startRush() {
  const best = getProfile().rushBest || 0;
  modal(`<div class="result-modal"><h2>⚡ Puzzle Rush</h2><p>Solve as many puzzles as you can in <b>3 minutes</b>. Puzzles get harder as you go. Three mistakes and you're out!</p><p class="muted">Personal best: ${best}</p><button class="btn primary big" data-go>Start</button></div>`, {
    onOpen: (card, close) => card.querySelector('[data-go]').onclick = () => { close(); new PuzzleController(app, { kind: 'rush' }).start(); },
  });
}

function fromHash() {
  const [r, arg] = location.hash.replace(/^#\/?/, '').split('/');
  route(r || 'home', arg);
}

// ---------- mini board ----------
function miniBoard(fen, flip = false) {
  const c = new Chess(fen);
  const rows = c.boardArray();
  const set = settings().pieceSet;
  let html = '';
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const rr = flip ? 7 - r : r, ff = flip ? 7 - f : f;
      const p = rows[rr][ff];
      html += `<div class="mb-sq ${(r + f) % 2 ? 'dark' : 'light'}" ${p ? `style="background-image:url('${pieceUrl(p.color, p.type, set)}')"` : ''}></div>`;
    }
  }
  return `<div class="mini-board">${html}</div>`;
}

function resultFor(g) {
  if (!g.humanColor) return { cls: 'neutral', text: g.result.replace('1/2-1/2', '½-½') };
  if (g.result === '1/2-1/2') return { cls: 'draw', text: 'Draw' };
  const won = (g.result === '1-0') === (g.humanColor === 'w');
  return { cls: won ? 'win' : 'loss', text: won ? 'Won' : 'Lost' };
}

function stats() {
  const p = getProfile();
  const s = { total: 0, w: 0, l: 0, d: 0 };
  for (const g of p.games) {
    if (!g.humanColor) continue;
    s.total++;
    const r = resultFor(g).cls;
    if (r === 'win') s.w++; else if (r === 'loss') s.l++; else s.d++;
  }
  return s;
}

function gameRow(g) {
  const r = resultFor(g);
  const opp = g.humanColor ? (g.humanColor === 'w' ? g.black : g.white) : `${g.white} vs ${g.black}`;
  const icon = { bot: '🤖', local: '👥', online: '🌐', camera: '📷' }[g.mode] || '♟';
  return `<div class="game-row">
    <span class="gr-icon" title="${esc(g.mode)}">${icon}</span>
    <span class="gr-opp">${esc(opp)}<small>${esc(g.opening || '')}</small></span>
    <span class="gr-res ${r.cls}">${r.text}${g.ratingDelta != null ? ` <small>${g.ratingDelta >= 0 ? '+' : ''}${g.ratingDelta}</small>` : ''}</span>
    <span class="gr-meta">${Math.ceil((g.plies || 0) / 2)} moves<small>${new Date(g.date).toLocaleDateString()}</small></span>
    <span class="gr-actions"><button class="btn sm" data-review="${g.id}">⭐ Review</button><button class="btn sm ghost" data-analyze="${g.id}" title="Analyze">🔍</button><button class="btn sm ghost" data-pgn="${g.id}" title="Download PGN">⬇</button></span>
  </div>`;
}

function wireGameRows(root) {
  root.addEventListener('click', (e) => {
    const t = e.target.closest('[data-review],[data-analyze],[data-pgn]');
    if (!t) return;
    const g = getGame(t.dataset.review || t.dataset.analyze || t.dataset.pgn);
    if (!g) return;
    if (t.dataset.review) app.openReview(g);
    else if (t.dataset.analyze) app.openAnalysis({ pgn: g.pgn });
    else download(`cammychess-${g.id}.pgn`, g.pgn);
  });
}

// ---------- home ----------
function renderHome() {
  const p = getProfile();
  const s = stats();
  const dp = dailyPuzzle();
  const el = document.getElementById('view-home');
  el.innerHTML = `
    <div class="home">
      <header class="hero">
        <div>
          <h1>Welcome back, ${esc(p.name)} ${esc(p.avatar)}</h1>
          <p class="muted">Play, solve and improve — right in your browser.</p>
        </div>
        <div class="hero-stats">
          <div><b>${p.ratings.bot}</b><small>vs Bots</small></div>
          <div><b>${p.ratings.puzzle}</b><small>Puzzles</small></div>
          <div><b>${p.rushBest || 0}</b><small>Rush best</small></div>
          <div><b>${s.w}/${s.d}/${s.l}</b><small>W/D/L</small></div>
        </div>
      </header>
      <div class="tiles">
        <button class="tile big accent" data-go="play"><span class="tile-ico">🤖</span><b>Play Computer</b><small>8 bots from 400 to 2500</small></button>
        <button class="tile big" data-go="camera"><span class="tile-ico">📷</span><b>Play on a Real Board</b><small>Your camera reads your moves; the bot shows its reply</small></button>
        <button class="tile big" data-go="online"><span class="tile-ico">🌐</span><b>Play Online</b><small>Quick pairing &amp; invite links</small></button>
        <button class="tile" data-go="friend"><span class="tile-ico">👥</span><b>Play a Friend</b><small>Pass &amp; play</small></button>
        <button class="tile" data-go="puzzles"><span class="tile-ico">🧩</span><b>Puzzles</b><small>Rated tactics</small></button>
        <button class="tile" data-go="rush"><span class="tile-ico">⚡</span><b>Puzzle Rush</b><small>3 minutes, 3 strikes</small></button>
        <button class="tile" data-go="analysis"><span class="tile-ico">🔍</span><b>Analysis</b><small>Engine &amp; board editor</small></button>
        <button class="tile" data-go="openings"><span class="tile-ico">📖</span><b>Openings</b><small>Explore ${OPENINGS.length} lines</small></button>
        <button class="tile" data-go="themes"><span class="tile-ico">🎯</span><b>Puzzle Themes</b><small>Practice a pattern</small></button>
      </div>
      <div class="home-grid">
        <section class="card daily">
          <h3>📅 Daily Puzzle</h3>
          <div class="daily-body">${miniBoard(dp.fen, dp.fen.split(' ')[1] === 'b')}
            <div><p><b>${dp.fen.split(' ')[1] === 'w' ? 'White' : 'Black'} to move</b></p><p class="muted small">${dp.themes.map(themeName).map(esc).join(' · ')}</p><p class="muted small">Rating ${dp.rating}</p>
            ${p.puzzlesSolved[dp.id] ? '<p class="ok">✓ Solved</p>' : ''}<button class="btn primary" data-go="daily">Solve</button></div>
          </div>
        </section>
        <section class="card">
          <h3>🤖 Bots</h3>
          <div class="bot-strip">${BOTS.map((b) => `<button class="bot-chip" data-bot="${b.id}" title="${esc(b.bio)}"><span>${b.emoji}</span><b>${esc(b.name)}</b><small>${b.elo}</small></button>`).join('')}</div>
        </section>
        <section class="card wide">
          <div class="row between"><h3>🕘 Recent games</h3><button class="btn sm ghost" data-go="profile">All games →</button></div>
          <div class="game-list">${p.games.slice(0, 6).map(gameRow).join('') || '<p class="muted">No games yet — start one above!</p>'}</div>
        </section>
      </div>
    </div>`;
  el.onclick = (e) => {
    const go = e.target.closest('[data-go]')?.dataset.go;
    if (go === 'themes') { openPuzzleThemes(app); return; }
    if (go) { route(go); return; }
    const bot = e.target.closest('[data-bot]')?.dataset.bot;
    if (bot) { route('play'); openPlaySetup(app, { opponent: 'bot', botId: bot }); }
  };
  if (!el._wired) { el._wired = true; wireGameRows(el); }
}

// ---------- profile ----------
function sparkline(points) {
  if (!points || points.length < 2) return '<div class="muted small">Play some games to see your progress</div>';
  const vals = points.map((p) => p[1]);
  const min = Math.min(...vals) - 10, max = Math.max(...vals) + 10;
  const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * 200).toFixed(1)},${(50 - ((v - min) / (max - min)) * 50).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 200 50" preserveAspectRatio="none"><polyline points="${pts}"/></svg>`;
}

function renderProfile(filter = 'all') {
  const p = getProfile();
  const s = stats();
  const el = document.getElementById('view-profile');
  const games = p.games.filter((g) => filter === 'all' || g.mode === filter);
  el.innerHTML = `
    <div class="page">
      <header class="profile-head card">
        <button class="avatar-big" data-a="avatar" title="Change avatar">${esc(p.avatar)}</button>
        <div class="grow">
          <div class="row gap"><input class="input name-input" value="${esc(p.name)}" maxlength="20" aria-label="Display name"><button class="btn sm" data-a="savename">Save</button></div>
          <p class="muted small">Member since ${new Date(p.created).toLocaleDateString()} · ${p.games.length} games · ${Object.keys(p.puzzlesSolved).length} puzzles solved</p>
        </div>
      </header>
      <div class="stat-cards">
        <div class="card stat"><small>Rating vs bots</small><b>${p.ratings.bot}</b>${sparkline(p.ratingHistory.bot)}</div>
        <div class="card stat"><small>Puzzle rating</small><b>${p.ratings.puzzle}</b>${sparkline(p.ratingHistory.puzzle)}</div>
        <div class="card stat"><small>Puzzle Rush best</small><b>${p.rushBest || 0}</b><div class="muted small">Streak: ${p.puzzleStreak || 0}</div></div>
        <div class="card stat"><small>Results</small><b>${s.total ? Math.round((s.w / s.total) * 100) : 0}% wins</b>
          <div class="wdl"><span class="w" style="flex:${s.w || 0.0001}"></span><span class="d" style="flex:${s.d || 0.0001}"></span><span class="l" style="flex:${s.l || 0.0001}"></span></div>
          <div class="muted small">${s.w} won · ${s.d} drawn · ${s.l} lost</div></div>
      </div>
      <section class="card">
        <div class="row between wrap"><h3>Game archive</h3>
          <div class="seg small" data-filter>
            ${['all', 'bot', 'camera', 'online', 'local'].map((f) => `<button data-f="${f}" class="${f === filter ? 'on' : ''}">${{ all: 'All', bot: 'Bots', camera: 'Real board', online: 'Online', local: 'Friends' }[f]}</button>`).join('')}
          </div></div>
        <div class="game-list">${games.map(gameRow).join('') || '<p class="muted">No games here yet.</p>'}</div>
      </section>
      <section class="card">
        <h3>Your data</h3>
        <p class="muted small">Everything is saved in this browser. Back it up or move it to another device.</p>
        <div class="row gap wrap">
          <button class="btn" data-a="export">⬇ Export backup</button>
          <label class="btn file-btn">⬆ Import backup<input type="file" accept=".json" hidden data-a="import"></label>
          <button class="btn" data-a="exportpgn">⬇ All games (PGN)</button>
          <button class="btn danger" data-a="reset">Reset everything</button>
        </div>
      </section>
    </div>`;
  el.onclick = async (e) => {
    const f = e.target.closest('[data-f]')?.dataset.f;
    if (f) { renderProfile(f); return; }
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'savename') {
      const v = el.querySelector('.name-input').value.trim().slice(0, 20);
      if (!v) return toast('Name cannot be empty');
      p.name = v; save(); toast('Name saved');
    } else if (a === 'avatar') {
      modal(`<h2>Choose an avatar</h2><div class="avatar-grid">${AVATARS.map((x) => `<button data-av="${x}">${x}</button>`).join('')}</div>`, {
        onOpen: (card, close) => card.addEventListener('click', (ev) => {
          const av = ev.target.closest('[data-av]')?.dataset.av;
          if (av) { p.avatar = av; save(); close(); renderProfile(filter); }
        }),
      });
    } else if (a === 'export') download('cammychess-backup.json', exportData());
    else if (a === 'exportpgn') download('cammychess-games.pgn', p.games.map((g) => g.pgn).join('\n\n'));
    else if (a === 'reset') {
      if (await confirmDialog('Delete all games, ratings and settings?', 'Delete everything')) { resetAll(); renderProfile(); toast('Profile reset'); }
    }
  };
  el.querySelector('[data-a=import]').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try { importData(await file.text()); toast('Backup restored'); renderProfile(); } catch (err) { toast(err.message); }
  };
  if (!el._wired) { el._wired = true; wireGameRows(el); }
}

// ---------- settings ----------
function renderSettings() {
  const s = settings();
  const el = document.getElementById('view-settings');
  const toggle = (k, label, hint = '') => `<label class="setting"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><span class="switch"><input type="checkbox" data-k="${k}" ${s[k] ? 'checked' : ''}><span></span></span></label>`;
  el.innerHTML = `
    <div class="page narrow">
      <h2>Settings</h2>
      <section class="card">
        <h3>Board</h3>
        <div class="theme-swatches">${BOARD_THEMES.map(([id, name]) => `<button class="swatch ${s.boardTheme === id ? 'on' : ''}" data-theme="${id}"><span class="sw sw-${id}"></span>${name}</button>`).join('')}</div>
        <h3>Pieces</h3>
        <div class="piece-sets">
          ${['geo', 'glyph'].map((ps) => `<button class="pset ${s.pieceSet === ps ? 'on' : ''}" data-set="${ps}">${['k', 'q', 'n'].map((t) => `<img src="${pieceUrl('w', t, ps)}" alt=""><img src="${pieceUrl('b', t, ps)}" alt="">`).join('')}<small>${ps === 'geo' ? 'Cammy' : 'Classic glyphs'}</small></button>`).join('')}
        </div>
      </section>
      <section class="card">
        <h3>Gameplay</h3>
        ${toggle('legal', 'Show legal moves', 'Dots on squares the selected piece can move to')}
        ${toggle('coords', 'Show coordinates')}
        ${toggle('autoQueen', 'Always promote to queen')}
        ${toggle('confirmResign', 'Confirm before resigning')}
        ${toggle('showEvalBar', 'Show evaluation bar', 'In analysis and review')}
        ${toggle('sound', 'Sound effects')}
        <label class="setting"><span>Piece animation</span>
          <select class="input" data-k="anim">${['off', 'fast', 'normal', 'slow'].map((v) => `<option value="${v}" ${s.anim === v ? 'selected' : ''}>${v[0].toUpperCase() + v.slice(1)}</option>`).join('')}</select></label>
      </section>
      <section class="card">
        <h3>Keyboard shortcuts</h3>
        <ul class="shortcuts"><li><kbd>←</kbd><kbd>→</kbd> step through moves</li><li><kbd>↑</kbd><kbd>↓</kbd> first / last move</li><li><kbd>F</kbd> flip board</li><li>Right-click drag: draw arrows (hold <kbd>Shift</kbd>/<kbd>Alt</kbd>/<kbd>Ctrl</kbd> for colours), right-click a square to highlight it</li></ul>
      </section>
    </div>`;
  el.onclick = (e) => {
    const th = e.target.closest('[data-theme]')?.dataset.theme;
    if (th) { setSetting('boardTheme', th); renderSettings(); }
    const ps = e.target.closest('[data-set]')?.dataset.set;
    if (ps) { setSetting('pieceSet', ps); renderSettings(); }
  };
  el.onchange = (e) => {
    const k = e.target.dataset.k;
    if (!k) return;
    setSetting(k, e.target.type === 'checkbox' ? e.target.checked : e.target.value);
  };
}

// ---------- openings ----------
function renderOpenings(q = '') {
  const el = document.getElementById('view-openings');
  if (!el.querySelector('.op-search')) {
    el.innerHTML = `<div class="page"><div class="row between wrap"><h2>📖 Opening Explorer</h2><input class="input op-search" placeholder="Search openings…" aria-label="Search openings"></div><div class="op-list"></div></div>`;
    el.querySelector('.op-search').addEventListener('input', (e) => renderOpenings(e.target.value));
    el.querySelector('.op-list').addEventListener('click', (e) => {
      const line = e.target.closest('[data-line]')?.dataset.line;
      if (!line) return;
      const c = new Chess();
      for (const m of line.split(' ')) c.move(m);
      app.openAnalysis({ pgn: c.pgn() });
    });
  }
  const ql = q.toLowerCase();
  const list = OPENINGS.filter(([eco, name, line]) => !ql || name.toLowerCase().includes(ql) || eco.toLowerCase().includes(ql) || line.toLowerCase().includes(ql))
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  const fmt = (line) => line.split(' ').map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}.${m}` : m)).join(' ');
  el.querySelector('.op-list').innerHTML = list.map(([eco, name, line]) => {
    const c = new Chess();
    for (const m of line.split(' ')) c.move(m);
    return `<button class="op-card" data-line="${esc(line)}">${miniBoard(c.fen())}<div><span class="eco">${eco}</span><b>${esc(name)}</b><small class="mono">${esc(fmt(line))}</small></div></button>`;
  }).join('') || '<p class="muted">No openings match.</p>';
}

// ---------- boot ----------
function boot() {
  app.view = new GameView(document.getElementById('game-root'));
  app.engine = new Engine();
  app.reviewEngine = new Engine();
  document.documentElement.dataset.boardTheme = settings().boardTheme;
  onChange(() => {
    app.view.applySettings();
    app.view.renderPlayers();
    const p = getProfile();
    document.querySelector('.me-name').textContent = p.name;
    document.querySelector('.me-avatar').textContent = p.avatar;
  });
  const p = getProfile();
  document.querySelector('.me-name').textContent = p.name;
  document.querySelector('.me-avatar').textContent = p.avatar;
  document.querySelector('.sidebar').addEventListener('click', (e) => {
    const r = e.target.closest('[data-route]')?.dataset.route;
    if (r) { e.preventDefault(); route(r); }
  });
  document.querySelector('.menu-toggle').addEventListener('click', () => document.body.classList.toggle('nav-open'));
  window.addEventListener('hashchange', () => {
    const [r] = location.hash.replace(/^#\/?/, '').split('/');
    if ((r || 'home') !== app.activeRoute || r === 'phonecam') fromHash();
  });
  fromHash();
}

boot();
