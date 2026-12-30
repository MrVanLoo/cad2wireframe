// Made-up shapes, built from numbers: the sample robot on the page, the cover's drawing, and everything the tests use.
// A solid is a list of faces, like in an Onshape export: [{ pos, nrm, idx }].

const face = (points, normals) => { // a fan around the first point
  const idx = [];
  for (let i = 1; i + 1 < points.length; i++) idx.push(0, i, i + 1);
  return { pos: points.flat(), nrm: normals.flat(), idx };
};
const flat = (points) => {
  const [a, b, c] = points, u = b.map((v, i) => v - a[i]), w = c.map((v, i) => v - a[i]);
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n);
  return face(points, points.map(() => n.map((v) => v / l)));
};

/** A box centered on x and y, from z = 0 up. */
export const box = (x, y, z) => prism([[-x / 2, -y / 2], [x / 2, -y / 2], [x / 2, y / 2], [-x / 2, y / 2]], z);

/** Pushes a flat, convex shape up by `h`. Points go counterclockwise. */
export function prism(outline, h) {
  const up = outline.map(([x, y]) => [x, y, h]), down = outline.map(([x, y]) => [x, y, 0]);
  return [flat(up), flat([...down].reverse()), ...outline.map((_, i) => { const j = (i + 1) % outline.length; return flat([down[i], down[j], up[j], up[i]]); })];
}

export const hexagon = (r) => Array.from({ length: 6 }, (_, i) => [r * Math.cos(i * Math.PI / 3), r * Math.sin(i * Math.PI / 3)]);

/** A round bar, or a tube when it has an inner radius. `sides` is how many flat strips make the curve. */
export function round(r, h, inner = 0, sides = 48) {
  const at = (i, q, z) => [q * Math.cos(i / sides * 2 * Math.PI), q * Math.sin(i / sides * 2 * Math.PI), z];
  const wall = (q, out) => {
    const f = { pos: [], nrm: [], idx: [] };
    for (let i = 0; i <= sides; i++) for (const z of [0, h]) { f.pos.push(...at(i, q, z)); f.nrm.push(...at(i, out, 0)); }
    for (let i = 0; i < sides; i++) { const a = 2 * i; f.idx.push(...(out > 0 ? [a, a + 2, a + 3, a, a + 3, a + 1] : [a, a + 3, a + 2, a, a + 1, a + 3])); }
    return f;
  };
  const cap = (z, up) => {
    const f = { pos: [], nrm: [], idx: [] };
    for (let i = 0; i <= sides; i++) for (const q of [inner, r]) { f.pos.push(...at(i, q, z)); f.nrm.push(0, 0, up); }
    for (let i = 0; i < sides; i++) { const a = 2 * i; f.idx.push(...(up > 0 ? [a, a + 1, a + 3, a, a + 3, a + 2] : [a, a + 3, a + 1, a, a + 2, a + 3])); }
    return f;
  };
  return [cap(h, 1), cap(0, -1), wall(r, 1), ...(inner ? [wall(inner, -1)] : [])];
}

/** Quaternion for a turn of `degrees` around x, y or z. */
export const turn = (axis, degrees) => { const a = degrees * Math.PI / 360, q = [0, 0, 0, Math.cos(a)]; q['xyz'.indexOf(axis)] = Math.sin(a); return q; };

/**
 * Packs parts into a GLB, one primitive per face, as Onshape does. A part is { name, solid, at, turned }.
 * With `yUp`, the file is written the way Onshape does when "Y axis up" is ticked.
 */
export function makeGlb(parts, { yUp = false } = {}) {
  const chunks = [], json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Assembly', children: [] }], meshes: [], accessors: [], bufferViews: [], buffers: [] };
  let offset = 0;
  const store = (array, type) => {
    const bytes = new Uint8Array(array.buffer), n = array.length / (type === 'VEC3' ? 3 : 1);
    json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length });
    json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: array instanceof Float32Array ? 5126 : 5125, count: n, type });
    chunks.push(bytes);
    offset += bytes.length;
    return json.accessors.length - 1;
  };
  if (yUp) json.nodes[0].rotation = turn('x', -90);
  const meshes = new Map();
  for (const { name, solid, at = [0, 0, 0], turned } of parts) {
    if (!meshes.has(solid)) {
      meshes.set(solid, json.meshes.length);
      json.meshes.push({ primitives: solid.map((f) => ({ attributes: { POSITION: store(Float32Array.from(f.pos), 'VEC3'), ...(f.nrm ? { NORMAL: store(Float32Array.from(f.nrm), 'VEC3') } : {}) }, indices: store(Uint32Array.from(f.idx), 'SCALAR') })) });
    }
    json.nodes[0].children.push(json.nodes.length);
    json.nodes.push({ name, mesh: meshes.get(solid), translation: at, ...(turned ? { rotation: turned } : {}) });
  }
  json.buffers.push({ byteLength: offset });
  let text = JSON.stringify(json);
  text += ' '.repeat((4 - text.length % 4) % 4);
  const head = new TextEncoder().encode(text), out = new Uint8Array(28 + head.length + offset), d = new DataView(out.buffer);
  [0x46546c67, 2, out.length, head.length, 0x4e4f534a].forEach((v, i) => d.setUint32(4 * i, v, true));
  out.set(head, 20);
  d.setUint32(20 + head.length, offset, true);
  d.setUint32(24 + head.length, 0x004e4942, true);
  let p = 28 + head.length;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

