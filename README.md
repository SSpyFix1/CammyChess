# CammyChess

A full chess platform that runs in your browser: play bots or friends, play online, solve puzzles, analyse positions and get a coach-style review of every game. Everything is original (rules engine, AI, artwork, design) and it has **no build step**; the only third-party code is PeerJS (vendored, for peer-to-peer play) and the `ws` package for the optional Node server.

## Features

| Area | What you get |
|---|---|
| **Play vs computer** | 8 bots from ~400 to ~2500 (Pip → Titan) with their own personalities, choice of colour, 9 time controls, hints, takebacks, draw offers, bot chat, rating vs bots |
| **Play a friend** | Pass-and-play on one device with clocks and auto-flip |
| **Play online** | Quick pairing by time control, open-challenge lobby, private invite links, server-validated moves, server clocks with increment, chat, draw offers, resign/abort, rematch (colours swap), reconnect within 30 s, online Elo |
| **Puzzles** | Rated puzzles (Elo for you and the puzzle), hints, show solution, streaks, puzzle themes (mates, forks, pins, skewers…). Every solution was checked by the engine (`tools/build-puzzles.mjs`) |
| **Daily Puzzle** | A new puzzle every day |
| **Puzzle Rush** | 3 minutes, 3 strikes, rising difficulty, personal best |
| **Analysis board** | Live engine evaluation + best line + arrow, eval bar, click the line to play it, FEN/PGN import (paste or file), PGN/FEN export, board editor, "play from here" |
| **Game Review** | Each move classified as brilliant / great / best / excellent / good / book / inaccuracy / mistake / miss / blunder; accuracy per player; evaluation graph; key-moment navigation; best-move arrows; coach summary |
| **Openings** | Explorer with 100+ named openings (ECO codes), shown live during games |
| **Profile** | Ratings with history sparklines, W/D/L stats, full game archive (review, analyse, download PGN), avatar and name, backup/restore, export all games |
| **Settings** | 8 board themes, 2 piece sets, legal-move dots, coordinates, auto-queen, animation speed, sound, eval bar, resign confirmation |
| **Board** | Drag-and-drop or click-to-move, promotion picker, animations, right-click arrows and square highlights, keyboard navigation (← → ↑ ↓, F to flip), mobile-friendly |

Your profile, games and settings live in `localStorage` in your browser.

## Host it and play with friends

CammyChess is a static site (plain HTML/CSS/JS, **no build step**), so any static host works.
On a static host, **online play with friends runs peer-to-peer**: "Challenge a friend" gives you an
invite link; when your friend opens it, their browser connects straight to yours over WebRTC and your
browser acts as the game server (moves are still validated, clocks, chat, draw offers, rematch all work).
Keep your tab open while you play. Quick pairing and the open-challenge lobby need the Node server (below).

### Netlify
1. Sign in at [app.netlify.com](https://app.netlify.com) with GitHub → **Add new site → Import an existing project**.
2. Pick this repository and the branch to deploy. Settings are read from `netlify.toml` (no build command, publish `.`).
3. Click **Deploy**. Share your `https://<name>.netlify.app` link.

### Vercel
1. Sign in at [vercel.com/new](https://vercel.com/new) with GitHub and import this repository.
2. Framework preset **Other**, no build command, output directory `.` (already set in `vercel.json`).
3. Click **Deploy**. Share your `https://<name>.vercel.app` link.

### Cloudflare Pages
1. In the Cloudflare dashboard go to **Workers & Pages → Create → Pages → Connect to Git** and pick this repository.
2. Framework preset **None**, build command empty, build output directory `/`.
3. Click **Save and Deploy**. Share your `https://<name>.pages.dev` link.

All three redeploy automatically on every push to the branch you picked.

> Peer-to-peer signaling uses the free public PeerJS server (`0.peerjs.com`) by default. Connections that
> can't go direct fall back to PeerJS's public TURN relay. To use your own signaling server, set
> `localStorage['cammychess.peer'] = '{"host":"…","port":443,"path":"/","secure":true}'`.

### Full server (lobby + quick pairing + online ratings)

Requires Node 18+.

```bash
npm install
npm start
```

Then open http://localhost:8080 (set `PORT` to change it). To host it, use any Node host that supports
WebSockets: `render.yaml` sets up a free [Render](https://render.com) web service (New → Blueprint), and the
`Dockerfile` works on Fly.io, Railway and similar. When the site is served by this server, online play uses
it automatically; elsewhere it falls back to peer-to-peer.

For a quick local test of the static site only: `python3 -m http.server`. It has to be served over HTTP,
because opening `index.html` as a file won't load the engine worker.

## Tests

```bash
npm test
```

The tests cover move generation (perft on 5 standard positions), SAN/PGN round trips, draw rules, opening lines and puzzle solutions.

To regenerate the puzzle set after editing the candidates:

```bash
node tools/build-puzzles.mjs
```

## Project layout

```
index.html, css/style.css     app shell and design
js/chess.js                   rules: move generation, SAN, FEN, PGN, draw detection
js/engine.js                  AI: alpha-beta, quiescence, null-move, LMR, evaluation, bots
js/engine-worker.js           runs the engine off the main thread
js/board.js                   interactive board component
js/game-view.js               board + player bars + clocks + move list
js/modes/                     play, puzzles, analysis, review, online
js/app.js                     routing, home, profile, settings, openings
js/net/hub.js                 online game hub (matchmaking, clocks, validation), shared by server and P2P
js/net/p2p.js                 serverless peer-to-peer transport (WebRTC via PeerJS)
server/server.js              static server + WebSocket game server
tools/build-puzzles.mjs       engine-verified puzzle builder
test/                         node:test suite
```
