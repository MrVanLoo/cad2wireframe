// Made-up files for the tests. No real CAD in this repo.
import { zipSync, strToU8 } from '../web/vendor/fflate.js';
import { makeGlb, makeStl, box, round } from '../web/shapes.js';

/** A small two-joint "robot" in a zip laid out like Onshape's URDF export. Its arm is an STL and its base a GLB. */
export function urdfZip({ extra = '', files = {} } = {}) {
  const urdf = `<?xml version="1.0"?><robot name="toy">
    <link name="base"><visual><origin xyz="0 0 0" rpy="0 0 0"/><geometry><mesh filename="package://toy/meshes/base.glb"/></geometry></visual>${extra}</link>
    <link name="post"><visual><geometry><mesh filename="package://toy/meshes/post &amp; cap.stl"/></geometry></visual></link>
    <link name="empty"/>
    <joint name="j_lift" type="prismatic"><origin xyz="0 0 0.1" rpy="0 0 1.5707963267948966"/><parent link="base"/><child link="post"/></joint>
  </robot>`;
  return zipSync({
    'toy/urdf/toy.urdf': strToU8(urdf),
    'toy/meshes/base.glb': makeGlb([{ name: 'base', solid: box(0.4, 0.4, 0.1) }]),
    'toy/meshes/post & cap.stl': makeStl(box(0.2, 0.05, 0.3)),
    ...files,
  });
}

/** An ASCII STL of a solid. */
export function asciiStl(solid) {
  const facets = solid.flatMap((f) => Array.from({ length: f.idx.length / 3 }, (_, t) => ` facet normal 0 0 0\n  outer loop\n${[0, 1, 2].map((k) => { const i = 3 * f.idx[3 * t + k]; return `   vertex ${f.pos.slice(i, i + 3).map((v) => v.toExponential(6)).join(' ')}`; }).join('\n')}\n  endloop\n endfacet`));
  return strToU8(`solid made up\n${facets.join('\n')}\nendsolid\n`);
}

/** A plate, 1 thick, with letter-shaped pockets in its top. `text` is rows of a grid: # is a pocket. */
export function engravedPlate(rows, cell, width, depth) {
  const nx = Math.round(width / cell), ny = Math.round(depth / cell), x0 = Math.floor((nx - rows[0].length) / 2), y0 = Math.floor((ny - rows.length) / 2);
  const cut = (i, j) => rows[y0 + rows.length - 1 - j]?.[i - x0] === '#', quad = (f, points, n) => { const k = f.pos.length / 3; f.pos.push(...points.flat()); for (let i = 0; i < 4; i++) f.nrm.push(...n); f.idx.push(k, k + 1, k + 2, k, k + 2, k + 3); };
  const empty = () => ({ pos: [], nrm: [], idx: [] }), top = empty(), faces = [top], floor = 0.7, [bottom, ...sides] = box(width, depth, 1).slice(1);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = i * cell - width / 2, b = a + cell, c = j * cell - depth / 2, d = c + cell;
    if (!cut(i, j)) { quad(top, [[a, c, 1], [b, c, 1], [b, d, 1], [a, d, 1]], [0, 0, 1]); continue; }
    const pocket = empty();
    quad(pocket, [[a, c, floor], [b, c, floor], [b, d, floor], [a, d, floor]], [0, 0, 1]);
    faces.push(pocket);
    for (const [di, dj, p, q, n] of [[-1, 0, [a, d], [a, c], [1, 0, 0]], [1, 0, [b, c], [b, d], [-1, 0, 0]], [0, -1, [a, c], [b, c], [0, 1, 0]], [0, 1, [b, d], [a, d], [0, -1, 0]]]) {
      if (cut(i + di, j + dj)) continue;
      const wall = empty();
      quad(wall, [[...p, floor], [...q, floor], [...q, 1], [...p, 1]], n);
      faces.push(wall);
    }
  }
  return [...faces, bottom, ...sides];
}

/** Two flat sheets that touch along x = 0 but have different points there. `bend` lifts the far edge of the second. */
export function mismatchedSheets(bend) {
  const strip = (n, x, z) => {
    const f = { pos: [], nrm: [], idx: [] }, l = Math.hypot(x, z), up = x > 0 ? [-z / l, 0, x / l] : [z / l, 0, -x / l];
    for (let i = 0; i <= n; i++) { f.pos.push(0, i / n, 0, x, i / n, z); f.nrm.push(...up, ...up); }
    for (let i = 0; i < n; i++) f.idx.push(...(x > 0 ? [2 * i, 2 * i + 1, 2 * i + 3, 2 * i, 2 * i + 3, 2 * i + 2] : [2 * i, 2 * i + 3, 2 * i + 1, 2 * i, 2 * i + 2, 2 * i + 3]));
    return f;
  };
  return [strip(5, -1, 0), strip(7, 1, bend)];
}

export { makeGlb, makeStl, box, round };
