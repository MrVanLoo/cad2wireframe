import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readModel, draw, toSVG, preview, ModelError } from '../web/engine/index.js';
import { findEdges } from '../web/engine/edges.js';
import { sampleRobot, prism, hexagon, turn } from '../web/shapes.js';
import { strToU8, zipSync } from '../web/vendor/fflate.js';
import { urdfZip, asciiStl, engravedPlate, mismatchedSheets, makeGlb, makeStl, box, round } from './helpers.js';

const glb = (solid, options) => readModel('part.glb', makeGlb([{ name: 'part', solid }], options));
const all = (d) => [...d.paths.edge, ...d.paths.thin];
const lengthOf = (list, q) => list.reduce((s, l) => { for (let i = 2; i < l.length; i += 2) s += Math.hypot(l[i] - l[i - 2], l[i + 1] - l[i - 1]) / q; return s; }, 0);
const closed = (l) => Math.hypot(l[0] - l[l.length - 2], l[1] - l[l.length - 1]) < 2;
const refuses = (name, bytes, message, options) => assert.throws(() => readModel(name, bytes, options), (e) => { assert.ok(e instanceof ModelError, `${e.constructor.name}: ${e.message}`); assert.match(e.message, message); return true; });

test('a cube shows three inside edges, and three more behind', () => {
  const d = draw(glb(box(1, 1, 1)), { yaw: -45, pitch: 35 });
  assert.equal(d.paths.outline.length, 1);
  assert.equal(Math.round(lengthOf(all(d), d.q) / lengthOf(d.paths.hidden, d.q) * 10) / 10, 1);
  // Straight on, there is only the outline.
  const front = draw(glb(box(1, 1, 1)), { yaw: -90, pitch: 0 });
  assert.equal(all(front).length + front.paths.hidden.length, 0);
});

test('front, side and top show the right sides', () => {
  const model = glb(box(3, 2, 1)), shape = (yaw, pitch) => { const d = draw(model, { yaw, pitch }); return Math.round((d.width - 19) / (d.height - 19) * 10) / 10; };
  assert.equal(shape(-90, 0), 3);
  assert.equal(shape(0, 0), 2);
  assert.equal(shape(-90, 90), 1.5);
});

test('circles are closed', () => {
  const d = draw(glb(round(1, 1, 0.5)), { yaw: -45, pitch: 35 });
  assert.ok(all(d).some(closed), 'the hole is one closed line');
});

test('a small nut on a big plate keeps its corners', () => {
  const parts = [{ name: 'plate', solid: box(1, 1, 0.02) }, { name: 'nut', solid: prism(hexagon(0.008), 0.006), at: [0, 0, 0.02] }];
  const d = draw(readModel('a.glb', makeGlb(parts)), { yaw: -50, pitch: 35 });
  const near = all(d).filter((l) => Math.abs(l[0] / d.q - d.width / 2) < 20 && Math.abs(l[1] / d.q - d.height / 2) < 30);
  const ends = near.filter((l) => !closed(l)).flatMap((l) => [[l[0], l[1], l], [l[l.length - 2], l[l.length - 1], l]]);
  assert.ok(near.length >= 3);
  for (const [x, y, own] of ends) { // every loose end touches another line
    const gap = Math.min(...near.filter((l) => l !== own).flatMap((l) => { const o = []; for (let i = 2; i < l.length; i += 2) { const ux = l[i] - l[i - 2], uy = l[i + 1] - l[i - 1], f = Math.max(0, Math.min(1, ((x - l[i - 2]) * ux + (y - l[i - 1]) * uy) / (ux * ux + uy * uy || 1))); o.push(Math.hypot(x - l[i - 2] - f * ux, y - l[i - 1] - f * uy)); } return o; }));
    assert.ok(gap / d.q < 2, `a line stops ${(gap / d.q).toFixed(1)} units short`);
  }
});

