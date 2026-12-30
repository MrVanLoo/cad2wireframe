// Readers. Each one turns a file into { kind, up, parts: [{ name, geom, matrix }], triangles }.
// geom = { pos, nrm, idx, face }: one entry of `face` per triangle says which CAD face it came from.
// Onshape writes one glTF primitive per CAD face, so the real CAD edges are where two faces meet.
import { unzipSync, strFromU8 } from '../vendor/fflate.js';
import { identity, multiply, fromRpy, fromNode } from './math.js';

/** A problem the person can do something about. Its message is written for them. */
export class ModelError extends Error {}

export const LIMITS = { triangles: 12e6, uniqueTriangles: 6e6, unzippedBytes: 1.2e9, parts: 20000 };

const HELPER = /^origin[ _]?cube/i;

const tooBig = (n) => new ModelError(`This model is too big to draw here. It has ${(n / 1e6).toFixed(1)} million triangles (the small flat pieces that make up its surfaces). Export it again with the Resolution set to Coarse, or export just one part of it, such as one mechanism.`);

const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const FULL = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function base64(s) {
  const b = atob(s), o = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) o[i] = b.charCodeAt(i);
  return o;
}

/** Counts triangles from the file's table of contents, before anything big is built. */
function countGltf(g, seen = new Map()) {
  let total = 0, unique = 0, meshes = 0;
  const perMesh = (i) => {
    if (seen.has(i)) return seen.get(i);
    let n = 0;
    for (const p of g.meshes[i].primitives) if ((p.mode ?? 4) === 4) n += g.accessors[p.indices ?? p.attributes.POSITION].count / 3;
    seen.set(i, n);
    unique += n;
    return n;
  };
  walkGltf(g, (node) => { total += perMesh(node.mesh); meshes++; });
  return { total, unique, meshes };
}

function walkGltf(g, visit) {
  const roots = g.scenes?.[g.scene || 0]?.nodes ?? (g.nodes || []).map((_, i) => i).filter((i) => !g.nodes.some((n) => n.children?.includes(i)));
  const stack = roots.map((i) => [i, identity(), 0]).reverse();
  while (stack.length) {
    const [i, m, depth] = stack.pop(), n = g.nodes[i], w = multiply(m, fromNode(n));
    if (depth > 200) throw new ModelError("This file's parts are nested in a loop, so it can't be read. Try exporting it again.");
    if (n.mesh !== undefined) visit(n, w);
    for (const c of [...(n.children || [])].reverse()) stack.push([c, w, depth + 1]);
  }
}

function readGltf(g, bin) {
  const packed = (g.extensionsRequired || []).find((e) => /draco|meshopt/i.test(e));
  if (packed) throw new ModelError('This GLB is compressed in a way this page can\'t open. Export it straight from Onshape, or save it without "Draco" or "Meshopt" compression.');
  const buffers = (g.buffers || []).map((b) => {
    if (!b.uri) return bin;
    if (!b.uri.startsWith('data:')) throw new ModelError('This file keeps its shapes in a second file. Export it as GLB, which puts everything in one file.');
    return base64(b.uri.slice(b.uri.indexOf(',') + 1));
  });
  const accessor = (i) => {
    const a = g.accessors[i], v = g.bufferViews[a.bufferView], n = WIDTH[a.type], T = TYPES[a.componentType];
    const b = buffers[v.buffer], size = T.BYTES_PER_ELEMENT, from = (v.byteOffset || 0) + (a.byteOffset || 0), stride = v.byteStride || n * size;
    let o = new T(a.count * n);
    const bytes = new Uint8Array(o.buffer);
    if (stride === n * size) bytes.set(b.subarray(from, from + bytes.length));
    else for (let k = 0; k < a.count; k++) bytes.set(b.subarray(from + k * stride, from + k * stride + n * size), k * n * size);
    if (a.normalized) { const full = FULL[a.componentType]; o = Float32Array.from(o, (x) => Math.max(-1, x / full)); }
    return o;
  };
  const meshes = new Map(), out = [];
  walkGltf(g, (node, matrix) => {
    if (!meshes.has(node.mesh)) {
      meshes.set(node.mesh, g.meshes[node.mesh].primitives.filter((p) => (p.mode ?? 4) === 4).map((p) => ({
        pos: accessor(p.attributes.POSITION),
        nrm: p.attributes.NORMAL !== undefined ? accessor(p.attributes.NORMAL) : null,
        idx: p.indices !== undefined ? accessor(p.indices) : null,
      })));
    }
    out.push({ name: node.name || '', prims: meshes.get(node.mesh), matrix });
  });
  return out;
}

