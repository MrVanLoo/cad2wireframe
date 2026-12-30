// Makes the drawing for one view: finds the lines, hides what is behind something, and drops what would be a smudge.
// It draws the model into a depth picture first (how far away the nearest surface is at each pixel), then walks along
// every line and compares.
import { identity, multiply, scaleOf } from './math.js';
import { findEdges, chain } from './edges.js';

// Lengths are in drawing units. The drawing's longer side is `size` units.
export const DEFAULTS = {
  yaw: -55, pitch: 25,
  tip: 0, roll: 0, // quarter turns that stand the model up
  smallest: 14, // parts with a shorter diagonal are left out
  res: 4000, size: 1600,
  spacing: 1.6, // lines closer than this to a line going the same way are left out
  shortest: 4,
  letters: 26, // lettering smaller than this is left out
  hidden: true, // also find the lines behind things, for the see-through style
};

/** Directions of the view, in the model's Z-up space: right, up, and toward the viewer. */
export function viewAxes({ yaw, pitch }) {
  const a = yaw * Math.PI / 180, e = pitch * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), ce = Math.cos(e), se = Math.sin(e);
  return { right: [-sa, ca, 0], up: [-se * ca, -se * sa, ce], toward: [ce * ca, ce * sa, se] };
}

/** The turn that stands the model up: Y up to Z up if needed, then the person's own quarter turns. */
export function uprightMatrix(up, tip = 0, roll = 0) {
  let m = up === 'y' ? Float64Array.from([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]) : identity();
  const X = Float64Array.from([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]), Y = Float64Array.from([0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1]);
  for (let i = 0; i < (tip & 3); i++) m = multiply(X, m);
  for (let i = 0; i < (roll & 3); i++) m = multiply(Y, m);
  return m;
}

const now = () => performance.now();
const THIN = 1, EDGE = 2, HIDDEN = 3, UNSURE = 4, TAKEN = 8;

