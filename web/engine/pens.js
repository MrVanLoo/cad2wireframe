// Line styles: what the drawing looks like it was made with. Each pen turns the finished lines of a drawing into groups
// of SVG paths. None of them touches the hidden-line work, so changing the pen is quick.
//
// Everything that looks random comes from fixed numbers, so the same drawing always comes out the same.
// Lengths are in drawing units (the drawing's longer side is 1,600), so the wobble doesn't depend on the model's size.
import { simplify } from './draw.js';

export const PENS = {
  geometric: { ink: '#111111' },
  pencil: { ink: '#3f3f3f', extra: 8 },
  ink: { ink: '#111111', extra: 6 },
  marker: { ink: '#111111', extra: 8 },
  drafting: { ink: '#3a3a3a', extra: 26 },
  shaded: { ink: '#111111', extra: 6 },
};

// ---------- fixed "random" numbers ----------
const hash = (a, b, c = 0) => {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const ease = (t) => t * t * (3 - 2 * t);

/** A smooth, slow wave between -1 and 1 along a line. */
function wave(x, seed) {
  const i = Math.floor(x), t = ease(x - i);
  return (hash(i, seed, 7) * (1 - t) + hash(i + 1, seed, 7) * t) * 2 - 1;
}

/** The same over the whole page. Points close together move together, so corners stay joined and holes stay round. */
function field(x, y, seed) {
  const i = Math.floor(x), j = Math.floor(y), u = ease(x - i), v = ease(y - j);
  return ((hash(i, j, seed) * (1 - u) + hash(i + 1, j, seed) * u) * (1 - v) + (hash(i, j + 1, seed) * (1 - u) + hash(i + 1, j + 1, seed) * u) * v) * 2 - 1;
}

// ---------- strokes ----------
const CORNER = 32 * Math.PI / 180;
const BUMPY = 48 * Math.PI / 180; // for the outline, which has many small bumps: one stroke goes over them

/**
 * Splits a line into the strokes a person would make: a new one at every corner, and none across a smooth curve.
 * Each stroke is { x, y, s (distance along it), length, loop, seed }, with points close enough together to bend.
 */
function strokesOf(line, q, { tolerance = 0, step = 22, shortest = 0, corner = CORNER, slack: before = 0 } = {}) {
  let p = Array.from(line, (v) => v / q);
  if (tolerance) {
    let whole = 0;
    for (let i = 2; i < p.length; i += 2) whole += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    tolerance = Math.min(tolerance, Math.max(0.2, whole * 0.004)); // gentler on small circles, so they stay round
    p = tidyCorners(simplify(p, tolerance), Math.max(3, 10 * tolerance));
  }
  const n = p.length / 2;
  if (n < 2) return [];
  const loop = n > 3 && Math.hypot(p[0] - p[2 * n - 2], p[1] - p[2 * n - 1]) < 0.15, cuts = [0];
  const way = (i) => { const x = p[2 * i + 2] - p[2 * i], y = p[2 * i + 3] - p[2 * i + 1], h = Math.hypot(x, y) || 1; return [x / h, y / h, h]; };
  // On a curve that was cut into straight pieces, long pieces turn only a little. Two long pieces that turn more than that
  // meet at a real corner, even a blunt one.
  const slack = 24 * Math.max(0.25, tolerance, before);
  const bends = (a, b) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]))) > Math.min(corner, Math.max(0.12, slack / Math.min(a[2], b[2])));
  for (let i = 1; i + 1 < n; i++) if (bends(way(i - 1), way(i))) cuts.push(i);
  let turn = false;
  if (loop && !bends(way(n - 2), way(0)) && cuts.length > 1) { // start a closed line at one of its corners
    const c = cuts[1], turned = [];
    for (let i = c; i < n - 1; i++) turned.push(p[2 * i], p[2 * i + 1]);
    for (let i = 0; i <= c; i++) turned.push(p[2 * i], p[2 * i + 1]);
    return strokesOf(turned, 1, { step, shortest, corner, slack: tolerance });
  }
  if (loop && cuts.length === 1 && !bends(way(n - 2), way(0))) turn = true;
  cuts.push(n - 1);
  const out = [];
  for (let c = 0; c + 1 < cuts.length; c++) {
    const from = cuts[c], to = cuts[c + 1], x = [], y = [], s = [];
    let along = 0;
    const put = (a, b) => { if (x.length) along += Math.hypot(a - x[x.length - 1], b - y[y.length - 1]); x.push(a); y.push(b); s.push(along); };
    const tangent = (i) => {
      if (i === from || i === to) { if (!turn) return null; const a = way(n - 2), b = way(0); return unit(a[0] * b[2] + b[0] * a[2], a[1] * b[2] + b[1] * a[2]); }
      const a = way(i - 1), b = way(i);
      return a[2] > 3 * b[2] ? a : b[2] > 3 * a[2] ? b : unit(a[0] * b[2] + b[0] * a[2], a[1] * b[2] + b[1] * a[2]);
    };
    put(p[2 * from], p[2 * from + 1]);
    for (let i = from; i < to; i++) {
      const w = way(i), A = tangent(i) || w, B = tangent(i + 1) || w, h = w[2], parts = Math.max(1, Math.ceil(h / step));
      for (let k = 1; k <= parts; k++) {
        const t = k / parts, a = t * t * (3 - 2 * t), b = t * (1 - t) * (1 - t), d = t * t * (t - 1);
        put(p[2 * i] + (p[2 * i + 2] - p[2 * i]) * a + h * (A[0] * b + B[0] * d), p[2 * i + 1] + (p[2 * i + 3] - p[2 * i + 1]) * a + h * (A[1] * b + B[1] * d));
      }
    }
    if (along >= shortest) out.push({ x, y, s, length: along, loop: turn, seed: Math.floor(hash(Math.round(x[0] * 5), Math.round(y[0] * 5), Math.round((x[x.length - 1] + y[y.length - 1]) * 5)) * 1e9) });
  }
  return out;
}
/** The outline can have a tiny piece right at a corner, which would make one real corner look like two gentle bends. */
function tidyCorners(p, tiny) {
  const size = (i) => Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]), out = [p[0], p[1]];
  for (let i = 2; i < p.length; i += 2) if (i + 4 >= p.length || size(i) > tiny || size(i - 2) < 5 * tiny || size(i + 2) < 5 * tiny) out.push(p[i], p[i + 1]);
  return out;
}
const unit = (x, y) => { const h = Math.hypot(x, y) || 1; return [x / h, y / h]; };

