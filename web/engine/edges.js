// Finds the lines of one part, once per different part. They don't depend on the view.
//
// geom gets:
//   P       welded points (x, y, z)
//   T       triangles, as indices into P
//   N       one smooth normal per triangle, for telling front from back
//   hard    lines where two CAD faces meet at an angle: [{ v: points, e: edges, group }]
//   ends    the two triangles next to each hard edge (indexed by `e`)
//   soft    a, b, t1, t2 for every other edge: these can become the outline of a round shape
//   groups  sizes of the lettering found on the part; hard lines with group >= 0 belong to one
//   size    the part's longest diagonal

const CREASE = Math.cos(20 * Math.PI / 180); // CAD faces that meet flatter than this get no line
const CREASE_STL = Math.cos(32 * Math.PI / 180); // an STL has no faces, so it needs a clearer corner

export function findEdges(g) {
  if (g.P) return g;
  weld(g);
  const nt = g.T.length / 3, edges = pairEdges(g);
  const flat = facetNormals(g.P, g.T);
  if (!g.nrm) guessFaces(g, edges, flat);
  const corner = g.nrm ? cornerNormals(g) : null;
  g.N = corner ? sumCorners(corner, flat, nt) : smoothWithinFaces(g, flat);
  const sharp = findSharp(g, edges, corner, flat);
  const groupOf = findLettering(g, edges);
  const buckets = new Map(), soft = [], ends = [];
  for (let i = 0; i < edges.count; i++) {
    const a = edges.a[i], b = edges.b[i], t1 = edges.t1[i], t2 = edges.t2[i];
    if (!sharp[i]) { if (t2 >= 0) soft.push(a, b, t1, t2); continue; }
    const k = groupOf ? Math.max(groupOf[g.face[t1]], t2 >= 0 ? groupOf[g.face[t2]] : -1) : -1;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(a, b, ends.length / 2);
    ends.push(t1, t2);
  }
  g.hard = [];
  for (const [group, list] of buckets) for (const c of chain(list, 3)) g.hard.push({ v: c.v, e: c.e.map((i) => list[3 * i + 2]), group });
  g.ends = Int32Array.from(ends);
  g.soft = Uint32Array.from(soft);
  g.pos = g.nrm = g.idx = null; // no longer needed
  return g;
}

/** Gives points in the same place one number. */
function weld(g) {
  const { pos, idx } = g, nv = pos.length / 3, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i++) { const r = i % 3; if (pos[i] < lo[r]) lo[r] = pos[i]; if (pos[i] > hi[r]) hi[r] = pos[i]; }
  g.size = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  g.box = { lo, hi };
  const step = Math.max(g.size * 2e-5, 1e-12), bits = Math.ceil(Math.log2(nv * 2 + 2)), size = 1 << bits, mask = size - 1;
  const table = new Int32Array(size).fill(-1), to = new Uint32Array(nv), K = new Int32Array(nv * 3), P = new Float32Array(nv * 3);
  let n = 0;
  for (let i = 0; i < nv; i++) {
    const x = Math.round((pos[3 * i] - lo[0]) / step), y = Math.round((pos[3 * i + 1] - lo[1]) / step), z = Math.round((pos[3 * i + 2] - lo[2]) / step);
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791));
    h = (h ^ (h >>> 15)) & mask;
    for (;;) {
      const j = table[h];
      if (j < 0) { table[h] = n; K[3 * n] = x; K[3 * n + 1] = y; K[3 * n + 2] = z; P[3 * n] = pos[3 * i]; P[3 * n + 1] = pos[3 * i + 1]; P[3 * n + 2] = pos[3 * i + 2]; to[i] = n++; break; }
      if (K[3 * j] === x && K[3 * j + 1] === y && K[3 * j + 2] === z) { to[i] = j; break; }
      h = (h + 1) & mask;
    }
  }
  g.P = P.slice(0, 3 * n);
  g.T = Uint32Array.from(idx, (i) => to[i]);
}

