// Draws the cover from the sample robot, with the engine itself. Run it again after changing either one:
// node scripts/make-cover.mjs
import fs from 'node:fs';
import { readModel, draw, toSVG } from '../web/engine/index.js';
import { makeGlb, sampleRobot } from '../web/shapes.js';

const drawing = draw(readModel('sample.glb', makeGlb(sampleRobot())), { yaw: -52, pitch: 24, hidden: false });
const { svg, width, height } = toSVG(drawing, { style: 'bold', color: '#33235a', thickness: 2.2, title: 'A small robot with an arm' });
// White paper inside the outline. Every hole is traced too, so the color of the page shows through it.
const outline = [.../<g id="outline"[^>]*>([\s\S]*?)<\/g>/.exec(svg)[1].matchAll(/ d="([^"]*)"/g)].map((m) => m[1]).join('');
fs.writeFileSync(new URL('../web/cover.svg', import.meta.url), '<!-- Drawn by scripts/make-cover.mjs. Placeholder art: a student\'s drawing can replace this file. -->\n' +
  svg.replace(/(<\/title>\n)/, `$1<path d="${outline}" fill="#ffffff" fill-rule="evenodd"/>\n`));
console.log(width, height);