/** Moves a stroke's points: along with the page's wobble (`drift`), and with a slight bow of its own (`bow`). */
function wobble(k, { drift, bow = 0, size = 90, seed = 0 }) {
  const n = k.x.length, x = new Array(n), y = new Array(n), own = Math.min(bow, k.length * 0.012) * (hash(k.seed, 1, seed) * 2 - 1), pitch = 60 + 50 * hash(k.seed, 2, seed), shiver = Math.min(bow * 0.35, k.length * 0.008);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), [tx, ty] = unit(k.x[b] - k.x[a], k.y[b] - k.y[a]), f = k.length ? k.s[i] / k.length : 0;
    const side = k.loop ? 0 : (own + shiver * wave(k.s[i] / pitch, k.seed + seed)) * Math.sin(Math.PI * f); // nothing at the ends, so corners stay put
    x[i] = k.x[i] + drift * field(k.x[i] / size, k.y[i] / size, 11 + seed) - ty * side;
    y[i] = k.y[i] + drift * field(k.x[i] / size, k.y[i] / size, 12 + seed) + tx * side;
  }
  return { ...k, x, y };
}

/** Lengthens a stroke at both ends, or shortens it when the number is negative. */
function reach(k, before, after) {
  if (k.loop) return k;
  const x = [...k.x], y = [...k.y], n = x.length, a = unit(x[0] - x[1], y[0] - y[1]), b = unit(x[n - 1] - x[n - 2], y[n - 1] - y[n - 2]);
  const room = (i, j) => -0.4 * Math.hypot(x[i] - x[j], y[i] - y[j]), one = Math.max(before, room(0, 1)), two = Math.max(after, room(n - 1, n - 2));
  x[0] += a[0] * one; y[0] += a[1] * one; x[n - 1] += b[0] * two; y[n - 1] += b[1] * two;
  return { ...k, x, y };
}

// ---------- writing paths ----------
const text = (v, digits) => { const m = 10 ** digits; return String(Math.round(v * m) / m).replace(/^(-?)0\./, '$1.'); };