export function draw(model, options = {}) {
  const o = { ...DEFAULTS, ...options }, ms = {};
  let t0 = now();
  const lap = (k) => { ms[k] = Math.round(now() - t0); t0 = now(); };
  for (const p of model.parts) findEdges(p.geom);
  lap('edges');

  // ---- place the parts: x right, y down, z away from the viewer ----
  const { right: R, up: U, toward: F } = viewAxes(o);
  const view = multiply(Float64Array.from([R[0], -U[0], -F[0], 0, R[1], -U[1], -F[1], 0, R[2], -U[2], -F[2], 0, 0, 0, 0, 1]), uprightMatrix(model.up, o.tip, o.roll));
  const placed = model.parts.map((p) => place(p, multiply(view, p.matrix)));
  const frame = (list) => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const { box } of list) for (let r = 0; r < 3; r++) { lo[r] = Math.min(lo[r], box[r]); hi[r] = Math.max(hi[r], box[3 + r]); }
    return { lo, span: Math.max(hi[0] - lo[0], hi[1] - lo[1], 1e-12), w: hi[0] - lo[0], h: hi[1] - lo[1] };
  };
  const pad = 24, q = o.res / o.size; // q = depth-picture pixels in one drawing unit
  let { span } = frame(placed);
  const biggest = Math.max(...placed.map((p) => p.size));
  const kept = placed.filter((p) => p.size === biggest || p.size * (o.size / span) >= o.smallest);
  const fr = frame(kept), k = (o.res - 2 * pad) / fr.span, W = Math.ceil(fr.w * k) + 2 * pad, H = Math.ceil(fr.h * k) + 2 * pad;
  const D = new Float32Array(W * H).fill(1e9);
  let triangles = 0;
  for (const it of kept) {
    const { S } = it;
    for (let i = 0; i < S.length; i += 3) { S[i] = (S[i] - fr.lo[0]) * k + pad; S[i + 1] = (S[i + 1] - fr.lo[1]) * k + pad; S[i + 2] = (S[i + 2] - fr.lo[2]) * k; }
    it.units = it.size * k / q;
    triangles += it.g.T.length / 3;
    fillDepth(D, W, H, S, it.g.T);
    it.front = facing(it.g.N, it.m);
  }
  lap('depth');

  // ---- what is already drawn near each spot, and in which directions ----
  const diagonal = Math.hypot(W, H), eps = 0.0006 * diagonal, maybe = eps * 2, jump = 0.02 * diagonal;
  const cell = Math.max(1, o.spacing * q / 2), iw = Math.ceil(W / cell) + 2, ih = Math.ceil(H / cell) + 2;
  const ink = new Uint16Array(iw * ih), inkHidden = o.hidden ? new Uint16Array(iw * ih) : null;
  const direction = (dx, dy) => { let t = Math.atan2(dy, dx); if (t < 0) t += Math.PI; return ((t / Math.PI * 16) | 0) & 15; };
  const paths = { outline: [], edge: [], thin: [], hidden: [] };

  for (const c of contours(D, W, H, 60 * q * q)) {
    const s = simplify(c, 0.4 * q);
    paths.outline.push(s);
    for (let i = 0; i + 3 < s.length; i += 2) {
      const dx = s[i + 2] - s[i], dy = s[i + 3] - s[i + 1], L = Math.hypot(dx, dy), b = 1 << direction(dx, dy);
      for (let d = 0; d <= L; d += cell / 2) ink[((s[i + 1] + dy * d / L) / cell | 0) * iw + ((s[i] + dx * d / L) / cell | 0)] |= b;
    }
  }
  lap('outline');

  // ---- every line that could be drawn ----
  const lines = [];
  for (const it of kept) {
    const { S, g, front } = it;
    for (const { v, group } of g.hard) {
      if (group >= 0 && g.groups[group] * it.scale * k / q < o.letters) continue;
      lines.push({ v, S, it, soft: false });
    }
    const turning = [], so = g.soft;
    for (let i = 0; i < so.length; i += 4) { const f1 = front[so[i + 2]], f2 = front[so[i + 3]]; if (f1 * f2 < 0) turning.push(so[i], so[i + 1]); }
    for (const { v } of chain(turning, 2)) lines.push({ v, S, it, soft: true });
  }
  for (const l of lines) {
    let L = 0;
    for (let i = 1; i < l.v.length; i++) L += Math.hypot(l.S[3 * l.v[i]] - l.S[3 * l.v[i - 1]], l.S[3 * l.v[i] + 1] - l.S[3 * l.v[i - 1] + 1]);
    l.length = L; l.z = l.S[3 * l.v[0] + 2]; l.rank = Math.round(Math.log2(L + 1) * 3);
  }
  lines.sort((a, b) => b.rank - a.rank || a.z - b.z); // long lines first, near ones first among equals

  const farthest = (x, y) => { x |= 0; y |= 0; let m = -1e9; for (let j = y - 1; j <= y + 1; j++) for (let i = x - 1; i <= x + 1; i++) { const d = D[j * W + i]; if (d > m) m = d; } return m; };
  const X = [], Y = [], K = [], B = [];
  // See-through: how much hidden line each neighborhood already has. The longest lines get in first, so where there's
  // a crowd, the small stuff stays out.
  const block = 20 * q, bw = Math.ceil(W / block) + 1, crowd = new Float32Array(bw * (Math.ceil(H / block) + 1)), most = block * 2.6;

  for (const line of lines) {
    const { v, S, it, soft } = line, small = it.units < 60;
    // The short sides of a nut or a screw head join its rings, so on a small, simple part they stay. They run into both
    // rings, so the ink that is already there doesn't count against them.
    line.closer = small && line.length < (soft ? 15 : 6) * q && it.g.hard.length < 60;
    line.least = (line.closer ? 2.4 : o.shortest) * q;
    if (line.length < line.least) continue;
    X.length = Y.length = K.length = B.length = 0;
    for (let i = 1; i < v.length; i++) {
      const p = 3 * v[i - 1], r = 3 * v[i], dx = S[r] - S[p], dy = S[r + 1] - S[p + 1], dz = S[r + 2] - S[p + 2], L = Math.hypot(dx, dy);
      if (L < 1e-3) continue;
      const n = Math.max(1, Math.ceil(L)), nx = -dy / L * 3, ny = dx / L * 3, b = direction(dx, dy), near = (1 << b) | (1 << ((b + 1) & 15)) | (1 << ((b + 15) & 15));
      for (let s = X.length ? 1 : 0; s <= n; s++) {
        const f = s / n, x = S[p] + dx * f, y = S[p + 1] + dy * f, z = S[p + 2] + dz * f, behind = z - farthest(x, y);
        let state = HIDDEN;
        if (behind <= eps) {
          const d1 = D[((y + ny) | 0) * W + ((x + nx) | 0)], d2 = D[((y - ny) | 0) * W + ((x - nx) | 0)];
          state = Math.max(d1, d2) - z > jump ? EDGE : THIN;
        } else if (behind <= maybe) state = UNSURE;
        const cx = x / cell | 0, cy = y / cell | 0, seen = state !== HIDDEN;
        let busy = 0;
        for (let j = cy - 1; j <= cy + 1; j++) for (let c = cx - 1; c <= cx + 1; c++) busy |= ink[j * iw + c] | (seen || !inkHidden ? 0 : inkHidden[j * iw + c]);
        X.push(x); Y.push(y); B.push(b); K.push(state | (busy & near ? TAKEN : 0));
      }
    }
    addLine(line);
  }
  lap('lines');

  function addLine({ it, v, soft, length, least, closer }) {
    const n = X.length, closed = v[0] === v[v.length - 1];
    if (!n) return;
    settle(n);
    smooth(n, 7, Math.min(o.shortest * q / 2, n / 2));
    smooth(n, TAKEN, o.shortest * q * 0.75);
    hideTips(n);
    // Short lines (holes, screw heads) are kept whole or dropped whole, so circles don't turn into broken arcs.
    if (length < (closed || it.units < 60 ? 60 : 15) * q) {
      let free = 0, visible = 0;
      for (let i = 0; i < n; i++) { if ((K[i] & 7) < HIDDEN) visible++; if (!(K[i] & TAKEN)) free++; }
      if (free < n * 0.5 && !closer) return;
      if (!visible && it.units < 260) return;
      for (let i = 0; i < n; i++) K[i] &= 7;
    }
    // One weight for each stretch that shows: whichever covers more of it.
    for (let i = 0; i < n;) {
      if ((K[i] & 7) === HIDDEN) { i++; continue; }
      let j = i, c = 0;
      while (j < n && (K[j] & 7) !== HIDDEN) { if ((K[j] & 7) === EDGE) c++; j++; }
      const w = c * 2 > j - i ? EDGE : THIN;
      for (let s = i; s < j; s++) K[s] = (K[s] & TAKEN) | w;
      i = j;
    }
    const grow = Math.ceil(cell * 2);
    for (let i = 0; i < n;) {
      if (K[i] & TAKEN) { i++; continue; }
      const kind = K[i];
      let j = i;
      while (j < n && K[j] === kind) j++;
      let s = i, f = j; // reach back over the neighbor's ink that stopped this line, so the two meet
      while (s > 0 && i - s < grow && (K[s - 1] & 7) === kind) s--;
      while (f < n && f - j < grow && (K[f] & 7) === kind) f++;
      if (f < n) f++;
      i = j;
      if (kind === HIDDEN) {
        // Only the real edges of parts big enough to recognize.
        if (!o.hidden || it.units < 90 || (soft && it.units < 260) || f - s < 10 * q) continue;
        let full = 0;
        for (let t = s; t < f; t++) if (crowd[(Y[t] / block | 0) * bw + (X[t] / block | 0)] > most) full++;
        if (full > (f - s) * 0.4) continue;
        for (let t = s; t < f; t++) { crowd[(Y[t] / block | 0) * bw + (X[t] / block | 0)] += t > s ? Math.hypot(X[t] - X[t - 1], Y[t] - Y[t - 1]) : 0; inkHidden[(Y[t] / cell | 0) * iw + (X[t] / cell | 0)] |= 1 << B[t]; }
      } else {
        if (f - s < least) continue;
        for (let t = s; t < f; t++) ink[(Y[t] / cell | 0) * iw + (X[t] / cell | 0)] |= 1 << B[t];
      }
      const points = [];
      for (let t = s; t < f; t++) points.push(X[t], Y[t]);
      paths[kind === HIDDEN ? 'hidden' : kind === EDGE ? 'edge' : 'thin'].push(simplify(points, 0.25 * q));
    }
  }

  /** A short stretch that is only just behind the surface counts as showing when it touches a stretch that does show. */
  function settle(n) {
    for (let i = 0; i < n;) {
      if ((K[i] & 7) !== UNSURE) { i++; continue; }
      let j = i;
      while (j < n && (K[j] & 7) === UNSURE) j++;
      const before = i > 0 ? K[i - 1] & 7 : HIDDEN, after = j < n ? K[j] & 7 : HIDDEN;
      const shows = before < HIDDEN && after < HIDDEN ? j - i < 10 * q : (before < HIDDEN || after < HIDDEN) && j - i < 2 * q;
      const to = shows ? Math.min(before, after) : HIDDEN;
      for (let s = i; s < j; s++) K[s] = (K[s] & TAKEN) | to;
      i = j;
    }
  }

  /** A line that dives under a surface still counts as showing for its first bit. That tip would be a stray tick. */
  function hideTips(n) {
    for (let i = 0; i < n;) {
      if ((K[i] & 7) !== THIN) { i++; continue; }
      let j = i;
      while (j < n && (K[j] & 7) === THIN) j++;
      const before = i > 0 && (K[i - 1] & 7) === HIDDEN, after = j < n && (K[j] & 7) === HIDDEN;
      if ((before || after) && j - i < o.shortest * q) for (let s = i; s < j; s++) K[s] = (K[s] & TAKEN) | HIDDEN;
      i = j;
    }
  }

  /** Removes flickers: a run shorter than `min` becomes what came before it. */
  function smooth(n, mask, min) {
    let last = -1;
    for (let i = 0; i < n;) {
      const value = K[i] & mask;
      let j = i;
      while (j < n && (K[j] & mask) === value) j++;
      if (j - i < min && (last >= 0 || j < n)) { const to = last >= 0 ? last : K[j] & mask; for (let s = i; s < j; s++) K[s] = (K[s] & ~mask) | to; }
      last = K[j - 1] & mask;
      i = j;
    }
  }

  for (const kind of ['edge', 'thin', 'hidden']) paths[kind] = joinEnds(paths[kind], 1.5);
  lap('join');
  const tone = shades(D, W, H, q);
  lap('shades');
  return { paths, width: W / q, height: H / q, q, tone, stats: { parts: placed.length, drawn: kept.length, triangles, ms } };
}

