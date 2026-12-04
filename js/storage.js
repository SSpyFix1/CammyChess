// Local profile, settings, ratings and game archive (stored in localStorage).
const KEY = 'cammychess.v1';

const DEFAULT_SETTINGS = {
  boardTheme: 'walnut', pieceSet: 'geo', coords: true, legal: true, sound: true,
  anim: 'normal', autoQueen: false, confirmResign: true, showEvalBar: true,
};

function freshProfile() {
  return {
    name: 'Guest' + Math.floor(1000 + Math.random() * 9000),
    avatar: '♞',
    created: Date.now(),
    ratings: { bot: 800, puzzle: 800 },
    ratingHistory: { bot: [], puzzle: [] },
    rushBest: 0,
    puzzleStreak: 0,
    puzzlesSolved: {},
    games: [],
    settings: { ...DEFAULT_SETTINGS },
  };
}

let profile;
try {
  profile = JSON.parse(localStorage.getItem(KEY)) || freshProfile();
} catch { profile = freshProfile(); }
profile.settings = { ...DEFAULT_SETTINGS, ...(profile.settings || {}) };
profile.ratings = { bot: 800, puzzle: 800, ...(profile.ratings || {}) };
profile.ratingHistory = { bot: [], puzzle: [], ...(profile.ratingHistory || {}) };
profile.puzzlesSolved = profile.puzzlesSolved || {};
profile.games = profile.games || [];

const listeners = new Set();
export function onChange(fn) { listeners.add(fn); }

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(profile)); } catch { /* storage full or disabled */ }
  for (const fn of listeners) fn(profile);
}
export function getProfile() { return profile; }
export function settings() { return profile.settings; }
export function setSetting(k, v) { profile.settings[k] = v; save(); }

export function addGame(g) {
  g.id = g.id || 'g' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
  g.date = g.date || Date.now();
  profile.games.unshift(g);
  if (profile.games.length > 200) profile.games.length = 200;
  save();
  return g;
}
export function getGame(id) { return profile.games.find((g) => g.id === id); }

export function eloDelta(rating, oppRating, score, k = 32) {
  const expected = 1 / (1 + Math.pow(10, (oppRating - rating) / 400));
  return Math.round(k * (score - expected));
}
export function updateRating(kind, oppRating, score, k) {
  const before = profile.ratings[kind];
  const d = eloDelta(before, oppRating, score, k);
  profile.ratings[kind] = Math.max(100, before + d);
  (profile.ratingHistory[kind] = profile.ratingHistory[kind] || []).push([Date.now(), profile.ratings[kind]]);
  if (profile.ratingHistory[kind].length > 500) profile.ratingHistory[kind].shift();
  save();
  return profile.ratings[kind] - before;
}

export function resetAll() {
  profile = freshProfile();
  save();
}
export function exportData() { return JSON.stringify(profile, null, 2); }
export function importData(json) {
  const p = JSON.parse(json);
  if (!p || typeof p !== 'object' || !p.ratings) throw new Error('Not a CammyChess backup');
  profile = { ...freshProfile(), ...p };
  save();
}
