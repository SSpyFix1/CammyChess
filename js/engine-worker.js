// Runs the engine off the main thread.
import { Chess, sqName } from './chess.js';
import { Searcher, botMove, scoreToWhite, pvToSan, engineKey } from './engine.js';

const toUci = (m) => m && { from: sqName(m.from), to: sqName(m.to), promotion: m.promo || undefined };

self.onmessage = (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'bot') {
      const c = new Chess(msg.fen);
      const keys = (msg.history || []).map((f) => engineKey(new Chess(f)));
      const m = botMove(c, msg.bot, keys, msg.maxTimeMs || Infinity);
      self.postMessage({ type: 'bestmove', id: msg.id, move: toUci(m) });
    } else if (msg.type === 'analyze') {
      const c = new Chess(msg.fen);
      const turn = c.turn;
      const res = new Searcher(c).search({
        depth: msg.depth || 20,
        timeMs: msg.timeMs || 4000,
        onInfo: (info) => self.postMessage({
          type: 'info', id: msg.id, depth: info.depth, nodes: info.nodes,
          score: scoreToWhite(info.score, turn), pv: pvToSan(msg.fen, info.pv), best: toUci(info.move),
        }),
      });
      self.postMessage({ type: 'done', id: msg.id, best: toUci(res.move), score: scoreToWhite(res.score, turn) });
    } else if (msg.type === 'review') {
      // Evaluate every position of a game. Result scores are from White's view.
      const out = [];
      msg.fens.forEach((fen, i) => {
        const c = new Chess(fen);
        let result;
        const over = c.gameResult();
        if (over) {
          const cp = over.reason === 'checkmate' ? (c.turn === 'w' ? -10000 : 10000) : 0;
          result = { score: { cp, mate: over.reason === 'checkmate' ? 0 : undefined }, best: null, bestSan: null };
        } else {
          const turn = c.turn;
          const r = new Searcher(c).search({ depth: msg.depth || 5, timeMs: msg.timeMs || 600 });
          const san = pvToSan(fen, r.pv);
          result = { score: scoreToWhite(r.score, turn), best: toUci(r.move), bestSan: san[0] || null, pv: san.slice(0, 6) };
        }
        out.push(result);
        self.postMessage({ type: 'review-progress', id: msg.id, index: i, total: msg.fens.length, result });
      });
      self.postMessage({ type: 'review-done', id: msg.id, results: out });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: msg.id, error: String(err && err.message || err) });
  }
};
