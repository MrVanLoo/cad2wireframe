// Turns a drawing into SVG text. Lines that bend smoothly become curves.
import { PENS, DRAW_WITH } from './pens.js';

export const STYLES = {
  clean: { outline: 1.2, edge: 1.2, thin: 1.2 },
  bold: { outline: 3.8, edge: 1.7, thin: 1 },
  seethrough: { outline: 1.9, edge: 1.2, thin: 1, hidden: 0.6 },
};
const CORNER = 32 * Math.PI / 180, BLUNT = 10 * Math.PI / 180;
const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]).replace(/[\u0000-\u001f]/g, ' ');

/** Mixes a #rrggbb color with light gray, for the lines behind things. */
export function paler(color, amount = 0.65) {
  return '#' + [1, 3, 5].map((i) => { const v = parseInt(color.slice(i, i + 2), 16); return Math.round(v + (185 - v) * amount).toString(16).padStart(2, '0'); }).join('');
}

/**
 * `style` is what gets drawn: clean, bold or seethrough. `pen` is what it looks like it was drawn with (see pens.js).
 * `thickness` multiplies every line width. `color` is #rrggbb.
 */
export function toSVG(drawing, { style = 'bold', pen = 'geometric', color = PENS[pen]?.ink, thickness = 1, title = 'Line drawing' } = {}) {
  if (!PENS[pen]) throw new Error(`there is no pen called ${pen}`);
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('color must look like #rrggbb');
  const widths = STYLES[style], { paths, q } = drawing, margin = Math.max(0, widths.outline * thickness / 2 - 9 + (PENS[pen].extra || 0) + (pen === 'marker' ? 2 * thickness : 0));
  let lines = 0;
  const group = (id, list, width, ink) => {
    if (!width) return '';
    const p = list.map((l) => toPath(l, q)).filter(Boolean);
    lines += p.length;
    let o = `<g id="${id}" stroke="${ink}" stroke-width="${Math.round(width * thickness * 100) / 100}">\n`;
    for (let i = 0; i < p.length; i += 40) o += `<path d="${p.slice(i, i + 40).join('')}"/>\n`;
    return o + '</g>\n';
  };
  const byHand = ({ id, paths: p, width, faint }) => {
    if (!p.length) return '';
    lines += p.length;
    const look = width ? `stroke="${color}" stroke-width="${Math.round(width * 100) / 100}"${faint < 1 ? ` stroke-opacity="${faint}"` : ''}` : `fill="${color}" stroke="none"${faint < 1 ? ` fill-opacity="${faint}"` : ''}`;
    let o = `<g id="${id}" ${look}>\n`;
    // With see-through ink every stroke is its own path, so strokes get darker where they cross.
    const many = faint < 1 || !width ? 1 : 40;
    for (let i = 0; i < p.length; i += many) o += `<path d="${p.slice(i, i + many).join('')}"/>\n`;
    return o + '</g>\n';
  };
  const body = pen !== 'geometric' ? DRAW_WITH[pen](drawing, widths, thickness).map(byHand).join('') : group('hidden', paths.hidden, widths.hidden, paler(color)) + group('thin', paths.thin, widths.thin, color) + group('edges', paths.edge, widths.edge, color) + group('outline', paths.outline, widths.outline, color);
  const w = Math.ceil(drawing.width + 2 * margin), h = Math.ceil(drawing.height + 2 * margin), m = Math.round(margin * 10) / 10;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-m} ${-m} ${w} ${h}" width="${w}" height="${h}" fill="none" stroke-linecap="round" stroke-linejoin="round">\n<title>${escape(title)}</title>\n${body}</svg>\n`;
  return { svg, lines, width: w, height: h };
}

const number = (v) => String(Math.round(v * 10) / 10).replace(/^(-?)0\./, '$1.');

function toPath(l, q) {
  const P = [];
  for (let i = 0; i < l.length; i += 2) {
    const x = Math.round(l[i] / q * 10) / 10, y = Math.round(l[i + 1] / q * 10) / 10;
    if (!P.length || x !== P[P.length - 1][0] || y !== P[P.length - 1][1]) P.push([x, y]);
  }
  const m = P.length;
  if (m < 2) return '';
  const closed = m > 3 && P[0][0] === P[m - 1][0] && P[0][1] === P[m - 1][1], U = [], len = [];
  for (let i = 0; i + 1 < m; i++) { const x = P[i + 1][0] - P[i][0], y = P[i + 1][1] - P[i][1], h = Math.hypot(x, y); U.push([x / h, y / h]); len.push(h); }
  const count = m - 1, before = (i) => (closed ? (i + count - 1) % count : i - 1), after = (i) => (closed ? i % count : i); // the pieces at a point
  const turn = Array.from({ length: m }, (_, i) => { const a = U[before(i)], b = i < count || closed ? U[after(i)] : null; return a && b ? Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]))) : Infinity; });
  // A curve is cut into pieces that all turn about the same amount. So a turn is a corner if it is sharp, if the points
  // next to it hardly turn, or if the pieces are so long that a curve would have been cut finer.
  const corner = (i) => {
    const t = turn[i], shortest = Math.min(len[before(i)] ?? 0, len[after(i)] ?? 0);
    if (t > CORNER) return true;
    if (t < BLUNT || shortest < 12) return false;
    const like = (j) => turn[j] <= CORNER && turn[j] > t / 3;
    return shortest * t > 40 || !(like(closed ? (i + count - 1) % count : i - 1) || like(closed ? (i + 1) % count : i + 1));
  };
  // Which way the line runs at each point. None at a real corner; the straight side's direction where a straight line runs into a curve.
  const tangent = (i) => {
    if (corner(i)) return null;
    const a = before(i), b = after(i), u = U[a], v = U[b];
    if (len[a] > 3 * len[b]) return u;
    if (len[b] > 3 * len[a]) return v;
    const x = u[0] * len[b] + v[0] * len[a], y = u[1] * len[b] + v[1] * len[a], h = Math.hypot(x, y);
    return [x / h, y / h];
  };
  const T = P.map((_, i) => tangent(i));
  let text = `M${number(P[0][0])} ${number(P[0][1])}`, last = '';
  const put = (command, values) => {
    let first = command !== last;
    if (first) text += command;
    for (const v of values) { const s = number(v); text += (first || s[0] === '-' ? '' : ' ') + s; first = false; }
    last = command;
  };
  for (let i = 0; i + 1 < m; i++) {
    const u = U[i], h = len[i], A = T[i] || u, B = T[i + 1] || u, dx = P[i + 1][0] - P[i][0], dy = P[i + 1][1] - P[i][1];
    const bend = Math.max(Math.abs(A[0] * u[1] - A[1] * u[0]), Math.abs(B[0] * u[1] - B[1] * u[0])) * h / 3;
    if (bend < 0.06) put('l', [dx, dy]);
    else put('c', [A[0] * h / 3, A[1] * h / 3, dx - B[0] * h / 3, dy - B[1] * h / 3, dx, dy]);
  }
  return text + (closed ? 'z' : '');
}
