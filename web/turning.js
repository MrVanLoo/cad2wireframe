// The quick sketch of the model that shows while someone turns it. The real drawing replaces it when they let go.
import { viewAxes, uprightMatrix } from './engine/draw.js';

export function sketch(canvas, { points, normals }, { view, up, color }) {
  const ratio = Math.min(2, window.devicePixelRatio || 1), W = Math.round(canvas.clientWidth * ratio), H = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const g = canvas.getContext('2d'), m = uprightMatrix(up, view.tip, view.roll), { right, up: high, toward } = viewAxes(view);
  // Each axis of the view, in the file's own space
  const into = (d) => [0, 4, 8].map((c) => m[c] * d[0] + m[c + 1] * d[1] + m[c + 2] * d[2]);
  const [ax, ay, az] = into(right), [bx, by, bz] = into(high), [cx, cy, cz] = into(toward), n = points.length / 6, at = new Float32Array(n * 4);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n * 2; i++) {
    const x = points[3 * i], y = points[3 * i + 1], z = points[3 * i + 2], u = at[2 * i] = ax * x + ay * y + az * z, v = at[2 * i + 1] = -(bx * x + by * y + bz * z);
    if (u < x0) x0 = u; if (u > x1) x1 = u; if (v < y0) y0 = v; if (v > y1) y1 = v;
  }
  g.globalAlpha = 1;
  g.clearRect(0, 0, W, H);
  const k = Math.min(W / (x1 - x0 || 1e-9), H / (y1 - y0 || 1e-9)) * 0.985, dx = W / 2 - k * (x0 + x1) / 2, dy = H / 2 - k * (y0 + y1) / 2;
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const p = 6 * i, one = cx * normals[p] + cy * normals[p + 1] + cz * normals[p + 2], two = cx * normals[p + 3] + cy * normals[p + 4] + cz * normals[p + 5];
    if (one <= 0 && two <= 0) continue; // on the far side
    g.moveTo(at[4 * i] * k + dx, at[4 * i + 1] * k + dy);
    g.lineTo(at[4 * i + 2] * k + dx, at[4 * i + 3] * k + dy);
  }
  g.strokeStyle = color;
  g.globalAlpha = n > 3000 ? 0.4 : 0.8; // a whole robot has many lines on top of each other
  g.lineWidth = ratio * 0.8;
  g.stroke();
}
