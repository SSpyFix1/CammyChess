// Original CammyChess piece artwork, drawn as simple geometric SVG shapes.
const SHAPES = {
  p: `<circle cx="22.5" cy="13" r="5.5"/><path d="M19 18.5h7l-.8 3.2c2.6 2.2 4.3 6.3 4.8 11.3H15c.5-5 2.2-9.1 4.8-11.3z"/>`,
  r: `<path d="M12 9h4v3h3V9h7v3h3V9h4v8l-3 2v11H15V19l-3-2z"/><path class="d" d="M15 19h15" fill="none"/>`,
  n: `<path d="M15 33c0-5 1.5-8 5-11.5-2.5.3-5 1.6-7.2 3.3-1.6 1.2-3.8 0-3.3-2 1.3-5 5-9.5 9.5-12.3L18.5 6l3.5 2.5c7 .3 12 5.5 12 13.5 0 4.6-1.6 8.3-2 11z"/><circle class="e" cx="19.5" cy="13.5" r="1.4"/>`,
  b: `<circle cx="22.5" cy="7.5" r="2.6"/><path d="M22.5 10.5c-5 4-7.5 8.5-6.5 13 .8 3.3 3.3 5 6.5 5s5.7-1.7 6.5-5c1-4.5-1.5-9-6.5-13z"/><path class="d" d="M25 15.5l-4.5 5" fill="none"/><path d="M18.5 28.5h8l2.5 4.5H16z"/>`,
  q: `<path d="M9 14l4.5 10L16 11l3.5 10.5L22.5 9l3 12.5L29 11l2.5 13L36 14l-3.5 19h-20z"/><circle cx="9" cy="13" r="2.2"/><circle cx="16" cy="10" r="2.2"/><circle cx="22.5" cy="8" r="2.2"/><circle cx="29" cy="10" r="2.2"/><circle cx="36" cy="13" r="2.2"/>`,
  k: `<path d="M21.2 4h2.6v3.6h3.4v2.6h-3.4V19h-2.6v-8.8h-3.4V7.6h3.4z"/><path d="M12.5 33c-2.5-6-2-12 2.8-14.4 3.5-1.7 6 .3 7.2 3.4 1.2-3.1 3.7-5.1 7.2-3.4 4.8 2.4 5.3 8.4 2.8 14.4z"/><path class="d" d="M14 27.5h17" fill="none"/>`,
};
const BASE = `<rect x="10" y="33" width="25" height="5.5" rx="2"/>`;

const PALETTES = {
  w: { fill: '#fbf8f1', stroke: '#2a2622', detail: '#2a2622' },
  b: { fill: '#34302c', stroke: '#141210', detail: '#e9e4d8' },
};

export function pieceSvg(color, type) {
  const c = PALETTES[color];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45"><g fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">${SHAPES[type]}${BASE}</g><style>.d{stroke:${c.detail};stroke-width:1.3}.e{fill:${c.detail};stroke:none}</style></svg>`;
}

const GLYPHS = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
export function pieceGlyphSvg(color, type) {
  const fill = color === 'w' ? '#fbf8f1' : '#26221f';
  const stroke = color === 'w' ? '#1d1a17' : '#000';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45"><text x="22.5" y="37" text-anchor="middle" font-size="38" font-family="DejaVu Sans, Segoe UI Symbol, Noto Sans Symbols2, serif" fill="${fill}" stroke="${stroke}" stroke-width="1.2" paint-order="stroke">${GLYPHS[type]}︎</text></svg>`;
}

const cache = {};
export function pieceUrl(color, type, set = 'geo') {
  const k = set + color + type;
  if (!cache[k]) {
    const svg = set === 'glyph' ? pieceGlyphSvg(color, type) : pieceSvg(color, type);
    cache[k] = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  return cache[k];
}