/** A path through points: a smooth curve (Catmull-Rom), or straight pieces. Written with steps from the last point, which is shorter. */
function writer(digits) {
  const m = 10 ** digits, near = (v) => Math.round(v * m) / m;
  let out = '', px = 0, py = 0, last = '';
  const put = (c, values) => { let first = c !== last; if (first) out += c; for (const v of values) { const s = text(v, digits); out += (first || s[0] === '-' ? '' : ' ') + s; first = false; } last = c; };
  return {
    move(x, y) { px = near(x); py = near(y); last = ''; put('M', [px, py]); last = 'M'; },
    line(x, y) { x = near(x); y = near(y); if (x !== px || y !== py) put('l', [x - px, y - py]); px = x; py = y; },
    smooth(X, Y, loop) { // from the point it is at (X[0], Y[0])
      const n = X.length, at = (i) => (loop ? (i + n - 1) % (n - 1) : Math.max(0, Math.min(n - 1, i)));
      for (let i = 0; i + 1 < n; i++) {
        const a = at(i - 1), d = at(i + 2), h = Math.hypot(X[i + 1] - X[i], Y[i + 1] - Y[i]);
        const slope = (p, r, c) => { const l = Math.hypot(X[r] - X[p], Y[r] - Y[p]) || 1; return [(X[r] - X[p]) / l * h / 3, (Y[r] - Y[p]) / l * h / 3, c]; };
        const A = slope(a, i + 1), B = slope(i, d), x = near(X[i + 1]), y = near(Y[i + 1]), dx = X[i + 1] - X[i], dy = Y[i + 1] - Y[i];
        const bend = h ? Math.max(Math.abs(A[0] * dy - A[1] * dx), Math.abs(B[0] * dy - B[1] * dx)) / h : 0;
        if (bend < 0.04) this.line(x, y);
        else { put('c', [A[0], A[1], x - px - B[0], y - py - B[1], x - px, y - py]); px = x; py = y; }
      }
    },
    close() { out += 'z'; last = 'z'; },
    get done() { return out; },
  };
}

/** The stroke as a plain line. */
function asLine(k, digits = 1) {
  const w = writer(digits);
  w.move(k.x[0], k.y[0]);
  w.smooth(k.x, k.y, k.loop);
  if (k.loop) w.close();
  return w.done;
}

/** The stroke as a filled shape, so its width can change along the way. `width(f, s)` gets the fraction and the distance along it. */
function asShape(k, width, digits = 2) {
  const n = k.x.length, L = [[], []], Q = [[], []];
  for (let i = 0; i < n; i++) {
    const a = k.loop && i === 0 ? n - 2 : Math.max(0, i - 1), b = k.loop && i === n - 1 ? 1 : Math.min(n - 1, i + 1), [tx, ty] = unit(k.x[b] - k.x[a], k.y[b] - k.y[a]);
    const h = width(k.length ? k.s[i] / k.length : 0, k.s[i]) / 2;
    L[0].push(k.x[i] - ty * h); L[1].push(k.y[i] + tx * h); Q[0].push(k.x[i] + ty * h); Q[1].push(k.y[i] - tx * h);
  }
  for (const r of Q) r.reverse();
  const w = writer(digits);
  w.move(L[0][0], L[1][0]);
  w.smooth(...L, k.loop);
  if (k.loop) { w.close(); w.move(Q[0][0], Q[1][0]); } else w.line(Q[0][0], Q[1][0]);
  w.smooth(...Q, k.loop);
  w.close();
  return w.done;
}

/** Steps too long for a width that changes would skip the taper, so the ends get points of their own. */
function withEnds(k, taper) {
  if (k.loop || k.length < 3) return k;
  taper = Math.min(taper, k.length * 0.45); // so the points stay in order
  const x = [], y = [], s = [], cuts = [taper * 0.4, taper, k.length - taper, k.length - taper * 0.4].filter((c) => c > 0 && c < k.length);
  for (let i = 0; i < k.x.length; i++) {
    if (i) for (const c of cuts) if (c > k.s[i - 1] + 0.3 && c < k.s[i] - 0.3) { const f = (c - k.s[i - 1]) / (k.s[i] - k.s[i - 1]); x.push(k.x[i - 1] + (k.x[i] - k.x[i - 1]) * f); y.push(k.y[i - 1] + (k.y[i] - k.y[i - 1]) * f); s.push(c); }
    x.push(k.x[i]); y.push(k.y[i]); s.push(k.s[i]);
  }
  return { ...k, x, y, s };
}