/** Moves one part into the view. */
function place({ geom: g, name }, m) {
  const { P } = g, S = new Float32Array(P.length), box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let r = 0; r < 3; r++) {
    const v = S[i + r] = m[r] * P[i] + m[4 + r] * P[i + 1] + m[8 + r] * P[i + 2] + m[12 + r];
    if (v < box[r]) box[r] = v;
    if (v > box[3 + r]) box[3 + r] = v;
  }
  const scale = scaleOf(m);
  return { g, name, m, S, box, scale, size: g.size * scale };
}

/** For each triangle: 1 facing the viewer, -1 facing away, 0 when it is too thin to say. */
function facing(N, m) {
  const o = new Int8Array(N.length / 3);
  for (let t = 0; t < o.length; t++) { const z = m[2] * N[3 * t] + m[6] * N[3 * t + 1] + m[10] * N[3 * t + 2]; o[t] = z < 0 ? 1 : z > 0 ? -1 : 0; }
  return o;
}

/** Draws triangles into the depth picture, keeping the nearest. */
function fillDepth(D, W, H, S, T) {
  for (let t = 0; t < T.length; t += 3) {
    const a = 3 * T[t], b = 3 * T[t + 1], c = 3 * T[t + 2], ax = S[a], ay = S[a + 1], az = S[a + 2], bx = S[b], by = S[b + 1], bz = S[b + 2], cx = S[c], cy = S[c + 1], cz = S[c + 2];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area === 0) continue;
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(H - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
    if (y0 > y1 || Math.ceil(Math.min(ax, bx, cx) - 0.5) > Math.floor(Math.max(ax, bx, cx) - 0.5)) continue;
    const zx = ((bz - az) * (cy - ay) - (cz - az) * (by - ay)) / area, zy = ((cz - az) * (bx - ax) - (bz - az) * (cx - ax)) / area;
    for (let y = y0; y <= y1; y++) {
      const Y = y + 0.5;
      let l = 1e9, r = -1e9, x;
      if ((ay <= Y) !== (by <= Y)) { x = ax + (Y - ay) * (bx - ax) / (by - ay); if (x < l) l = x; if (x > r) r = x; }
      if ((by <= Y) !== (cy <= Y)) { x = bx + (Y - by) * (cx - bx) / (cy - by); if (x < l) l = x; if (x > r) r = x; }
      if ((cy <= Y) !== (ay <= Y)) { x = cx + (Y - cy) * (ax - cx) / (ay - cy); if (x < l) l = x; if (x > r) r = x; }
      const s = Math.max(0, Math.ceil(l - 0.5)), f = Math.min(W - 1, Math.floor(r - 0.5));
      let z = az + (s + 0.5 - ax) * zx + (Y - ay) * zy;
      for (let i = y * W + s, end = y * W + f; i <= end; i++, z += zx) if (z < D[i]) D[i] = z;
    }
  }
}

