import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readModel, draw, toSVG, PENS, STYLES } from '../web/engine/index.js';
import { sampleRobot, prism } from '../web/shapes.js';
import { makeGlb, box, round } from './helpers.js';

const open = (parts) => readModel('a.glb', makeGlb(parts)), sample = () => draw(open(sampleRobot()));
const robot = sample(), byHand = Object.keys(PENS).filter((p) => p !== 'geometric');
const group = (svg, id) => [...(new RegExp(`<g id="${id}"[^>]*>([\\s\\S]*?)</g>`).exec(svg)?.[1] ?? '').matchAll(/ d="([^"]*)"/g)].flatMap((m) => m[1].split(/(?=M)/));

/** The points a path goes through, from its M, l, c and z commands. */
function points(d) {
  const out = [];
  let x = 0, y = 0;
  for (const [, c, rest] of d.matchAll(/([Mlcz])([^Mlcz]*)/g)) {
    const n = (rest.match(/-?(?:\d+\.?\d*|\.\d+)/g) || []).map(Number);
    if (c === 'M') { [x, y] = n; out.push([x, y]); } else for (let i = 0; c !== 'z' && i < n.length; i += c === 'c' ? 6 : 2) { const k = c === 'c' ? i + 4 : i; x += n[k]; y += n[k + 1]; out.push([x, y]); }
  }
  return out;
}

test('geometric is what you get when no line style is given', () => {
  for (const style of Object.keys(STYLES)) assert.equal(toSVG(robot, { style }).svg, toSVG(robot, { style, pen: 'geometric' }).svg);
  assert.throws(() => toSVG(robot, { pen: 'crayon' }), /no pen called crayon/);
});