const kinds = (widths) => [['hidden', 'hidden'], ['thin', 'thin'], ['edge', 'edges'], ['outline', 'outline']].filter(([k]) => widths[k]);

// ---------- the pens ----------
// Each returns [{ id, paths, fill or width, faint }], back to front. `faint` is how see-through the group is.

function pencil({ paths, q }, widths, thickness) {
  const out = [];
  for (const [kind, id] of kinds(widths)) {
    const w = (kind === 'outline' ? 0.68 * widths[kind] + 0.4 : widths[kind] * 1.1 + 0.35) * thickness, first = [], second = [];
    for (const line of paths[kind]) for (const k of strokesOf(line, q, kind === 'outline' ? { tolerance: 0.9, corner: BUMPY } : { tolerance: 0.2 })) {
      const press = (seed) => (f, s) => { const end = k.loop ? 1 : Math.min(1, 0.45 + Math.min(s, k.length - s) / Math.min(14, k.length * 0.3 + 0.1) * 0.55); return Math.min(w, 0.35 + k.length * 0.12) * end * (0.86 + 0.34 * wave(s / 26, k.seed + seed)); };
      first.push(asShape(withEnds(wobble(k, { drift: 1.1, bow: 1.5 }), 8), press(3)));
      // Going over it again: only the longer lines, and a little off
      const again = kind === 'outline' ? 24 : 34;
      if (kind !== 'hidden' && k.length > again) second.push(asShape(withEnds(reach(wobble(k, { drift: kind === 'outline' ? 1.7 : 1.4, bow: 2.2, seed: 40 }), 1 + 3 * hash(k.seed, 5), 1 + 3 * hash(k.seed, 6)), 12), (f, s) => press(9)(f, s) * 0.7));
    }
    if (second.length) out.push({ id: `${id}-again`, paths: second, faint: 0.45 });
    out.push({ id, paths: first, faint: kind === 'hidden' ? 0.4 : 0.86 });
  }
  return out;
}

function pen({ paths, q }, widths, thickness) {
  const out = [];
  for (const [kind, id] of kinds(widths)) {
    const w = widths[kind] * 1.12 * thickness, list = [];
    for (const line of paths[kind]) for (const k of strokesOf(line, q, kind === 'outline' ? { tolerance: 0.9, corner: BUMPY } : { tolerance: 0.2 })) {
      const heavy = kind === 'outline', small = k.length < 14, slip = (n) => (small ? 0.2 : hash(k.seed, n) * 3.4 - 1.2), lean = 0.35 + 0.3 * hash(k.seed, 8), taper = Math.min(26, k.length * 0.35);
      const width = (f, s) => {
        if (k.loop) return w * (0.85 + 0.35 * Math.sin(2 * Math.PI * (f + lean))); // thick on one side, like a pen held at a slant
        const end = Math.min(1, Math.min(s, k.length - s) / (taper || 1)), swell = f < lean ? f / lean : (1 - f) / (1 - lean);
        const thin = small ? 0.65 : heavy ? 0.5 : 0.35; // how thin the ends get
        return w * (thin + (0.85 - thin) * ease(end) + (heavy ? 0.3 : 0.4) * ease(swell) * Math.min(1, k.length / 90));
      };
      list.push(asShape(withEnds(reach(wobble(k, { drift: 0.7, bow: 1.1, size: 130 }), slip(5), slip(6)), taper), width));
    }
    out.push({ id, paths: list, faint: kind === 'hidden' ? 0.45 : 1 });
  }
  return out;
}

/** The part of a stroke between two distances along it. */
function part(k, from, to) {
  const x = [], y = [], s = [], at = (d) => { let i = 1; while (i < k.s.length - 1 && k.s[i] < d) i++; const f = (d - k.s[i - 1]) / (k.s[i] - k.s[i - 1] || 1); x.push(k.x[i - 1] + (k.x[i] - k.x[i - 1]) * f); y.push(k.y[i - 1] + (k.y[i] - k.y[i - 1]) * f); s.push(d - from); };
  at(from);
  for (let i = 0; i < k.s.length; i++) if (k.s[i] > from + 1 && k.s[i] < to - 1) { x.push(k.x[i]); y.push(k.y[i]); s.push(k.s[i] - from); }
  at(to);
  return { ...k, x, y, s, length: to - from, loop: false };
}