/** Lists each edge once, with the triangles on its two sides (t2 = -1 when there is only one). */
function pairEdges({ T, P }) {
  const m = T.length, n = P.length / 3, bits = Math.ceil(Math.log2(m * 1.5 + 2)), size = 1 << bits, mask = size - 1, table = new Int32Array(size).fill(-1);
  const a = new Uint32Array(m), b = new Uint32Array(m), t1 = new Int32Array(m), t2 = new Int32Array(m).fill(-1), extra = new Uint8Array(m);
  let count = 0;
  for (let i = 0; i < m; i++) {
    const t = (i / 3) | 0, p = T[i], q = T[i % 3 === 2 ? i - 2 : i + 1];
    if (p === q || T[3 * t] === T[3 * t + 2] || T[3 * t] === T[3 * t + 1] || T[3 * t + 1] === T[3 * t + 2]) continue;
    const lo = Math.min(p, q), hi = Math.max(p, q);
    let h = Math.imul(lo, 0x9e3779b1) ^ Math.imul(hi, 0x85ebca6b);
    h = (h ^ (h >>> 14)) & mask;
    for (;;) {
      const j = table[h];
      if (j < 0) { table[h] = count; a[count] = lo; b[count] = hi; t1[count++] = t; break; }
      if (a[j] === lo && b[j] === hi) { if (t2[j] < 0) t2[j] = t; else extra[j] = 1; break; }
      h = (h + 1) & mask;
    }
  }
  return { a, b, t1, t2, extra, count, points: n };
}

function facetNormals(P, T) { // length = twice the area
  const o = new Float32Array(T.length);
  for (let i = 0; i < T.length; i += 3) {
    const a = 3 * T[i], b = 3 * T[i + 1], c = 3 * T[i + 2];
    const x1 = P[b] - P[a], y1 = P[b + 1] - P[a + 1], z1 = P[b + 2] - P[a + 2], x2 = P[c] - P[a], y2 = P[c + 1] - P[a + 1], z2 = P[c + 2] - P[a + 2];
    o[i] = y1 * z2 - z1 * y2; o[i + 1] = z1 * x2 - x1 * z2; o[i + 2] = x1 * y2 - y1 * x2;
  }
  return o;
}

const cosine = (A, i, B, j) => {
  const l = Math.hypot(A[i], A[i + 1], A[i + 2]) * Math.hypot(B[j], B[j + 1], B[j + 2]);
  return l > 0 ? (A[i] * B[j] + A[i + 1] * B[j + 1] + A[i + 2] * B[j + 2]) / l : 1;
};

/** An STL has no CAD faces, so patches that run smoothly into each other count as one. */
function guessFaces(g, E, flat) {
  const nt = g.T.length / 3, up = new Int32Array(nt).map((_, i) => i);
  const root = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  for (let i = 0; i < E.count; i++) if (E.t2[i] >= 0 && !E.extra[i] && cosine(flat, 3 * E.t1[i], flat, 3 * E.t2[i]) >= CREASE_STL) up[root(E.t1[i])] = root(E.t2[i]);
  const number = new Map(), face = new Uint32Array(nt);
  for (let t = 0; t < nt; t++) { const r = root(t); if (!number.has(r)) number.set(r, number.size); face[t] = number.get(r); }
  g.face = face;
  g.guessed = true;
}

function cornerNormals({ nrm, idx }) {
  const o = new Float32Array(idx.length * 3);
  for (let i = 0; i < idx.length; i++) for (let r = 0; r < 3; r++) o[3 * i + r] = nrm[3 * idx[i] + r];
  return o;
}

// A thin sliver of a triangle can face almost anywhere, which used to draw stray lines on fillets.
// The CAD's own normals at its corners are right, so their sum decides which way it faces.
function sumCorners(corner, flat, nt) {
  const o = new Float32Array(nt * 3);
  for (let t = 0; t < nt; t++) for (let r = 0; r < 3; r++) o[3 * t + r] = corner[9 * t + r] + corner[9 * t + 3 + r] + corner[9 * t + 6 + r];
  for (let t = 0; t < nt; t++) if (!(Math.hypot(o[3 * t], o[3 * t + 1], o[3 * t + 2]) > 0.1)) for (let r = 0; r < 3; r++) o[3 * t + r] = flat[3 * t + r];
  return o;
}

/** For a file without normals: slivers borrow the direction of the triangles around them in the same face. */
function smoothWithinFaces({ T, P }, flat) {
  const o = Float32Array.from(flat);
  for (let t = 0; t < T.length / 3; t++) {
    let longest = 0;
    for (let e = 0; e < 3; e++) { const a = 3 * T[3 * t + e], b = 3 * T[3 * t + (e + 1) % 3]; longest = Math.max(longest, Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2])); }
    if (Math.hypot(flat[3 * t], flat[3 * t + 1], flat[3 * t + 2]) < longest * longest * 1e-4) o[3 * t] = o[3 * t + 1] = o[3 * t + 2] = 0; // no opinion
  }
  return o;
}

