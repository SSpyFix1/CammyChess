# CammyChess

A full chess platform that runs in your browser: play bots or friends, play online, solve puzzles, analyse positions and get a coach-style review of every game. Everything is original (rules engine, AI, artwork, design) and it has **no runtime dependencies** except the tiny `ws` package for the online server.

**Play it now: https://sspyfix1.github.io/CammyChess/** (GitHub Pages: everything works there except online play, which needs the Node server below.)

## Features

| Area | What you get |
|---|---|
| **Play vs computer** | 8 bots from ~400 to ~2500 (Pip → Titan) with their own personalities, choice of colour, 9 time controls, hints, takebacks, draw offers, bot chat, rating vs bots |
| **Play on a real board** | Point your laptop webcam or phone camera at a physical chessboard and play a bot. Or use your **phone as the camera for your computer**: scan a QR code and the phone streams the board to the computer, where you set the corners and play. Your moves are read from the camera; the bot's reply is shown on screen with an arrow (and read aloud) for you to make on the board. Handles captures, castling, en passant and promotion; warns you if you make the bot's move wrongly; games are saved for Game Review |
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

Everything except online multiplayer is a static site, so you can host the repo on GitHub Pages, Netlify and so on. The live copy at https://sspyfix1.github.io/CammyChess/ is served by GitHub Pages from the root of `main` (the `.nojekyll` file keeps Pages from running Jekyll). It has to be served over HTTP, because opening `index.html` as a file won't load the engine worker. For a quick local test you can run `python3 -m http.server`.

## Playing on a real board

Open **Real Board** in the menu, pick a bot and your colour, then:

1. Set up your board in the starting position.
2. Put the camera where it can see the whole board and won't move: a phone on a stand or a stack of books, or a webcam on a stand. Looking straight down is best, but a view from behind either player works too. Avoid strong shadows falling across the board.
3. Tap the four corners of the playing area. CammyChess works out which side White is on and labels a1 and h8 so you can check (tap **Rotate** if they're wrong).
4. Play your move on the board and take your hand away. The move is read about a second later. When the bot replies, make its move on the board. The screen tells you if what you did doesn't match.

### Using your phone as the camera for your computer

Choose **📱 My phone** under *Camera* when you start a Real Board game on your computer. The camera setup screen shows a QR code:

1. Scan it with your phone's camera. (Or on the phone open the site, go to Real Board, tap *Use this phone as the camera*, and type the 8-character code shown on the computer.)
2. Allow the camera on the phone and stand it where it sees the whole board. Lock its screen rotation.
3. The phone's picture appears on the computer. Tap the four corners there and play as normal. The bot's moves show on the computer and also on the phone's screen.

If the phone does rotate (auto-rotate, or its orientation sensor flipping while it's tilted on a stand), the picture switches between portrait and landscape. CammyChess stops reading moves, works out where the board went by comparing against how it looked before, and carries on; if the phone actually moved and the board can't be found, it asks you to turn the phone back or set the corners again. On Android the phone page also has a *Keep this orientation* button. Corners are remembered separately for portrait and landscape pictures.

Keep the camera page open on the phone during the game. If the connection drops, or either page is reloaded, they find each other again by themselves: the computer remembers its code.

How it connects: the video goes straight from the phone to the computer over WebRTC. To find each other, the two devices swap a few short connection messages through the free public relay [ntfy.sh](https://ntfy.sh), on a channel named after the pairing code. No video or game data goes through the relay. Both devices on the same Wi-Fi works best; on very restrictive networks (some office or school networks) a direct connection may not be possible.

The QR code points at the page the computer is on if a phone can open it over https, and otherwise at the live copy on GitHub Pages, so the live copy needs the same version of the app.

If a move is misread you can drag it on the screen board instead, or use **Takeback** and then **Board matches** once the real board matches the screen. If moves are missed or shadows are mistaken for moves, change **Sensitivity** under *Camera settings*.

How it works: the camera image is mapped onto an 8×8 grid using the corners you tapped. When the board goes still after your hand leaves it, each square is compared with how it looked after the previous move, and the legal move that best explains the change is chosen. Because the game starts from the known starting position, the app never has to recognise individual piece types. It does learn what empty squares and White and Black pieces look like, which helps tell moves apart.

Browsers only allow camera access on secure pages: **https://** or `http://localhost`. On a laptop, `npm start` and http://localhost:8080 works. To use your **phone's** camera, open the site from an https address, such as the live copy at https://sspyfix1.github.io/CammyChess/#/camera (or your own deploy on GitHub Pages, Netlify or similar). A plain `http://192.168…` LAN address will not get camera access.

## Tests

```bash
npm test
```

The tests cover the QR code generator (every symbol is decoded back and its error correction checked), the phone link's message relay, move generation (perft on 5 standard positions), SAN/PGN round trips, draw rules, opening lines and puzzle solutions. The board-camera tests render synthetic camera images of a board seen in perspective, then check orientation detection and move reading through a whole game with castling, en passant and promotion.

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
js/modes/                     play, puzzles, analysis, review, online, camera (real board)
js/vision/                    board camera: geometry, square comparison, move inference, camera feed, phone camera link
js/modes/phonecam.js          the phone's camera page when it films the board for a computer
js/qr.js                      QR code generator (for pairing the phone)
js/app.js                     routing, home, profile, settings, openings
server/server.js              static server + WebSocket game server
tools/build-puzzles.mjs       engine-verified puzzle builder
test/                         node:test suite
```