function marker({ paths, q, width, height }, widths, thickness) {
  // A fat tip can't draw two lines side by side. The outline goes first, then the longest lines, and each line is drawn
  // only where it doesn't run along one that is already there.
  const tip = { outline: 6.5, edge: 3.8, thin: 3, hidden: 1.8 }, share = (kind) => Math.max(0.75, widths[kind] / { outline: 3.8, edge: 1.7, thin: 1, hidden: 0.6 }[kind] * 0.5 + 0.5);
  const cell = 2.5, W = Math.ceil(width / cell) + 3, H = Math.ceil(height / cell) + 3, used = new Uint8Array(W * H);
  const each = (k, visit) => {
    for (let i = 1; i < k.x.length; i++) {
      const dx = k.x[i] - k.x[i - 1], dy = k.y[i] - k.y[i - 1], n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / cell)), b = 1 << (((Math.atan2(dy, dx) / Math.PI + 2) * 8 + 0.5 | 0) & 7);
      for (let j = 0; j < n; j++) visit((k.x[i - 1] + dx * j / n) / cell + 1 | 0, (k.y[i - 1] + dy * j / n) / cell + 1 | 0, b, k.s[i - 1] + (k.s[i] - k.s[i - 1]) * j / n);
    }
  };
  const taken = (x, y, r, near) => { for (let j = Math.max(0, y - r); j <= Math.min(H - 1, y + r); j++) for (let i = Math.max(0, x - r); i <= Math.min(W - 1, x + r); i++) if (used[j * W + i] & near) return true; return false; };
  /** The parts of a stroke that have room, leaving out short bits. */
  const free = (k, r) => {
    const runs = [];
    each(k, (x, y, b, s) => { const room = !taken(x, y, r, b | (b << 1 & 255 || 1) | (b >> 1 || 128)), last = runs[runs.length - 1]; if (last && last.room === room) last.to = s; else { if (last) last.to = s; runs.push({ room, from: s, to: s }); } });
    if (!runs.length) return [];
    runs[runs.length - 1].to = k.length;
    // A short touch isn't worth lifting the marker for.
    const joined = [];
    for (const u of runs) { if (!u.room && u.to - u.from > 14) joined.push(null); else if (u.room || joined[joined.length - 1]) { const last = joined[joined.length - 1]; if (last) last.to = u.to; else joined.push({ ...u }); } }
    const parts = joined.filter(Boolean), room = parts.reduce((n, u) => n + u.to - u.from, 0) / k.length;
    if (k.loop && k.length < 160) return room > 0.6 ? [k] : []; // a small ring is drawn whole or not at all
    return parts.length === 1 && parts[0].from < 14 && parts[0].to > k.length - 14 ? [k] : parts.filter((u) => u.to - u.from > 26).map((u) => part(k, u.from, u.to));
  };
  // Holes, nuts and screw heads smaller than about five tips across would only be crumbs.
  const big = (l) => { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (let i = 0; i < l.length; i += 2) { x0 = Math.min(x0, l[i]); x1 = Math.max(x1, l[i]); y0 = Math.min(y0, l[i + 1]); y1 = Math.max(y1, l[i + 1]); } return Math.hypot(x1 - x0, y1 - y0) > 22 * q; };
  let all = [];
  const groups = kinds(widths).map(([kind, name]) => ({ kind, name, w: tip[kind] * Math.min(1.15, share(kind)) * thickness }));
  for (const { kind, w } of [...groups].reverse()) {
    const heavy = kind === 'outline', r = Math.max(1, Math.round((w + 1) / cell));
    for (const k of paths[kind].filter((l) => heavy || big(l)).flatMap((l) => strokesOf(l, q, { tolerance: heavy ? 1.4 : 0.7, shortest: heavy ? 3 : 6 })).sort((a, b) => b.length - a.length)) {
      if (k.loop && k.length < 20) continue; // a hole this small would be a blot
      for (const f of heavy ? [k] : free(k, r)) { each(f, (x, y, b) => { if (x >= 0 && y >= 0 && x < W && y < H) used[y * W + x] |= b; }); all.push({ ...f, kind, r: r * cell }); }
    }
  }
  all = tieEnds(all);
  return groups.map(({ kind, name, w }) => ({ id: name, paths: all.filter((k) => k.kind === kind).map((k) => asLine(wobble(k, { drift: 1.2, bow: 1.3, size: 110 }))), width: w, faint: kind === 'hidden' ? 0.4 : 1 }));
}