for (const pen of byHand) test(`${pen}: same input, same output, with every setting`, () => {
  const again = sample(), seen = new Set();
  for (const style of Object.keys(STYLES)) {
    const options = { style, pen, color: '#c81e5a', thickness: 1.7 }, { svg, width, height, lines } = toSVG(robot, options);
    assert.equal(svg, toSVG(again, options).svg);
    assert.notEqual(svg, toSVG(robot, { ...options, thickness: 1 }).svg);
    seen.add(svg);
    assert.ok(lines > 50);
    // Real paths only: nothing a drawing program or a cutter would trip over
    assert.deepEqual([...new Set([...svg.matchAll(/<([a-zA-Z]+)/g)].map((m) => m[1]))].sort(), ['g', 'path', 'svg', 'title']);
    assert.doesNotMatch(svg, /NaN|undefined|Infinity|filter|url\(|href|style=/);
    const inks = new Set([...svg.matchAll(/(?:fill|stroke)="(#[^"]*)"/g)].map((m) => m[1]));
    assert.deepEqual([...inks], ['#c81e5a']);
    assert.equal(/id="hidden"/.test(svg), style === 'seethrough');
    const [x0, y0] = /viewBox="(\S+) (\S+)/.exec(svg).slice(1).map(Number);
    for (const [, d] of svg.matchAll(/ d="([^"]*)"/g)) for (const [x, y] of points(d)) assert.ok(x >= x0 && y >= y0 && x <= x0 + width && y <= y0 + height, `${x}, ${y} is outside the picture`);
  }
  assert.ok(seen.size >= 2);
});

test('geometric: blunt corners stay corners, and a coarse circle stays round', () => {
  const sided = (n) => Array.from({ length: n }, (_, i) => [Math.cos(i * 2 * Math.PI / n), Math.sin(i * 2 * Math.PI / n)]);
  const outline = (n) => group(toSVG(draw(open([{ name: 'a', solid: prism(sided(n), 0.4) }]), { pitch: 90 })).svg, 'outline').join('');
  // The longest curved piece. A corner may be rounded by a few units, which is too little to see.
  const curved = (d) => Math.max(0, ...[...d.matchAll(/c([^Mlcz]*)/g)].flatMap(([, rest]) => { const n = rest.match(/-?(?:\d+\.?\d*|\.\d+)/g).map(Number); return n.flatMap((_, i) => (i % 6 ? [] : [Math.hypot(n[i + 4], n[i + 5])])); }));
  assert.ok(curved(outline(12)) < 10);
  assert.ok(curved(outline(48)) > 50);
});

test('marker leaves no short line hanging in the air', () => {
  const { svg } = toSVG(robot, { pen: 'marker' }), lines = ['outline', 'edges', 'thin'].flatMap((id) => group(svg, id).map((d) => ({ p: points(d), closed: /z/.test(d), outline: id === 'outline' })));
  const near = ([x, y], self) => lines.some(({ p }) => p !== self && p.some(([c, d], i) => { if (!i) return false; const [a, b] = p[i - 1], u = c - a, v = d - b, t = Math.max(0, Math.min(1, ((x - a) * u + (y - b) * v) / (u * u + v * v || 1))); return Math.hypot(a + u * t - x, b + v * t - y) < 8; }));
  let short = 0;
  for (const { p, closed, outline } of lines) {
    const length = p.reduce((n, q, i) => n + (i ? Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);
    if (closed || outline || length > 40) continue;
    short++;
    assert.ok(near(p[0], p) && near(p[p.length - 1], p), `${p[0]} to ${p[p.length - 1]}`);
  }
  assert.ok(short);
});

for (const pen of byHand) test(`${pen}: blunt corners stay corners`, () => {
  const twelve = Array.from({ length: 12 }, (_, i) => [Math.cos(i * Math.PI / 6), Math.sin(i * Math.PI / 6)]);
  const { svg } = toSVG(draw(open([{ name: 'a', solid: prism(twelve, 0.4) }]), { pitch: 90 }), { pen });
  assert.ok(group(svg, 'outline').length >= 12);
});

test('marker lines meet at corners, and a long edge stays nearly straight', () => {
  const { svg } = toSVG(draw(open([{ name: 'a', solid: box(1, 1, 1) }]), { yaw: -45, pitch: 35 }), { pen: 'marker' });
  const lines = ['outline', 'edges', 'thin'].flatMap((id) => group(svg, id)).map(points), ends = lines.flatMap((p) => [p[0], p[p.length - 1]]);
  for (const [i, [x, y]] of ends.entries()) assert.ok(Math.min(...ends.filter((_, j) => j >> 1 !== i >> 1).map(([a, b]) => Math.hypot(a - x, b - y))) < 6);
  for (const p of lines) {
    const [a, b] = [p[0], p[p.length - 1]], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (const [x, y] of p) assert.ok(Math.abs((x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0])) / L < 4);
  }
});

test('a small hole stays round', () => {
  const { svg } = toSVG(draw(open([{ name: 'a', solid: round(1, 0.1, 0.02) }]), { pitch: 90, smallest: 0 }), { pen: 'marker' });
  const holes = group(svg, 'thin').concat(group(svg, 'edges'), group(svg, 'outline')).map(points).filter((p) => { const xs = p.map((q) => q[0]); return Math.max(...xs) - Math.min(...xs) < 60; });
  assert.ok(holes.length);
  for (const p of holes) {
    const c = [0, 1].map((r) => (Math.max(...p.map((q) => q[r])) + Math.min(...p.map((q) => q[r]))) / 2), d = p.map((q) => Math.hypot(q[0] - c[0], q[1] - c[1]));
    assert.ok(Math.min(...d) / Math.max(...d) > 0.85, `${Math.min(...d)} to ${Math.max(...d)}`);
  }
});

test('nothing in the engine is random', () => {
  const dir = new URL('../web/engine/', import.meta.url);
  for (const f of fs.readdirSync(dir)) assert.doesNotMatch(fs.readFileSync(new URL(f, dir), 'utf8').replace(/\/\/.*/g, ''), /Math\.random|Date\.now|new Date/, f);
});