/** Follows the border between model and empty space in the depth picture, with the model on the right. */
function contours(D, W, H, smallest) {
  const on = (x, y) => x >= 0 && y >= 0 && x < W && y < H && D[y * W + x] < 1e8, seen = new Uint8Array(W * H), out = [];
  const dx = [1, 0, -1, 0], dy = [0, 1, 0, -1];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (D[y * W + x] >= 1e8 || on(x, y - 1) || seen[y * W + x]) continue;
    let cx = x, cy = y, d = 0, area = 0;
    const c = [], solid = (h) => on(cx + (h === 0 || h === 3 ? 0 : -1), cy + (h === 0 || h === 1 ? 0 : -1));
    do {
      c.push(cx, cy);
      if (d === 0) seen[cy * W + cx] = 1;
      const nx = cx + dx[d], ny = cy + dy[d];
      area += cx * ny - nx * cy;
      cx = nx; cy = ny;
      const left = (d + 3) & 3;
      d = solid(left) ? left : solid(d) ? d : (d + 1) & 3;
    } while (cx !== x || cy !== y || d !== 0);
    if (Math.abs(area) / 2 < smallest) continue;
    c.push(x, y);
    const m = []; // the middle of each step, so slanted lines aren't stairs
    for (let i = 0; i + 3 < c.length; i += 2) m.push((c[i] + c[i + 2]) / 2, (c[i + 1] + c[i + 3]) / 2);
    m.push(m[0], m[1]);
    out.push(m);
  }
  return out;
}

