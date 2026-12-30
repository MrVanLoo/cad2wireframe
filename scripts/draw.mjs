// Draws a file from the command line, to check the engine without the page.
// node scripts/draw.mjs <file> <output folder and name> [options as JSON]
import fs from 'node:fs';
import { readModel, draw, toSVG, STYLES, PENS } from '../web/engine/index.js';

const [file, out, json = '{}'] = process.argv.slice(2);
const options = JSON.parse(json);
let t = performance.now();
const model = readModel(file, new Uint8Array(fs.readFileSync(file)));
if (options.up) model.up = options.up;
const read = Math.round(performance.now() - t);
t = performance.now();
const drawing = draw(model, options);
console.log(`read ${read} ms, draw ${Math.round(performance.now() - t)} ms, up ${model.up}`, JSON.stringify(drawing.stats));
for (const style of Object.keys(STYLES)) {
  for (const pen of Object.keys(PENS)) {
    t = performance.now();
    const r = toSVG(drawing, { style, pen });
    fs.writeFileSync(`${out}-${style}${pen === 'geometric' ? '' : `-${pen}`}.svg`, r.svg);
    console.log(`${style}, ${pen}: ${r.lines} lines, ${Math.round(r.svg.length / 1024)} KB, ${Math.round(performance.now() - t)} ms`);
  }
}