test('small lettering is left out, and big lettering is drawn', () => {
  const rows = ['#...###.###.#.#', '#....#..#...#.#', '#....#..##..###', '#....#..#...#.#', '###..#..###.#.#'];
  const small = glb(engravedPlate(rows, 0.05, 20, 12)), big = glb(engravedPlate(rows, 0.5, 20, 12));
  assert.equal(all(draw(small, { yaw: -90, pitch: 60 })).length, 1, 'only the front edge');
  assert.ok(all(draw(big, { yaw: -90, pitch: 60 })).length > 10);
  assert.ok(small.parts[0].geom.groups.length === 1);
});

test('round holes are not mistaken for lettering', () => {
  const g = findEdges(glb(round(1, 1, 0.5)).parts[0].geom);
  assert.deepEqual(g.groups, []);
});

test('faces whose points do not line up get no stray line, unless they meet at an angle', () => {
  const seams = (bend) => findEdges(glb(mismatchedSheets(bend)).parts[0].geom).hard.flatMap((h) => [...h.v]).length;
  assert.ok(seams(0) < seams(1));
  const g = findEdges(glb(mismatchedSheets(0)).parts[0].geom);
  for (const h of g.hard) for (let i = 1; i < h.v.length; i++) assert.ok(g.P[3 * h.v[i]] !== 0 || g.P[3 * h.v[i - 1]] !== 0, 'no line along x = 0');
});

test('a border close to the angle limit is drawn whole or not at all', () => {
  // The second sheet twists: its angle to the first goes from 15 to 23 degrees along the shared edge.
  const n = 16, a = { pos: [], nrm: [], idx: [] }, b = { pos: [], nrm: [], idx: [] };
  for (let i = 0; i <= n; i++) {
    const t = (15 + 8 * i / n) * Math.PI / 180;
    a.pos.push(-1, i / n, 0, 0, i / n, 0); a.nrm.push(0, 0, 1, 0, 0, 1);
    b.pos.push(0, i / n, 0, Math.cos(t), i / n, -Math.sin(t)); b.nrm.push(Math.sin(t), 0, Math.cos(t), Math.sin(t), 0, Math.cos(t));
    if (i < n) for (const f of [a, b]) f.idx.push(2 * i, 2 * i + 1, 2 * i + 3, 2 * i, 2 * i + 3, 2 * i + 2);
  }
  const g = findEdges(glb([a, b]).parts[0].geom), along = g.hard.reduce((s, h) => { for (let i = 1; i < h.v.length; i++) if (g.P[3 * h.v[i]] === 0 && g.P[3 * h.v[i - 1]] === 0) s++; return s; }, 0);
  assert.ok(along === 0 || along === n, `${along} of ${n} pieces`);
});

test('a Y-up export gives the same drawing as a Z-up one', () => {
  // Onshape writes a part drawn from the origin back into +y
  const parts = [{ name: 'base', solid: box(3, 2, 0.5), at: [0, 1, 0] }, { name: 'post', solid: box(0.5, 0.5, 2), at: [1, 1.5, 0.5] }];
  const z = readModel('a.glb', makeGlb(parts)), y = readModel('a.glb', makeGlb(parts, { yUp: true }));
  assert.equal(z.up, 'z');
  assert.equal(y.up, 'y');
  const one = draw(z), two = draw(y);
  assert.ok(Math.abs(one.width - two.width) < 2 && Math.abs(one.height - two.height) < 2);
  assert.ok(Math.abs(lengthOf(all(one), one.q) - lengthOf(all(two), two.q)) < 20);
  // And when the guess is wrong, tipping it once fixes it.
  y.up = 'z';
  const tipped = draw(y, { tip: 1 });
  assert.ok(Math.abs(one.height - tipped.height) < 2);
});

test('an STL gives the same edges as a GLB, in both STL kinds', () => {
  const solid = prism(hexagon(10), 5), want = draw(glb(solid));
  for (const bytes of [makeStl(solid), asciiStl(solid)]) {
    const d = draw(readModel('Part.STL', bytes));
    assert.ok(Math.abs(lengthOf(all(d), d.q) - lengthOf(all(want), want.q)) < 5);
  }
});