/** Runs loose line ends on to the line they were heading for, then drops short lines that still hang in the air. */
function tieEnds(all) {
  for (const k of all) { k.x0 = Math.min(...k.x); k.x1 = Math.max(...k.x); k.y0 = Math.min(...k.y); k.y1 = Math.max(...k.y); }
  const others = (k, x, y, far) => all.filter((o) => o !== k && !o.gone && (k.kind === 'hidden' || o.kind !== 'hidden') && x > o.x0 - far && x < o.x1 + far && y > o.y0 - far && y < o.y1 + far);
  const nearest = (k, x, y, far) => {
    let best = null;
    for (const o of others(k, x, y, far)) for (let i = 1; i < o.x.length; i++) {
      const ax = o.x[i - 1], ay = o.y[i - 1], dx = o.x[i] - ax, dy = o.y[i] - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(ax + dx * t - x, ay + dy * t - y);
      if (d < far) { far = d; best = { x: ax + dx * t, y: ay + dy * t, d, on: o }; }
    }
    return best;
  };
  const tip = (k, last) => { const n = k.x.length - 1, i = last ? n : 0; let j = i; const go = last ? -1 : 1; while (j + go >= 0 && j + go <= n && Math.hypot(k.x[j] - k.x[i], k.y[j] - k.y[i]) < 6) j += go; return { x: k.x[i], y: k.y[i], way: unit(k.x[i] - k.x[j], k.y[i] - k.y[j]) }; };
  /** The first line straight ahead, or the end of a line coming the other way. */
  const ahead = (k, { x, y, way: [a, b] }, far) => {
    let best = null;
    for (const o of others(k, x, y, far)) {
      for (let i = 1; i < o.x.length; i++) {
        const dx = o.x[i] - o.x[i - 1], dy = o.y[i] - o.y[i - 1], cross = a * dy - b * dx;
        if (Math.abs(cross) < 1e-6) continue;
        const px = o.x[i - 1] - x, py = o.y[i - 1] - y, t = (px * dy - py * dx) / cross, u = (px * b - py * a) / cross;
        if (t > 0 && t < far && u >= 0 && u <= 1) { far = t; best = { x: x + a * t, y: y + b * t }; }
      }
      if (!o.loop) for (const last of [false, true]) { const e = tip(o, last), dx = e.x - x, dy = e.y - y, d = Math.hypot(dx, dy); if (d < far && dx * a + dy * b > 0.93 * d && e.way[0] * a + e.way[1] * b < -0.8) { far = d; best = { x: e.x, y: e.y }; } }
    }
    return best;
  };
  const JOINED = 3;
  for (const k of all) if (!k.loop) for (const last of [false, true]) {
    const e = tip(k, last), close = nearest(k, e.x, e.y, k.r + 5);
    if (close?.d < JOINED) continue;
    // Slanting into a line that runs alongside looks better than turning straight at it.
    const slant = close && 1.6 * close.d, to = close ? nearest(k, e.x + e.way[0] * slant, e.y + e.way[1] * slant, k.r + 5) ?? close : ahead(k, e, Math.min(34, k.length * 0.8));
    if (!to) continue;
    const d = Math.hypot(to.x - e.x, to.y - e.y);
    if (last) { k.x.push(to.x); k.y.push(to.y); k.s.push(k.length + d); } else { k.x.unshift(to.x); k.y.unshift(to.y); k.s = [0, ...k.s.map((s) => s + d)]; }
    k.length += d;
    k.x0 = Math.min(k.x0, to.x); k.x1 = Math.max(k.x1, to.x); k.y0 = Math.min(k.y0, to.y); k.y1 = Math.max(k.y1, to.y);
  }
  for (let again = true; again;) { // dropping one line can leave another one hanging
    again = false;
    for (const k of all) if (!k.gone && !k.loop && k.kind !== 'outline' && k.length < 90) {
      const held = [false, true].filter((last) => { const e = tip(k, last); return nearest(k, e.x, e.y, JOINED + 1); }).length;
      if (held < (k.length < 45 ? 2 : 1)) k.gone = again = true;
    }
  }
  // Lines that only hold on to each other, in a clump too small to be read as anything
  const clump = new Map(all.map((k) => [k, k])), top = (k) => { while (clump.get(k) !== k) k = clump.get(k); return k; }, size = new Map();
  for (const k of all) if (!k.gone && !k.loop) for (const last of [false, true]) { const e = tip(k, last), n = nearest(k, e.x, e.y, JOINED + 1); if (n) clump.set(top(k), top(n.on)); }
  for (const k of all) if (!k.gone) size.set(top(k), (size.get(top(k)) || 0) + (k.kind === 'outline' || k.loop ? 1000 : k.length));
  return all.filter((k) => !k.gone && size.get(top(k)) > 130);
}