/**
 * Decides which edges are drawn. It decides once for the whole border between two CAD faces: deciding for each small
 * piece used to turn a border that is close to the limit into dashes.
 */
function findSharp(g, E, corner, flat) {
  const { T, P, face } = g, sharp = new Uint8Array(E.count), lone = [];
  const at = (t, p) => 3 * (T[3 * t] === p ? 3 * t : T[3 * t + 1] === p ? 3 * t + 1 : 3 * t + 2);
  const length = (i) => { const a = 3 * E.a[i], b = 3 * E.b[i]; return Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]); };
  const borders = new Map(), nf = face.reduce((m, f) => Math.max(m, f), 0) + 1;
  for (let i = 0; i < E.count; i++) {
    if (E.extra[i]) { sharp[i] = 1; continue; } // three or more surfaces meet here
    if (E.t2[i] < 0) { lone.push(i); continue; }
    const t1 = E.t1[i], t2 = E.t2[i];
    if (g.guessed || !corner) { sharp[i] = cosine(flat, 3 * t1, flat, 3 * t2) < CREASE_STL ? 1 : 0; continue; }
    if (face[t1] === face[t2]) continue;
    const c = (cosine(corner, at(t1, E.a[i]), corner, at(t2, E.a[i])) + cosine(corner, at(t1, E.b[i]), corner, at(t2, E.b[i]))) / 2;
    const key = Math.min(face[t1], face[t2]) * nf + Math.max(face[t1], face[t2]), L = length(i);
    let b = borders.get(key);
    if (!b) borders.set(key, b = { all: 0, sharp: 0, list: [] });
    b.all += L;
    if (c < CREASE) b.sharp += L;
    b.list.push(i);
  }
  for (const b of borders.values()) if (b.sharp > b.all / 2) for (const i of b.list) sharp[i] = 1;
  if (lone.length) matchSeams(g, E, lone, corner, flat, sharp, length);
  return sharp;
}

/**
 * Some parts, often from other companies, have faces whose points don't line up, so neither side finds its partner.
 * An edge like that is drawn only if no other loose edge runs along it, or if the two sides meet at an angle.
 */
function matchSeams(g, E, lone, corner, flat, sharp, length) {
  const { P, face, N } = g, near = g.size * 1.5e-3, cell = Math.max(near * 2, g.size / 512), grid = new Map();
  const key = (x, y, z) => Math.floor(x / cell) * 73856093 ^ Math.floor(y / cell) * 19349663 ^ Math.floor(z / cell) * 83492791;
  const along = (i, f, r) => P[3 * E.a[i] + r] + (P[3 * E.b[i] + r] - P[3 * E.a[i] + r]) * f;
  for (const i of lone) {
    const n = Math.min(2000, Math.ceil(length(i) / cell * 1.5) + 1);
    let last = null;
    for (let s = 0; s <= n; s++) { const k = key(along(i, s / n, 0), along(i, s / n, 1), along(i, s / n, 2)); if (k !== last) { const l = grid.get(k); l ? l.push(i) : grid.set(k, [i]); last = k; } }
  }
  const M = N || flat;
  for (const i of lone) {
    const x = along(i, 0.5, 0), y = along(i, 0.5, 1), z = along(i, 0.5, 2);
    let best = near, partner = -1;
    const seen = new Set();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) for (const j of grid.get(key(x + dx * cell, y + dy * cell, z + dz * cell)) || []) {
      if (j === i || seen.has(j) || E.t1[j] === E.t1[i]) continue;
      seen.add(j);
      const a = 3 * E.a[j], b = 3 * E.b[j], ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], L = ux * ux + uy * uy + uz * uz;
      const f = L > 0 ? Math.max(0, Math.min(1, ((x - P[a]) * ux + (y - P[a + 1]) * uy + (z - P[a + 2]) * uz) / L)) : 0;
      const d = Math.hypot(x - P[a] - f * ux, y - P[a + 1] - f * uy, z - P[a + 2] - f * uz);
      if (d >= best) continue;
      const p = 3 * E.a[i], q = 3 * E.b[i], vx = P[q] - P[p], vy = P[q + 1] - P[p + 1], vz = P[q + 2] - P[p + 2];
      if (Math.abs(ux * vx + uy * vy + uz * vz) < 0.9 * Math.sqrt(L) * Math.hypot(vx, vy, vz)) continue; // must run the same way
      best = d; partner = j;
    }
    sharp[i] = partner < 0 || Math.abs(cosine(M, 3 * E.t1[i], M, 3 * E.t1[partner])) < CREASE_STL ? 1 : 0;
  }
}