/** A binary STL of one solid. */
export function makeStl(solid) {
  const n = solid.reduce((s, f) => s + f.idx.length / 3, 0), out = new Uint8Array(84 + 50 * n), d = new DataView(out.buffer);
  d.setUint32(80, n, true);
  let p = 84;
  for (const f of solid) for (let i = 0; i < f.idx.length; i += 3, p += 50) for (let k = 0; k < 3; k++) for (let r = 0; r < 3; r++) d.setFloat32(p + 12 + 12 * k + 4 * r, f.pos[3 * f.idx[i + k] + r], true);
  return out;
}

/** The sample: a small robot with an arm. It isn't anyone's real robot. Sizes are in meters, and it faces -y. */
export function sampleRobot() {
  const parts = [], add = (name, solid, at, turned) => parts.push({ name, solid, at, turned });
  const side = box(0.05, 0.7, 0.05), end = box(0.5, 0.05, 0.05), wheel = round(0.075, 0.035, 0.052), hub = round(0.02, 0.04), disc = round(0.052, 0.012);
  const nut = prism(hexagon(0.011), 0.012), post = box(0.04, 0.05, 0.42), motor = round(0.03, 0.09), plate = box(0.4, 0.42, 0.008), roller = round(0.028, 0.05, 0.012);
  add('Left rail', side, [-0.275, 0, 0.08]);
  add('Right rail', side, [0.275, 0, 0.08]);
  for (const y of [-0.325, 0.325]) add('Cross rail', end, [0, y, 0.08]);
  add('Floor', plate, [0, 0.05, 0.13]);
  for (const s of [-1, 1]) {
    for (const y of [-0.24, 0, 0.24]) {
      const x = s > 0 ? 0.31 : -0.345;
      add('Wheel', wheel, [x, y, 0.075], turn('y', 90));
      add('Hub', hub, [s > 0 ? 0.31 : -0.35, y, 0.075], turn('y', 90));
      add('Wheel disc', disc, [s > 0 ? 0.318 : -0.33, y, 0.075], turn('y', 90));
    }
    add('Tower', post, [s * 0.11, 0.12, 0.138]);
    add('Bearing', round(0.034, 0.012), [s > 0 ? 0.13 : -0.142, 0.12, 0.5], turn('y', 90));
    add('Shaft nut', nut, [s > 0 ? 0.142 : -0.154, 0.12, 0.5], turn('y', 90));
    for (const z of [0.17, 0.21]) add('Nut', nut, [s > 0 ? 0.13 : -0.142, 0.12, z], turn('y', 90));
  }
  add('Shaft', round(0.01, 0.26), [-0.13, 0.12, 0.5], turn('y', 90));
  add('Tower motor', motor, [0.13, 0.12, 0.3], turn('y', 90));
  add('Battery', box(0.18, 0.08, 0.13), [0, 0.24, 0.138]);
  const lean = 62, along = (d) => [0, 0.12 - d * Math.sin(lean * Math.PI / 180), 0.5 + d * Math.cos(lean * Math.PI / 180)];
  add('Arm', box(0.06, 0.05, 0.62), along(-0.1), turn('x', lean));
  add('Inner arm', box(0.04, 0.034, 0.16), along(0.5), turn('x', lean));
  add('Gripper bar', box(0.24, 0.04, 0.04), along(0.63), turn('x', lean));
  for (const s of [-1, 1]) add('Gripper side', box(0.012, 0.09, 0.16), [s * 0.12, along(0.63)[1], along(0.63)[2]], turn('x', lean));
  const [, ry, rz] = along(0.76);
  add('Roller shaft', round(0.008, 0.264), [-0.132, ry, rz], turn('y', 90));
  for (const x of [-0.105, -0.025, 0.055]) add('Roller', roller, [x, ry, rz], turn('y', 90));
  return parts;
}
