// 4x4 matrices, column-major, as Float64Array.
export const identity = () => Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

export function multiply(a, b) {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}

/** URDF origin: position, then roll, pitch and yaw in radians. */
export function fromRpy([x, y, z], [roll, pitch, yaw], [sx, sy, sz] = [1, 1, 1]) {
  const cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy_ = Math.sin(yaw);
  return Float64Array.from([
    cy * cp * sx, sy_ * cp * sx, -sp * sx, 0,
    (cy * sp * sr - sy_ * cr) * sy, (sy_ * sp * sr + cy * cr) * sy, cp * sr * sy, 0,
    (cy * sp * cr + sy_ * sr) * sz, (sy_ * sp * cr - cy * sr) * sz, cp * cr * sz, 0,
    x, y, z, 1,
  ]);
}

/** A glTF node's own transform. */
export function fromNode(n) {
  if (n.matrix) return Float64Array.from(n.matrix);
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1], t = n.translation || [0, 0, 0];
  return Float64Array.from([
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ]);
}

/** How much a matrix stretches lengths (the largest of its three axes). */
export const scaleOf = (m) => Math.max(Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10]));