// ---------- lettering ----------
/**
 * Finds engraved and raised lettering, such as a logo on a motor. Drawn small, its lines run together into broken bits,
 * so the drawing leaves it out until it is big enough to read.
 * A face with three or more small, letter-like holes in it (not round, and not simple convex shapes) has lettering on it.
 * Returns, for each face, the number of the lettering it belongs to or -1.
 */
function findLettering(g, E) {
  const { P, face } = g, nf = face.reduce((m, f) => Math.max(m, f), 0) + 1;
  g.groups = [];
  const borders = Array.from({ length: nf }, () => []);
  for (let i = 0; i < E.count; i++) {
    const f1 = face[E.t1[i]], f2 = E.t2[i] >= 0 ? face[E.t2[i]] : -1;
    if (f1 === f2) continue;
    borders[f1].push(E.a[i], E.b[i], f2);
    if (f2 >= 0) borders[f2].push(E.a[i], E.b[i], f1);
  }
  const faceSize = borders.map((l) => { const b = box(P, l, 3, 2); return Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]); });
  const groupOf = new Int32Array(nf).fill(-1);
  for (let f = 0; f < nf; f++) {
    if (borders[f].length < 3 * 12) continue;
    const loops = chain(borders[f], 3).filter((c) => c.v.length > 3 && c.v[0] === c.v[c.v.length - 1]);
    if (loops.length < 4) continue;
    const list = loops.map((c) => ({ c, ...shape(P, c.v) })).filter((s) => s.size < faceSize[f] * 0.35 && s.size < g.size * 0.35);
    const odd = list.filter((s) => s.fill < 0.86).sort((a, b) => a.size - b.size);
    if (odd.length < 3) continue;
    const typical = odd[odd.length >> 1].size, letters = odd.filter((s) => s.size < typical * 2.5 && s.size > typical / 2.5);
    if (letters.length < 3) continue;
    // O, D and I are simple shapes. They count when they sit next to a letter.
    const all = list.filter((s) => letters.includes(s) || (s.size < typical * 1.6 && letters.some((l) => Math.hypot(l.x - s.x, l.y - s.y, l.z - s.z) < typical * 1.6)));
    const group = g.groups.length;
    g.groups.push(typical);
    // The walls and floors of the letters: small faces reached from the letters' outlines without crossing this face.
    const queue = [];
    for (const { c } of all) for (const e of c.e) { const o = borders[f][3 * e + 2]; if (o >= 0 && groupOf[o] < 0 && o !== f && faceSize[o] < typical * 2.5) { groupOf[o] = group; queue.push(o); } }
    while (queue.length) { const o = queue.pop(); for (let k = 2; k < borders[o].length; k += 3) { const q = borders[o][k]; if (q >= 0 && q !== f && groupOf[q] < 0 && faceSize[q] < typical * 1.6) { groupOf[q] = group; queue.push(q); } } }
  }
  findLooseLetters(g, borders, groupOf);
  return g.groups.length ? groupOf : null;
}

/**
 * Some programs merge everything of one color. Colored letters then lie in a shape of their own, cut loose from the face
 * around them. Three or more loose pieces of about the same size, close together and shaped like letters, are lettering.
 */
function findLooseLetters(g, borders, groupOf) {
  const { P } = g, nf = borders.length, seen = new Uint8Array(nf), pieces = [];
  for (let f = 0; f < nf; f++) {
    if (seen[f]) continue;
    const faces = [f], open = [];
    seen[f] = 1;
    for (let i = 0; i < faces.length; i++) { const l = borders[faces[i]]; for (let k = 0; k < l.length; k += 3) { const o = l[k + 2]; if (o < 0) open.push(l[k], l[k + 1]); else if (!seen[o]) { seen[o] = 1; faces.push(o); } } }
    if (!open.length || groupOf[f] >= 0) continue; // a closed solid isn't a loose piece
    let best = null;
    for (const c of chain(open, 2)) if (c.v.length > 3 && c.v[0] === c.v[c.v.length - 1]) { const s = shape(P, c.v); if (!best || s.size > best.size) best = s; }
    if (best && best.size < g.size * 0.35) pieces.push({ ...best, faces });
  }
  pieces.sort((a, b) => a.x - b.x);
  const up = pieces.map((_, i) => i), root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, words = new Map();
  for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) {
    const a = pieces[i], b = pieces[j], near = 1.6 * a.size;
    if (b.x - a.x > near) break;
    if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < Math.min(near, 1.6 * b.size) && a.size < 2.5 * b.size && b.size < 2.5 * a.size) up[root(i)] = root(j);
  }
  pieces.forEach((p, i) => { const k = root(i), l = words.get(k); l ? l.push(p) : words.set(k, [p]); });
  for (const word of words.values()) {
    if (word.length < 3 || word.filter((p) => p.fill < 0.86).length < 2) continue;
    const sizes = word.map((p) => p.size).sort((a, b) => a - b);
    for (const p of word) for (const f of p.faces) groupOf[f] = g.groups.length;
    g.groups.push(sizes[sizes.length >> 1]);
  }
}

