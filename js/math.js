// Small vector / matrix helpers. Matrices are column-major Float32Array, as WebGL expects.

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a) => {
  const l = length(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export const deg = (d) => (d * Math.PI) / 180;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOut = (t) => 1 - Math.pow(1 - t, 3);
// Frame-rate independent exponential approach of `a` to `b`.
export const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));

const mat3 = (c0x, c0y, c0z, c1x, c1y, c1z, c2x, c2y, c2z) =>
  new Float32Array([c0x, c0y, c0z, c1x, c1y, c1z, c2x, c2y, c2z]);

export const rotX = (a) => {
  const c = Math.cos(a), s = Math.sin(a);
  return mat3(1, 0, 0, 0, c, s, 0, -s, c);
};
export const rotY = (a) => {
  const c = Math.cos(a), s = Math.sin(a);
  return mat3(c, 0, -s, 0, 1, 0, s, 0, c);
};
export const rotZ = (a) => {
  const c = Math.cos(a), s = Math.sin(a);
  return mat3(c, s, 0, -s, c, 0, 0, 0, 1);
};
export const mul3 = (a, b) => {
  const out = new Float32Array(9);
  for (let j = 0; j < 3; j++) {
    const x = b[j * 3], y = b[j * 3 + 1], z = b[j * 3 + 2];
    out[j * 3] = a[0] * x + a[3] * y + a[6] * z;
    out[j * 3 + 1] = a[1] * x + a[4] * y + a[7] * z;
    out[j * 3 + 2] = a[2] * x + a[5] * y + a[8] * z;
  }
  return out;
};

export function viewMatrix(right, up, fwd, pos) {
  return new Float32Array([
    right[0], up[0], -fwd[0], 0,
    right[1], up[1], -fwd[1], 0,
    right[2], up[2], -fwd[2], 0,
    -dot(right, pos), -dot(up, pos), dot(fwd, pos), 1,
  ]);
}

export function perspectiveMatrix(tanHalf, aspect, near, far) {
  const f = 1 / tanHalf;
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ]);
}