/**
 * How much light each spot gets from the upper left, from the slope of the depth picture. `at(x, y)` takes drawing units
 * and gives 1 (dark) to 255 (bright), or 0 where there is no model or the depth jumps.
 */
function shades(D, W, H, q) {
  const step = 2 * q, w = Math.floor(W / step), h = Math.floor(H / step), raw = new Uint8Array(w * h), r = Math.max(1, Math.round(q)), light = [-0.52, -0.62, -0.59];
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
    const p = Math.round((j + 0.5) * step) * W + Math.round((i + 0.5) * step), z = D[p], a = D[p - r], b = D[p + r], c = D[p - r * W], d = D[p + r * W];
    if (z > 1e8 || a > 1e8 || b > 1e8 || c > 1e8 || d > 1e8 || Math.abs(a + b - 2 * z) > r || Math.abs(c + d - 2 * z) > r) continue; // on an edge
    const x = (b - a) / (2 * r), y = (d - c) / (2 * r), n = Math.hypot(x, y, 1); // the surface faces (x, y, -1)
    raw[j * w + i] = Math.max(1, Math.min(255, Math.round((x * light[0] + y * light[1] - light[2]) / n * 255)));
  }
  return { at: (x, y) => { const i = Math.floor(x / 2), j = Math.floor(y / 2); return i >= 0 && j >= 0 && i < w && j < h ? raw[j * w + i] : 0; } };
}