/** Joins primitives into one geometry, and numbers them as faces. */
function join(list) {
  let nv = 0, nt = 0, hasNormals = true;
  for (const { prims } of list) for (const p of prims) {
    nv += p.pos.length / 3;
    nt += Math.floor((p.idx ? p.idx.length : p.pos.length / 3) / 3);
    if (!p.nrm) hasNormals = false;
  }
  const pos = new Float32Array(nv * 3), nrm = hasNormals ? new Float32Array(nv * 3) : null, idx = new Uint32Array(nt * 3), face = new Uint32Array(nt);
  let v = 0, t = 0, f = 0;
  for (const { prims, matrix: m } of list) for (const p of prims) {
    const n = p.pos.length / 3, k = Math.floor((p.idx ? p.idx.length : n) / 3);
    for (let i = 0; i < n; i++) {
      const x = p.pos[3 * i], y = p.pos[3 * i + 1], z = p.pos[3 * i + 2];
      for (let r = 0; r < 3; r++) pos[3 * (v + i) + r] = m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r];
      if (nrm) {
        const a = p.nrm[3 * i], b = p.nrm[3 * i + 1], c = p.nrm[3 * i + 2];
        for (let r = 0; r < 3; r++) nrm[3 * (v + i) + r] = m[r] * a + m[4 + r] * b + m[8 + r] * c;
      }
    }
    for (let i = 0; i < 3 * k; i++) idx[3 * t + i] = v + (p.idx ? p.idx[i] : i);
    face.fill(f, t, t + k);
    v += n; t += k; f++;
  }
  return { pos, nrm, idx, face };
}

function glbChunks(bytes) {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || d.getUint32(0, true) !== 0x46546c67) throw new ModelError("This file's name ends in .glb, but it isn't a GLB inside. Export it from Onshape again.");
  if (d.getUint32(8, true) > bytes.length) throw new ModelError('This GLB is cut short. It may not have finished downloading. Try exporting it again.');
  const length = d.getUint32(12, true), start = 20 + length;
  return { json: JSON.parse(strFromU8(bytes.subarray(20, start))), bin: bytes.subarray(start + 8) };
}

/** The parts of one GLB or glTF, with repeated parts sharing one geometry. */
function gltfParts(json, bin) {
  const cache = new Map();
  return readGltf(json, bin).map(({ name, prims, matrix }) => {
    if (!cache.has(prims)) cache.set(prims, join([{ prims, matrix: identity() }]));
    return { name, geom: cache.get(prims), matrix };
  });
}

function checkSize({ total, unique, meshes }, limits) {
  if (total > limits.triangles || unique > limits.uniqueTriangles) throw tooBig(total);
  if (meshes > limits.parts) throw new ModelError(`This model has ${meshes.toLocaleString('en-US')} parts, which is too many to draw here. Export just one part of it, such as one mechanism.`);
}

function readGlb(bytes, limits) {
  const { json, bin } = glbChunks(bytes);
  checkSize(countGltf(json), limits);
  return { kind: 'glb', parts: gltfParts(json, bin) };
}

function readStlGeometry(bytes, limits) {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes.length >= 84 ? d.getUint32(80, true) : 0;
  let pos;
  if (n && bytes.length >= 84 + 50 * n && (bytes.length === 84 + 50 * n || !/^\s*solid/.test(strFromU8(bytes.subarray(0, 80), true)))) {
    if (n > limits.uniqueTriangles) throw tooBig(n);
    pos = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) pos[9 * i + k] = d.getFloat32(84 + 50 * i + 12 + 4 * k, true);
  } else {
    if (!/^\s*solid/.test(strFromU8(bytes.subarray(0, 80), true))) throw new ModelError("This STL can't be read. It may not have finished downloading. Try exporting it again.");
    if (bytes.length > 4e8) throw new ModelError('This STL is too big to open here. Export it again as a binary STL, or with the Resolution set to Coarse.');
    const values = [], vertex = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g, text = strFromU8(bytes);
    for (let m; (m = vertex.exec(text));) values.push(+m[1], +m[2], +m[3]);
    values.length -= values.length % 9;
    if (values.length / 9 > limits.uniqueTriangles) throw tooBig(values.length / 9);
    pos = Float32Array.from(values);
  }
  return join([{ prims: [{ pos, nrm: null, idx: null }], matrix: identity() }]);
}

