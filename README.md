# CammyChess

A full chess platform that runs in your browser: play bots or friends, play online, solve puzzles, analyse positions and get a coach-style review of every game. Everything is original (rules engine, AI, artwork, design) and it has **no runtime dependencies** except the tiny `ws` package for the online server.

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

## Running it

Requires Node 18+.

```bash
npm install
npm start
```

Then open http://localhost:8080. Set `PORT` to change the port.

### Static hosting (no online play)

Everything except online multiplayer is a static site, so you can host the repo on GitHub Pages, Netlify and so on. It has to be served over HTTP, because opening `index.html` as a file won't load the engine worker. For a quick local test you can run `python3 -m http.server`.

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
server/server.js              static server + WebSocket game server
tools/build-puzzles.mjs       engine-verified puzzle builder
test/                         node:test suite
```