function drafting({ paths, q }, widths, thickness) {
  const out = [], guides = [];
  for (const [kind, id] of kinds(widths)) {
    const w = (kind === 'outline' ? widths[kind] * 0.4 + 0.5 : widths[kind] * 0.7 + 0.25) * thickness, list = [];
    for (const line of paths[kind]) for (const k of strokesOf(line, q, { tolerance: kind === 'outline' ? 0.7 : 0.25, step: 60 })) {
      const straight = !k.loop && Math.hypot(k.x[k.x.length - 1] - k.x[0], k.y[k.y.length - 1] - k.y[0]) > k.length * 0.9995;
      const past = (n) => (straight && k.length > 16 && kind !== 'hidden' ? Math.min(11, 2 + k.length * 0.05) * (0.55 + 0.6 * hash(k.seed, n)) : 0);
      const drawn = straight ? { ...k, x: [k.x[0], k.x[k.x.length - 1]], y: [k.y[0], k.y[k.y.length - 1]] } : k;
      list.push(asLine(reach(drawn, past(5), past(6))));
      if (straight && k.length > 130 && kind !== 'hidden') { const far = Math.min(24, k.length * 0.09), o = (hash(k.seed, 9) - 0.5) * 1.6, [tx, ty] = unit(drawn.x[1] - drawn.x[0], drawn.y[1] - drawn.y[0]); guides.push(asLine(reach({ ...drawn, x: drawn.x.map((v) => v - ty * o), y: drawn.y.map((v) => v + tx * o) }, far, far))); }
    }
    out.push({ id, paths: list, width: w, faint: kind === 'hidden' ? 0.4 : 0.9 });
  }
  return [{ id: 'guides', paths: guides, width: 0.7 * thickness, faint: 0.35 }, ...out];
}

function shaded(drawing, widths, thickness) {
  // Hatching: slanted pen strokes where a surface faces away from a light at the upper left. The darkest get twice as many.
  const { tone, width, height } = drawing, list = [];
  if (tone) for (const [angle, below, gap, shift] of [[-52, 125, 8, 0], [-52, 72, 8, 4]]) {
    const a = angle * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a), nx = -dy, ny = dx, half = Math.hypot(width, height) / 2, step = 1.5;
    for (let d = -half, row = 0; d < half; d += gap, row++) {
      let start = null, quiet = 0;
      const o = d + shift + (hash(row, shift + 1) - 0.5) * gap * 0.25;
      for (let t = -half; t <= half + step; t += step) {
        const x = width / 2 + nx * o + dx * t, y = height / 2 + ny * o + dy * t, v = tone.at(x, y), dark = v > 0 && v < below;
        if (dark) { if (start === null) start = t; quiet = 0; continue; }
        if (start === null || (v > 0 && ++quiet < 2 && t <= half)) continue;
        const end = t - step * (1 + quiet), length = end - start - 2;
        if (length > 7) {
          const n = Math.max(2, Math.ceil(length / 24)), k = { x: [], y: [], s: [], length, loop: false, seed: Math.floor(hash(row, Math.round(start), shift) * 1e9) };
          for (let i = 0; i <= n; i++) { const s = start + 1 + length * i / n; k.x.push(width / 2 + nx * o + dx * s); k.y.push(height / 2 + ny * o + dy * s); k.s.push(length * i / n); }
          list.push(asShape(wobble(k, { drift: 0.7, bow: 0.8, size: 130 }), (f) => 1.05 * thickness * (0.95 - 0.55 * f)));
        }
        start = null; quiet = 0;
      }
    }
  }
  return [{ id: 'hatching', paths: list, faint: 0.85 }, ...pen(drawing, widths, thickness)];
}

export const DRAW_WITH = { pencil, ink: pen, marker, drafting, shaded };