test('the smooth side of a round STL has no lines on it', () => {
  const d = draw(readModel('a.stl', makeStl(round(10, 20))), { yaw: 10, pitch: 0 });
  assert.equal(all(d).length, 0);
});

test('a URDF zip puts each part on its joint', () => {
  const m = readModel('robot.zip', urdfZip());
  assert.equal(m.parts.length, 2);
  const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${a} is not ${b}`));
  near(m.bounds.lo, [-0.2, -0.2, 0]);
  near(m.bounds.hi, [0.2, 0.2, 0.4]); // the post stands on the base
  assert.equal(m.up, 'z');
});

test('helper cubes are left out, and missing shapes are counted', () => {
  const visual = (file) => `<visual><origin xyz="0 0 -1"/><geometry><mesh filename="package://toy/meshes/${file}"/></geometry></visual>`;
  const m = readModel('robot.zip', urdfZip({ extra: visual('origin_cube_1.stl') + visual('gone.stl'), files: { 'toy/meshes/origin_cube_1.stl': makeStl(box(0.02, 0.02, 0.02)) } }));
  assert.equal(m.parts.length, 2);
  assert.equal(m.missing, 1);
});

test('a zip with one model in it opens that model', () => {
  assert.equal(readModel('a.zip', zipSync({ 'part.stl': makeStl(box(1, 1, 1)) })).parts.length, 1);
  refuses('a.zip', zipSync({ 'a.stl': makeStl(box(1, 1, 1)), 'b.stl': makeStl(box(1, 1, 1)) }), /2 models/);
  refuses('a.zip', zipSync({ 'notes.txt': strToU8('hi') }), /doesn't have a robot or a model/);
});

test('small parts can be hidden, but never all of them', () => {
  const model = readModel('a.glb', makeGlb([{ name: 'big', solid: box(1, 1, 1) }, { name: 'tiny', solid: box(0.02, 0.02, 0.02), at: [0, 0, 1] }]));
  assert.equal(draw(model, { smallest: 0 }).stats.drawn, 2);
  assert.equal(draw(model, { smallest: 60 }).stats.drawn, 1);
  assert.equal(draw(model, { smallest: 1e6 }).stats.drawn, 1);
});

test('a model that is too big is refused before it is built, with advice', () => {
  const bytes = makeGlb([{ name: 'a', solid: box(1, 1, 1) }]), length = new DataView(bytes.buffer).getUint32(12, true);
  let json = new TextDecoder().decode(bytes.subarray(20, 20 + length));
  const huge = json.replace(/"componentType":5125,"count":6/, '"componentType":5125,"count":60000000');
  assert.notEqual(huge, json);
  json = strToU8(huge + ' '.repeat((4 - huge.length % 4) % 4));
  const out = new Uint8Array(bytes.length - length + json.length), d = new DataView(out.buffer);
  out.set(bytes.subarray(0, 20)); d.setUint32(8, out.length, true); d.setUint32(12, json.length, true); out.set(json, 20); out.set(bytes.subarray(20 + length), 20 + json.length);
  const t = performance.now();
  refuses('big.glb', out, /20\.0 million triangles.*Coarse/);
  assert.ok(performance.now() - t < 200);
  refuses('a.glb', bytes, /too big/, { limits: { triangles: 5, uniqueTriangles: 5, parts: 9 } });
  refuses('robot.zip', urdfZip(), /too big/, { limits: { triangles: 1e6, uniqueTriangles: 1e6, parts: 99, unzippedBytes: 100 } });
});

test('files that cannot be drawn get a message that helps', () => {
  refuses('robot.step', new Uint8Array(9), /\.step files yet.*GLB/);
  refuses('photo.jpg', new Uint8Array(9), /Choose a \.glb/);
  refuses('a.glb', strToU8('this is not a model at all'), /isn't a GLB inside/);
  refuses('a.glb', makeGlb([{ name: 'a', solid: box(1, 1, 1) }]).subarray(0, 900), /cut short/);
  refuses('a.stl', new Uint8Array(200), /can't be read|no solid shapes/);
  refuses('a.stl', makeStl(box(1, 1, 1)).subarray(0, 300), /can't be read/);
  refuses('a.zip', strToU8('PK nope'), /can't be opened/);
  refuses('a.glb', makeGlb([]), /no solid shapes/);
  const bad = box(1, 1, 1); bad[0].pos[0] = NaN;
  refuses('a.stl', makeStl(bad), /broken measurements/);
});

test('the SVG is well formed, and uses the chosen look', () => {
  const d = draw(readModel('s.glb', makeGlb(sampleRobot())));
  for (const style of ['clean', 'bold', 'seethrough']) {
    const { svg, lines, width, height } = toSVG(d, { style, color: '#c81e5a', thickness: 2, title: 'A <b> & "c"' });
    assert.ok(lines > 50 && width > 100 && height > 100);
    assert.doesNotMatch(svg, /NaN|Infinity|undefined/);
    assert.match(svg, /<title>A &lt;b&gt; &amp; &quot;c&quot;<\/title>/);
    assert.match(svg, /stroke="#c81e5a"/);
    assert.equal(/id="hidden"/.test(svg), style === 'seethrough');
    assert.doesNotMatch(svg, /<rect|background|fill="(?!none)/);
  }
  assert.throws(() => toSVG(d, { color: 'red" onload="x' }));
});

test('every view of the sample draws, with no line outside the picture', () => {
  const model = readModel('s.glb', makeGlb(sampleRobot()));
  for (const yaw of [-180, -90, -31, 0, 45, 90]) for (const pitch of [-90, -20, 0, 37, 90]) {
    const d = draw(model, { yaw, pitch });
    assert.ok(d.paths.outline.length > 0);
    for (const l of Object.values(d.paths).flat()) for (let i = 0; i < l.length; i += 2) assert.ok(l[i] >= 0 && l[i] / d.q <= d.width && l[i + 1] >= 0 && l[i + 1] / d.q <= d.height);
  }
});

test('repeated and turned parts keep one shape in memory', () => {
  const nut = prism(hexagon(1), 1), m = readModel('a.glb', makeGlb([{ name: 'a', solid: nut }, { name: 'b', solid: nut, at: [5, 0, 0], turned: turn('x', 90) }]));
  assert.equal(m.parts[0].geom, m.parts[1].geom);
});

test('the turning sketch is small, and has a direction for every line', () => {
  const p = preview(readModel('s.glb', makeGlb(sampleRobot())), 500);
  assert.ok(p.points.length / 6 <= 500 && p.points.length > 600);
  assert.equal(p.points.length, p.normals.length);
  assert.ok(p.points.every(Number.isFinite));
});

test('the engine has no page code and no network code in it', () => {
  const dir = new URL('../web/engine/', import.meta.url);
  for (const f of fs.readdirSync(dir)) {
    const code = fs.readFileSync(new URL(f, dir), 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(code, /\b(document|window|fetch|XMLHttpRequest|WebSocket|navigator|localStorage|postMessage)\b/, f);
  }
});

test('letters that were cut loose from their face, as when parts are merged by color, are left out until they can be read', () => {
  const at = (x) => { const p = [[0, 0], [3, 0], [3, 1], [1, 1], [1, 4], [0, 4]].map(([a, b]) => [x + a * 0.01, b * 0.01, 0.101]); return { pos: p.flat(), nrm: p.flatMap(() => [0, 0, 1]), idx: [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5] }; };
  const lines = (letters, count) => draw(readModel('a.glb', makeGlb([{ name: 'plate', solid: box(2, 1, 0.1) }, { name: 'letters', solid: Array.from({ length: count }, (_, i) => at(i * 0.05)) }])), { pitch: 90, smallest: 0, letters }).paths;
  const count = (p) => p.edge.length + p.thin.length;
  assert.equal(count(lines(1000, 4)), count(lines(1000, 0)));
  assert.ok(count(lines(1, 4)) > count(lines(1, 0)));
  assert.ok(count(lines(1000, 2)) > count(lines(1000, 0)), 'two pieces are not a word');
});