// ---------- the zip from Onshape's URDF export ----------
const unescapeXml = (s) => s.replace(/&(lt|gt|quot|apos|amp);/g, (_, k) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[k]);
const attribute = (tag, name) => { const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag || ''); return m ? unescapeXml(m[1]) : null; };
const numbers = (s, otherwise) => (s ? s.trim().split(/\s+/).map(Number) : otherwise);
const originOf = (s) => { const tag = /<origin\b[^>]*>/.exec(s)?.[0]; return [numbers(attribute(tag, 'xyz'), [0, 0, 0]), numbers(attribute(tag, 'rpy'), [0, 0, 0])]; };

function unzip(bytes, limits) {
  let total = 0;
  try {
    return unzipSync(bytes, {
      filter: (f) => {
        if (!/\.(urdf|gltf|glb|stl)$/i.test(f.name) || f.name.startsWith('__MACOSX/')) return false;
        total += f.originalSize;
        if (total > limits.unzippedBytes) throw new ModelError('This zip is too big to open here. Export it again with the Resolution set to Coarse, or export just one mechanism.');
        return true;
      },
    });
  } catch (e) {
    if (e instanceof ModelError) throw e;
    throw new ModelError("This zip can't be opened. It may not have finished downloading. Try exporting it again.");
  }
}

function readZip(bytes, limits, stage) {
  stage('Unzipping');
  const files = unzip(bytes, limits), names = Object.keys(files), urdf = names.find((k) => /\.urdf$/i.test(k));
  if (!urdf) {
    const models = names.filter((k) => /\.(glb|stl)$/i.test(k));
    if (models.length === 1) return readModel(models[0], files[models[0]], { limits, stage });
    if (models.length) throw new ModelError(`This zip has ${models.length} models in it. Unzip it, then open one of them.`);
    throw new ModelError("This zip doesn't have a robot or a model in it. Use the zip from Onshape's URDF export, or open a GLB or STL file.");
  }
  stage('Reading the parts');
  const xml = strFromU8(files[urdf]).replace(/<!--[\s\S]*?-->/g, '');
  const joints = [...xml.matchAll(/<joint\b[^>]*>[\s\S]*?<\/joint>/g)].map(([s]) => ({
    parent: attribute(/<parent\b[^>]*>/.exec(s)?.[0], 'link'), child: attribute(/<child\b[^>]*>/.exec(s)?.[0], 'link'), matrix: fromRpy(...originOf(s)),
  }));
  const links = [...xml.matchAll(/<link\b([^>]*?)(?:\/>|>([\s\S]*?)<\/link>)/g)].map((m) => ({ name: attribute(m[1], 'name'), body: m[2] || '' }));
  const children = new Map(), pose = new Map(), isChild = new Set(joints.map((j) => j.child));
  for (const j of joints) children.has(j.parent) ? children.get(j.parent).push(j) : children.set(j.parent, [j]);
  const stack = links.filter((l) => !isChild.has(l.name)).map((l) => [l.name, identity()]);
  while (stack.length) {
    const [link, m] = stack.pop();
    if (pose.has(link)) continue;
    pose.set(link, m);
    for (const j of children.get(link) || []) stack.push([j.child, multiply(m, j.matrix)]);
  }
  const find = (path) => names.find((k) => k === path || k.endsWith('/' + path));
  const sources = new Map(), parts = [], size = { total: 0, unique: 0, meshes: 0 };
  let missing = 0;
  for (const link of links) for (const [visual] of link.body.matchAll(/<visual\b[\s\S]*?<\/visual>/g)) {
    const mesh = /<mesh\b[^>]*>/.exec(visual)?.[0], path = attribute(mesh, 'filename')?.replace(/^package:\/\/[^/]*\//, '').replace(/^(\.\/|file:\/\/)/, '');
    if (!path) continue;
    if (!sources.has(path)) {
      const key = find(path);
      if (!key) sources.set(path, null);
      else if (/\.stl$/i.test(key)) { const geom = readStlGeometry(files[key], limits), n = geom.face.length; size.unique += n; sources.set(path, { geom, n }); }
      else {
        const { json, bin } = /\.glb$/i.test(key) ? glbChunks(files[key]) : { json: JSON.parse(strFromU8(files[key])), bin: null };
        const count = countGltf(json);
        size.unique += count.unique;
        checkSize(size, limits);
        sources.set(path, { geom: join(readGltf(json, bin)), n: count.total });
      }
      if (key) delete files[key];
    }
    const source = sources.get(path);
    if (!source) { missing++; continue; }
    size.total += source.n;
    size.meshes++;
    checkSize(size, limits);
    const [xyz, rpy] = originOf(visual);
    parts.push({ name: path.split('/').pop().replace(/\.\w+$/, ''), geom: source.geom, matrix: multiply(pose.get(link.name) || identity(), fromRpy(xyz, rpy, numbers(attribute(mesh, 'scale'), [1, 1, 1]))) });
  }
  return { kind: 'urdf', parts, missing };
}

// ---------- which way is up ----------
/**
 * Onshape's "Export models oriented Y axis up" box turns a model, and the file doesn't say whether it was ticked.
 * Its shape usually does: with the box ticked, a part drawn the usual way sits right behind z = 0 and mostly above y = 0.
 * (cad2render's Render Booth uses the same rule.) A wrong guess is one button away from right.
 */
export function guessUp(lo, hi) {
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  if (!(size > 0)) return 'z';
  const near = 0.01 * size;
  return Math.abs(hi[2]) <= near && lo[2] < -near && hi[1] > near && hi[1] >= -lo[1] ? 'y' : 'z';
}

export function boundsOf(parts) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const { geom: { pos }, matrix: m } of parts) for (let i = 0; i < pos.length; i += 3) for (let r = 0; r < 3; r++) {
    const q = m[r] * pos[i] + m[4 + r] * pos[i + 1] + m[8 + r] * pos[i + 2] + m[12 + r];
    if (q < lo[r]) lo[r] = q;
    if (q > hi[r]) hi[r] = q;
    if (Number.isNaN(q)) return { lo: [q, q, q], hi: [q, q, q] };
  }
  return { lo, hi };
}

