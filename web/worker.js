// Does the slow work away from the page, so the page never freezes. It only ever talks to the page.
import { readModel, ModelError, draw, preview, toSVG } from './engine/index.js';

let model = null, drawing = null, title = '';

const jobs = {
  async open({ file, name }) {
    model = drawing = null;
    title = name.replace(/\.\w+$/, '');
    const stage = (text) => postMessage({ stage: text });
    if (file.size > 1.5e9) throw new ModelError('This file is too big to open here. Export it again with the Resolution set to Coarse, or export just one part of it.');
    stage('Opening the file');
    model = readModel(name, new Uint8Array(await file.arrayBuffer()), { stage });
    stage('Finding the edges');
    const turning = preview(model);
    return { turning, up: model.up, kind: model.kind, bounds: model.bounds, parts: model.parts.length, triangles: model.triangles, missing: model.missing || 0 };
  },
  draw({ view, look }) {
    drawing = draw(model, view);
    return { ...jobs.look({ look }), stats: drawing.stats };
  },
  look({ look }) { return toSVG(drawing, { ...look, title: `Line drawing of ${title}` }); },
};

onmessage = async ({ data }) => {
  try {
    const result = await jobs[data.job](data);
    postMessage({ id: data.id, result }, result.turning ? [result.turning.points.buffer, result.turning.normals.buffer] : []);
  } catch (e) {
    const memory = e instanceof RangeError && /alloc|array length/i.test(e.message);
    postMessage({ id: data.id, error: e instanceof ModelError ? e.message : memory
      ? 'This computer ran out of memory for this model. Close some tabs, or export it again with the Resolution set to Coarse.'
      : `Something went wrong while drawing this model. (${e.message})` });
  }
};
postMessage({ ready: true });
