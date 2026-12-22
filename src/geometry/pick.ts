import type { SoftBody } from '../physics/SoftBody';

export interface Hit { body: SoftBody; t: number; rest: number[]; at: number[] }
interface Cache { stamp: number; p: Float32Array }
const caches = new WeakMap<SoftBody, Cache>();

/** Ray against the deformed surface; returns the exact rest-space point under the ray. */
export function pick(bodies: SoftBody[], o: number[], d: number[], stamp: number): Hit | null {
  let hit: Hit | null = null;
  for (const b of bodies) {
    if (!hitsBox(b.box, b.sr * 2.2, o, d)) continue;
    const { positions: R, index: I } = b.piece;
    let c = caches.get(b);
    if (!c) caches.set(b, (c = { stamp: -1, p: new Float32Array(R.length) }));
    const P = c.p;
    if (c.stamp !== stamp) { for (let v = 0; v < R.length; v += 3) b.embed(R[v], R[v + 1], R[v + 2], P, v); c.stamp = stamp; }
    let best = hit ? hit.t : Infinity;
    for (let t = 0; t < I.length; t += 3) {
      const A = I[t] * 3, B = I[t + 1] * 3, C = I[t + 2] * 3;
      const ax = P[A], ay = P[A + 1], az = P[A + 2];
      const ex = P[B] - ax, ey = P[B + 1] - ay, ez = P[B + 2] - az, fx = P[C] - ax, fy = P[C + 1] - ay, fz = P[C + 2] - az;
      const hx = d[1] * fz - d[2] * fy, hy = d[2] * fx - d[0] * fz, hz = d[0] * fy - d[1] * fx;
      const det = ex * hx + ey * hy + ez * hz;
      if (det < 1e-10) continue; // front faces only
      const sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az, u = (sx * hx + sy * hy + sz * hz) / det;
      if (u < 0 || u > 1) continue;
      const qx = sy * ez - sz * ey, qy = sz * ex - sx * ez, qz = sx * ey - sy * ex, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
      if (v < 0 || u + v > 1) continue;
      const T = (fx * qx + fy * qy + fz * qz) / det;
      if (T <= 0 || T >= best) continue;
      best = T;
      const w = 1 - u - v;
      hit = { body: b, t: T, rest: [0, 1, 2].map((k) => R[A + k] * w + R[B + k] * u + R[C + k] * v), at: [0, 1, 2].map((k) => o[k] + d[k] * T) };
    }
  }
  return hit;
}

function hitsBox(b: Float64Array, m: number, o: number[], d: number[]) {
  let lo = 0, hi = Infinity;
  for (let i = 0; i < 3; i++) {
    const inv = 1 / (d[i] || 1e-12), a = (b[i] - m - o[i]) * inv, c = (b[i + 3] + m - o[i]) * inv;
    lo = Math.max(lo, Math.min(a, c)); hi = Math.min(hi, Math.max(a, c));
  }
  return lo <= hi;
}