function box(P, list, step, used) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < list.length; i += step) for (let u = 0; u < used; u++) for (let r = 0; r < 3; r++) { const q = P[3 * list[i + u] + r]; if (q < b[r]) b[r] = q; if (q > b[3 + r]) b[3 + r] = q; }
  return b[0] <= b[3] ? b : [0, 0, 0, 0, 0, 0];
}

/** Size, center, and how much of its own convex hull a closed loop fills (1 for a circle or a square, less for a letter). */
function shape(P, v) {
  const b = box(P, v, 1, 1), size = Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
  const x = (b[0] + b[3]) / 2, y = (b[1] + b[4]) / 2, z = (b[2] + b[5]) / 2;
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i + 1 < v.length; i++) {
    const p = 3 * v[i], q = 3 * v[i + 1], ax = P[p] - x, ay = P[p + 1] - y, az = P[p + 2] - z, bx = P[q] - x, by = P[q + 1] - y, bz = P[q + 2] - z;
    nx += ay * bz - az * by; ny += az * bx - ax * bz; nz += ax * by - ay * bx;
  }
  const n = Math.hypot(nx, ny, nz), area = n / 2;
  if (!(area > 0)) return { size, x, y, z, fill: 1 };
  nx /= n; ny /= n; nz /= n;
  const s = Math.abs(nx) < 0.8 ? [1, 0, 0] : [0, 1, 0]; // two directions in the loop's plane
  let ux = ny * s[2] - nz * s[1], uy = nz * s[0] - nx * s[2], uz = nx * s[1] - ny * s[0];
  const l = Math.hypot(ux, uy, uz); ux /= l; uy /= l; uz /= l;
  const wx = ny * uz - nz * uy, wy = nz * ux - nx * uz, wz = nx * uy - ny * ux, pts = [];
  for (let i = 0; i + 1 < v.length; i++) { const p = 3 * v[i], dx = P[p] - x, dy = P[p + 1] - y, dz = P[p + 2] - z; pts.push([dx * ux + dy * uy + dz * uz, dx * wx + dy * wy + dz * wz]); }
  return { size, x, y, z, fill: area / hullArea(pts) };
}

function hullArea(p) {
  p.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), half = (list) => {
    const h = [];
    for (const q of list) { while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); }
    h.pop();
    return h;
  };
  const h = [...half(p), ...half(p.reverse())];
  let a = 0;
  for (let i = 0; i < h.length; i++) { const q = h[(i + 1) % h.length]; a += h[i][0] * q[1] - q[0] * h[i][1]; }
  return Math.abs(a) / 2 || Infinity;
}

/**
 * Joins edges that share an end into long lines, stopping where three or more meet.
 * `list` holds an edge every `step` numbers, starting with its two points. Each line has its points `v` and its pieces `e`, as places in the list.
 */
export function chain(list, step) {
  const m = list.length / step, at = new Map();
  const add = (v, e) => { const l = at.get(v); l ? l.push(e) : at.set(v, [e]); };
  for (let e = 0; e < m; e++) { add(list[step * e], e); add(list[step * e + 1], e); }
  const used = new Uint8Array(m), out = [];
  const walk = (e, v) => {
    const points = [v], pieces = [];
    while (e >= 0 && !used[e]) {
      used[e] = 1; pieces.push(e);
      v = list[step * e] === v ? list[step * e + 1] : list[step * e];
      points.push(v);
      const l = at.get(v);
      e = l.length === 2 ? (l[0] === e ? l[1] : l[0]) : -1;
    }
    out.push({ v: Uint32Array.from(points), e: Uint32Array.from(pieces) });
  };
  for (const [v, l] of at) if (l.length !== 2) for (const e of l) if (!used[e]) walk(e, v);
  for (let e = 0; e < m; e++) if (!used[e]) walk(e, list[step * e]);
  return out;
}
