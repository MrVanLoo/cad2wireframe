// cad2wireframe's engine: CAD in, line drawing out. No page code and no graphics chip, so it runs the same in a page,
// a web worker or Node. The only outside code is fflate, for zips.
//
//   const model = readModel(fileName, bytes);          // GLB, STL, or the zip from an Onshape URDF export
//   const drawing = draw(model, { yaw: -55, pitch: 25 }); // the slow part: once per view
//   const { svg } = toSVG(drawing, { style: 'bold' });  // quick: once per style, color or thickness
export { readModel, ModelError, LIMITS } from './read.js';
export { draw, preview, viewAxes, uprightMatrix, DEFAULTS } from './draw.js';
export { toSVG, STYLES } from './svg.js';
export { PENS } from './pens.js';
