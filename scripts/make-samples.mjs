// Draws the small picture on each line style's button, with the engine itself. Run it again after changing a line style:
// node scripts/make-samples.mjs
import fs from 'node:fs';
import { readModel, draw, toSVG, PENS } from '../web/engine/index.js';
import { makeGlb, box, round } from '../web/shapes.js';

const parts = [
  { name: 'block', solid: box(3, 2, 0.9) },
  { name: 'post', solid: round(0.62, 0.8, 0.3), at: [0, 0, 0.9] },
];
const big = draw(readModel('sample.glb', makeGlb(parts)), { yaw: -55, pitch: 32 });
// A button is small, so this is a drawing one seventh the usual size, with lines as thick as usual.
const n = 7, drawing = { ...big, q: big.q * n, width: big.width / n, height: big.height / n, tone: { at: (x, y) => big.tone.at(x * n, y * n) } };
fs.mkdirSync(new URL('../web/pens/', import.meta.url), { recursive: true });
for (const pen of Object.keys(PENS)) {
  const { svg } = toSVG(drawing, { pen, thickness: pen === 'marker' ? 1 : 1.3, title: `${pen} sample` });
  fs.writeFileSync(new URL(`../web/pens/${pen}.svg`, import.meta.url), svg);
  console.log(pen, svg.length);
}