/** Joins finished lines where exactly two ends meet. */
function joinEnds(lines, reach) {
  const key = (x, y) => Math.round(x / reach) + ',' + Math.round(y / reach), at = new Map(), used = new Uint8Array(lines.length), out = [];
  lines.forEach((l, i) => { for (const end of [0, 1]) { const k = end ? key(l[l.length - 2], l[l.length - 1]) : key(l[0], l[1]); at.has(k) ? at.get(k).push([i, end]) : at.set(k, [[i, end]]); } });
  const flip = (l) => { const o = []; for (let i = l.length - 2; i >= 0; i -= 2) o.push(l[i], l[i + 1]); return o; };
  const grow = (l) => {
    for (;;) {
      const a = at.get(key(l[l.length - 2], l[l.length - 1]));
      if (!a || a.length !== 2) return l;
      const next = a.find(([i]) => !used[i]);
      if (!next) return l;
      used[next[0]] = 1;
      l = l.concat((next[1] ? flip(lines[next[0]]) : lines[next[0]]).slice(2));
    }
  };
  lines.forEach((l, i) => { if (!used[i]) { used[i] = 1; out.push(flip(grow(flip(grow(l))))); } });
  return out;
}

/** Drops points that are within `tolerance` of a straight line (Ramer-Douglas-Peucker). */
export function simplify(p, tolerance) {
  const n = p.length / 2;
  if (n < 3) return p.slice();
  const keep = new Uint8Array(n), stack = [0, n - 1], o = [];
  keep[0] = keep[n - 1] = 1;
  while (stack.length) {
    const b = stack.pop(), a = stack.pop(), ax = p[2 * a], ay = p[2 * a + 1], dx = p[2 * b] - ax, dy = p[2 * b + 1] - ay, L = Math.hypot(dx, dy);
    let most = tolerance, at = -1;
    for (let i = a + 1; i < b; i++) {
      const x = p[2 * i] - ax, y = p[2 * i + 1] - ay, d = L > 1e-6 ? Math.abs(x * dy - y * dx) / L : Math.hypot(x, y);
      if (d > most) { most = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; stack.push(a, at, at, b); }
  }
  for (let i = 0; i < n; i++) if (keep[i]) o.push(p[2 * i], p[2 * i + 1]);
  return o;
}

/**
 * A light copy of the model for turning it by hand: up to `most` short lines with the directions of the surfaces beside
 * them, so a page can redraw it many times a second. Positions are in the model's own space, before it is stood up.
 */
export function preview(model, most = 7000) {
  const all = [];
  for (const p of model.parts) {
    const g = findEdges(p.geom), scale = scaleOf(p.matrix), P = g.P;
    for (const h of g.hard) {
      if (h.group >= 0) continue;
      let L = 0;
      for (let i = 1; i < h.v.length; i++) { const a = 3 * h.v[i - 1], b = 3 * h.v[i]; L += Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]); }
      all.push({ g, m: p.matrix, h, L: L * scale });
    }
  }
  all.sort((a, b) => b.L - a.L);
  const points = [], normals = [];
  let n = 0;
  for (const { g, m, h } of all) {
    const pieces = h.v.length - 1, step = Math.max(1, Math.floor(pieces / 16));
    if (n + Math.ceil(pieces / step) > most) break;
    for (let i = 0; i < pieces; i += step) {
      const a = 3 * h.v[i], b = 3 * h.v[Math.min(pieces, i + step)];
      for (const s of [a, b]) for (let r = 0; r < 3; r++) points.push(m[r] * g.P[s] + m[4 + r] * g.P[s + 1] + m[8 + r] * g.P[s + 2] + m[12 + r]);
      for (const t of [g.ends[2 * h.e[i]], g.ends[2 * h.e[i] + 1]]) for (let r = 0; r < 3; r++) normals.push(t < 0 ? 0 : m[r] * g.N[3 * t] + m[4 + r] * g.N[3 * t + 1] + m[8 + r] * g.N[3 * t + 2]);
      n++;
    }
  }
  return { points: Float32Array.from(points), normals: Float32Array.from(normals) };
}