/** Reads a GLB, an STL, or the zip from Onshape's URDF export. Throws a ModelError with a message for the person. */
export function readModel(name, bytes, { limits = LIMITS, stage = () => {} } = {}) {
  const ext = name.toLowerCase().split('.').pop();
  let model;
  try {
    if (ext === 'glb') { stage('Reading the parts'); model = readGlb(bytes, limits); }
    else if (ext === 'stl') { stage('Reading the triangles'); model = { kind: 'stl', parts: [{ name: 'Part', geom: readStlGeometry(bytes, limits), matrix: identity() }] }; }
    else if (ext === 'zip') model = readZip(bytes, limits, stage);
    else if (['step', 'stp', 'x_t', 'sldprt', 'sldasm', 'iges', 'igs', 'obj', '3mf', 'gltf', 'dae', 'f3d'].includes(ext)) throw new ModelError(`This page can't open .${ext} files yet. In Onshape, export the model as GLB instead.`);
    else throw new ModelError('Choose a .glb file, a .stl file, or the .zip from an Onshape URDF export.');
  } catch (e) {
    if (e instanceof ModelError) throw e;
    if (e instanceof RangeError && /alloc|array buffer|invalid (typed )?array length/i.test(e.message)) throw new ModelError('This computer ran out of memory for this model. Close some tabs, or export it again with the Resolution set to Coarse.');
    throw new ModelError(`This file can't be read. It may be damaged, or made in a way this page doesn't know. Try exporting it again. (${e.message})`);
  }
  model.parts = model.parts.filter((p) => p.geom.idx.length);
  // Small cubes that robot teams put at the origin for their robot code. They float under the robot.
  if (model.parts.some((p) => !HELPER.test(p.name))) model.parts = model.parts.filter((p) => !HELPER.test(p.name));
  if (!model.parts.length) throw new ModelError("There are no solid shapes in this file, so there's nothing to draw.");
  model.triangles = model.parts.reduce((n, p) => n + p.geom.face.length, 0);
  const { lo, hi } = boundsOf(model.parts);
  if (![...lo, ...hi].every(Number.isFinite) || !(Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) > 0)) throw new ModelError("This file has broken measurements in it, so it can't be drawn. Try exporting it again.");
  model.bounds = { lo, hi };
  model.up ??= model.kind === 'urdf' ? 'z' : guessUp(lo, hi);
  return model;
}
