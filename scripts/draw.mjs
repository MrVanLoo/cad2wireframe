// Draws a file from the command line, to check the engine without the page.
// node scripts/draw.mjs <file> <output folder and name> [options as JSON]
import fs from 'node:fs';
import { readModel, draw, toSVG, STYLES } from '../web/engine/index.js';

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
  const r = toSVG(drawing, { style });
  fs.writeFileSync(`${out}-${style}.svg`, r.svg);
  console.log(`${style}: ${r.lines} lines, ${Math.round(r.svg.length / 1024)} KB`);
}
