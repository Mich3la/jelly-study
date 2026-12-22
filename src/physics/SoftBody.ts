/**
 * Volumetric soft body: a lattice of hexahedral cells solved with position-based dynamics.
 * Each cell has a corotated shape-matching term (elasticity, resists every mode including
 * hourglassing) and a determinant term (volume preservation).
 *
 * The detailed surface is embedded with quadratic B-splines, so it deforms with continuous
 * normals: no lattice creases, while affine motion is reproduced exactly.
 */
import { latticeOf, pieceSdf, type Lattice, type Piece } from '../geometry/piece';

export interface Weights { i: Int32Array; w: Float64Array }
export interface Params { shape: number; volume: number; damp: number; drag: number; tether: number; bob: number }

const S = [-1, 1];

export class SoftBody {
  readonly lat: Lattice;
  /** lattice node dims including one ghost layer on every side */
  readonly gx: number; readonly gy: number; readonly gz: number;
  readonly n: number;
  readonly rest: Float64Array;
  readonly x: Float64Array;
  readonly px: Float64Array;
  readonly v: Float64Array;
  private readonly cells: Int32Array;
  private readonly q: Float64Array;
  readonly m: number;
  private readonly nodeAt: Int32Array;
  private readonly ghosts: { slot: Int32Array; start: Int32Array; i: Int32Array; w: Float64Array };
  /** rgba32f lattice positions, read directly by the vertex shader */
  readonly tex: Float32Array;

  /** current and target placement (translation from rest space to the world) */
  readonly home: [number, number, number] = [0, 0, 0];
  readonly goal: [number, number, number] = [0, 0, 0];

  // contact spheres, inset from the surface
  readonly sn: number;
  readonly sr: number;
  private readonly si: Int32Array;
  private readonly sw: Float64Array;
  readonly sx: Float64Array;
  readonly box = new Float64Array(6);
  readonly from: [number, number, number] = [0, 0, 0];
  private readonly mean = [0, 0, 0];
  private flip = false;

  constructor(readonly piece: Piece, from?: SoftBody) {
    const L = (this.lat = latticeOf(piece.kind));
    const gx = (this.gx = L.cx + 3), gy = (this.gy = L.cy + 3), gz = (this.gz = L.cz + 3);
    this.nodeAt = new Int32Array(gx * gy * gz).fill(-1);
    const rest: number[] = [], cells: number[] = [];
    for (let k = 0; k < L.cz; k++) for (let j = 0; j < L.cy; j++) for (let i = 0; i < L.cx; i++) {
      if (!piece.cells[i + L.cx * (j + L.cy * k)]) continue;
      for (let c = 0; c < 8; c++) {
        const a = i + 1 + (c & 1), b = j + 1 + ((c >> 1) & 1), d = k + 1 + (c >> 2);
        const g = a + gx * (b + gy * d);
        if (this.nodeAt[g] < 0) {
          this.nodeAt[g] = rest.length / 3;
          rest.push(L.o[0] + (a - 1) * L.h, L.o[1] + (b - 1) * L.h, L.o[2] + (d - 1) * L.h);
        }
        cells.push(this.nodeAt[g]);
      }
    }
    this.rest = Float64Array.from(rest);
    this.n = rest.length / 3;
    this.m = cells.length / 8;
    this.cells = Int32Array.from(cells);
    this.x = this.rest.slice();
    this.px = this.rest.slice();
    this.v = new Float64Array(rest.length);
    this.q = new Float64Array(this.m * 4);
    for (let c = 0; c < this.m; c++) this.q[c * 4 + 3] = 1;
    this.tex = new Float32Array(gx * gy * gz * 4);
    this.ghosts = this.buildGhosts();

    // contact spheres from an even subset of surface vertices
    this.sr = Math.min(0.15, L.h * 0.55);
    const seen = new Set<number>(), si: number[] = [], sw: number[] = [];
    const P = piece.positions, N = piece.normals, step = this.sr * 1.75;
    for (let a = 0; a < P.length; a += 3) {
      const key = Math.round(P[a] / step) + 64 + 128 * (Math.round(P[a + 1] / step) + 64) + 16384 * (Math.round(P[a + 2] / step) + 64);
      if (seen.has(key)) continue;
      const r = this.sr, X = P[a] - N[a] * r, Y = P[a + 1] - N[a + 1] * r, Z = P[a + 2] - N[a + 2] * r;
      // only spheres that fit inside the solid: two flush cut faces then never overlap
      if (pieceSdf(piece.kind, piece.planes, X, Y, Z) > -0.8 * r) continue;
      const w = this.trilinear(X, Y, Z);
      if (w) { seen.add(key); si.push(...w.i); sw.push(...w.w); }
    }
    this.sn = si.length / 8;
    this.si = Int32Array.from(si);
    this.sw = Float64Array.from(sw);
    this.sx = new Float64Array(this.sn * 3);

    if (from) this.inherit(from);
    this.updateSpheres();
    this.writeTexture();
  }

  /** take over the motion of the body this piece was cut from (or duplicated from) */
  private inherit(p: SoftBody) {
    p.writeTexture();
    for (let g = 0; g < this.nodeAt.length; g++) {
      const a = this.nodeAt[g];
      if (a < 0) continue;
      const b = p.nodeAt[g];
      for (let d = 0; d < 3; d++) {
        this.x[a * 3 + d] = b >= 0 ? p.x[b * 3 + d] : p.tex[g * 4 + d];
        this.v[a * 3 + d] = b >= 0 ? p.v[b * 3 + d] : 0;
      }
    }
    this.px.set(this.x);
    for (let d = 0; d < 3; d++) { this.home[d] = p.home[d]; this.goal[d] = p.goal[d]; }
  }

  place(x: number, y: number, z: number) {
    const h = [x, y, z];
    for (let d = 0; d < 3; d++) { this.home[d] = this.goal[d] = h[d]; }
    for (let a = 0; a < this.x.length; a++) this.x[a] = this.px[a] = this.rest[a] + h[a % 3];
    this.v.fill(0);
    this.updateSpheres();
    this.writeTexture();
  }

  translate(x: number, y: number, z: number) {
    const h = [x, y, z];
    for (let d = 0; d < 3; d++) { this.home[d] += h[d]; this.goal[d] += h[d]; }
    for (let a = 0; a < this.x.length; a++) { this.x[a] += h[a % 3]; this.px[a] += h[a % 3]; }
    this.updateSpheres();
    this.writeTexture();
  }

  // ---------------------------------------------------------------- embedding

  /** Ghost nodes around the active lattice are affine-reproducing extrapolations of it. */
  private buildGhosts() {
    const { gx, gy, gz, nodeAt, rest } = this, h = this.lat.h, o = this.lat.o;
    const slot: number[] = [], start = [0], I: number[] = [], W: number[] = [];
    for (let k = 0; k < gz; k++) for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
      const g = i + gx * (j + gy * k);
      if (nodeAt[g] >= 0) continue;
      const near: number[] = [];
      let touches = false;
      for (let c = -2; c <= 2; c++) for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) {
        const I2 = i + a, J = j + b, K = k + c;
        if (I2 < 0 || J < 0 || K < 0 || I2 >= gx || J >= gy || K >= gz) continue;
        const nd = nodeAt[I2 + gx * (J + gy * K)];
        if (nd < 0) continue;
        near.push(nd);
        if (Math.abs(a) < 2 && Math.abs(b) < 2 && Math.abs(c) < 2) touches = true;
      }
      if (!touches) continue;
      const X = o[0] + (i - 1) * h, Y = o[1] + (j - 1) * h, Z = o[2] + (k - 1) * h;
      const A = new Float64Array(16), rows: number[][] = [], ws: number[] = [];
      for (const nd of near) {
        const r = [1, (rest[nd * 3] - X) / h, (rest[nd * 3 + 1] - Y) / h, (rest[nd * 3 + 2] - Z) / h];
        const d2 = r[1] * r[1] + r[2] * r[2] + r[3] * r[3], w = 1 / (d2 * d2);
        rows.push(r); ws.push(w);
        for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) A[a * 4 + b] += w * r[a] * r[b];
      }
      for (let a = 1; a < 4; a++) A[a * 5] += 1e-6;
      const l = solve4(A, [1, 0, 0, 0]);
      slot.push(g);
      near.forEach((nd, t) => {
        const r = rows[t];
        I.push(nd);
        W.push(ws[t] * (l[0] + l[1] * r[1] + l[2] * r[2] + l[3] * r[3]));
      });
      start.push(I.length);
    }
    return { slot: Int32Array.from(slot), start: Int32Array.from(start), i: Int32Array.from(I), w: Float64Array.from(W) };
  }

  /** publish lattice positions (active + ghost) for the GPU and for CPU picking */
  writeTexture() {
    const { nodeAt, tex, x, ghosts: G } = this;
    for (let g = 0; g < nodeAt.length; g++) {
      const a = nodeAt[g] * 3;
      if (a < 0) continue;
      tex[g * 4] = x[a]; tex[g * 4 + 1] = x[a + 1]; tex[g * 4 + 2] = x[a + 2];
    }
    for (let s = 0; s < G.slot.length; s++) {
      let X = 0, Y = 0, Z = 0;
      for (let e = G.start[s]; e < G.start[s + 1]; e++) {
        const a = G.i[e] * 3, w = G.w[e];
        X += w * x[a]; Y += w * x[a + 1]; Z += w * x[a + 2];
      }
      const t = G.slot[s] * 4;
      tex[t] = X; tex[t + 1] = Y; tex[t + 2] = Z;
    }
  }

  /** world position of a rest-space point, identical to the vertex shader's */
  embed(X: number, Y: number, Z: number, out: Float32Array | number[], at = 0) {
    const { gx, gy, tex } = this, { h, o } = this.lat;
    const u = (X - o[0]) / h + 1, v = (Y - o[1]) / h + 1, w = (Z - o[2]) / h + 1;
    const i = Math.round(u), j = Math.round(v), k = Math.round(w);
    const fu = u - i, fv = v - j, fw = w - k;
    let x = 0, y = 0, z = 0;
    for (let c = -1; c < 2; c++) {
      const wc = bs(c, fw);
      for (let b = -1; b < 2; b++) {
        const wb = wc * bs(b, fv);
        let t = (i - 1 + gx * (j + b + gy * (k + c))) * 4;
        for (let a = -1; a < 2; a++, t += 4) {
          const q = wb * bs(a, fu);
          x += q * tex[t]; y += q * tex[t + 1]; z += q * tex[t + 2];
        }
      }
    }
    out[at] = x; out[at + 1] = y; out[at + 2] = z;
  }

  /** the same spline embedding expressed as weights on active nodes only */
  weights(X: number, Y: number, Z: number): Weights {
    const { gx, gy, nodeAt, ghosts: G } = this, { h, o } = this.lat;
    const u = (X - o[0]) / h + 1, v = (Y - o[1]) / h + 1, w = (Z - o[2]) / h + 1;
    const i = Math.round(u), j = Math.round(v), k = Math.round(w), acc = new Map<number, number>();
    for (let c = -1; c < 2; c++) for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) {
      const g = i + a + gx * (j + b + gy * (k + c));
      const q = bs(a, u - i) * bs(b, v - j) * bs(c, w - k), nd = nodeAt[g];
      if (nd >= 0) { acc.set(nd, (acc.get(nd) ?? 0) + q); continue; }
      const s = G.slot.indexOf(g);
      if (s >= 0) for (let e = G.start[s]; e < G.start[s + 1]; e++) acc.set(G.i[e], (acc.get(G.i[e]) ?? 0) + q * G.w[e]);
    }
    return { i: Int32Array.from(acc.keys()), w: Float64Array.from(acc.values()) };
  }

  /** smooth falloff around a rest point: how a local pull is shared by nearby nodes */
  kernel(X: number, Y: number, Z: number, radius: number): Weights {
    const I: number[] = [], W: number[] = [];
    for (let a = 0; a < this.n; a++) {
      const d2 = (this.rest[a * 3] - X) ** 2 + (this.rest[a * 3 + 1] - Y) ** 2 + (this.rest[a * 3 + 2] - Z) ** 2;
      const t = 1 - d2 / (radius * radius);
      if (t > 0) { I.push(a); W.push(t * t); }
    }
    return { i: Int32Array.from(I), w: Float64Array.from(W) };
  }

  private trilinear(X: number, Y: number, Z: number): { i: number[]; w: number[] } | null {
    const { h, o } = this.lat, u = (X - o[0]) / h + 1, v = (Y - o[1]) / h + 1, w = (Z - o[2]) / h + 1;
    const i = Math.floor(u), j = Math.floor(v), k = Math.floor(w), I: number[] = [], W: number[] = [];
    for (let c = 0; c < 8; c++) {
      const a = c & 1, b = (c >> 1) & 1, d = c >> 2;
      const nd = this.nodeAt[i + a + this.gx * (j + b + this.gy * (k + d))];
      if (nd === undefined || nd < 0) return null;
      I.push(nd);
      W.push((a ? u - i : 1 - u + i) * (b ? v - j : 1 - v + j) * (d ? w - k : 1 - w + k));
    }
    return { i: I, w: W };
  }

  // ---------------------------------------------------------------- dynamics

  integrate(dt: number, p: Params) {
    const { x, px, v, rest, home } = this, drag = Math.exp(-p.drag * dt), k = p.tether * dt;
    // whole-body drift is damped separately, so internal vibration can linger
    const mean = this.mean, f = (1 - Math.exp(-p.bob * dt)) / this.n;
    mean[0] = mean[1] = mean[2] = 0;
    for (let a = 0; a < v.length; a += 3) { mean[0] += v[a]; mean[1] += v[a + 1]; mean[2] += v[a + 2]; }
    for (let a = 0; a < x.length; a += 3) for (let d = 0; d < 3; d++) {
      const e = a + d;
      let vel = (v[e] - mean[d] * f + k * (rest[e] + home[d] - x[e])) * drag;
      vel = vel > 40 ? 40 : vel < -40 ? -40 : vel;
      px[e] = x[e];
      x[e] += vel * dt;
    }
  }

  finish(dt: number) {
    const { x, px, v } = this, s = 1 / dt;
    for (let a = 0; a < x.length; a++) v[a] = (x[a] - px[a]) * s;
  }

  solveCells(p: Params) {
    const { x, px, cells, q, m } = this, h = this.lat.h, g = 1 / (4 * h), hh = h / 2;
    const ks = p.shape, kd = p.damp, kv = p.volume;
    this.flip = !this.flip;
    for (let cc = 0; cc < m; cc++) {
      const c = this.flip ? cc : m - 1 - cc, o = c * 8;
      // centroid, deformation gradient and mean displacement of the cell
      let X = 0, Y = 0, Z = 0, U = 0, V = 0, W = 0;
      let a00 = 0, a01 = 0, a02 = 0, a10 = 0, a11 = 0, a12 = 0, a20 = 0, a21 = 0, a22 = 0;
      for (let i = 0; i < 8; i++) {
        const n = cells[o + i] * 3, xx = x[n], yy = x[n + 1], zz = x[n + 2];
        const s0 = S[i & 1], s1 = S[(i >> 1) & 1], s2 = S[i >> 2];
        X += xx; Y += yy; Z += zz;
        U += xx - px[n]; V += yy - px[n + 1]; W += zz - px[n + 2];
        a00 += xx * s0; a01 += xx * s1; a02 += xx * s2;
        a10 += yy * s0; a11 += yy * s1; a12 += yy * s2;
        a20 += zz * s0; a21 += zz * s1; a22 += zz * s2;
      }
      X /= 8; Y /= 8; Z /= 8; U /= 8; V /= 8; W /= 8;
      a00 *= g; a01 *= g; a02 *= g; a10 *= g; a11 *= g; a12 *= g; a20 *= g; a21 *= g; a22 *= g;

      // rotation by warm-started quaternion iteration (robust under inversion)
      const Q = c * 4;
      let qx = q[Q], qy = q[Q + 1], qz = q[Q + 2], qw = q[Q + 3];
      let r00 = 1 - 2 * (qy * qy + qz * qz), r01 = 2 * (qx * qy - qw * qz), r02 = 2 * (qx * qz + qw * qy);
      let r10 = 2 * (qx * qy + qw * qz), r11 = 1 - 2 * (qx * qx + qz * qz), r12 = 2 * (qy * qz - qw * qx);
      let r20 = 2 * (qx * qz - qw * qy), r21 = 2 * (qy * qz + qw * qx), r22 = 1 - 2 * (qx * qx + qy * qy);
      let wx = r10 * a20 - r20 * a10 + r11 * a21 - r21 * a11 + r12 * a22 - r22 * a12;
      let wy = r20 * a00 - r00 * a20 + r21 * a01 - r01 * a21 + r22 * a02 - r02 * a22;
      let wz = r00 * a10 - r10 * a00 + r01 * a11 - r11 * a01 + r02 * a12 - r12 * a02;
      const tr = r00 * a00 + r10 * a10 + r20 * a20 + r01 * a01 + r11 * a11 + r21 * a21 + r02 * a02 + r12 * a12 + r22 * a22;
      const inv = 0.75 / (Math.abs(tr) + 1e-9); // 3/2 Newton step: exact for small rotations, so cells don't drag
      wx *= inv; wy *= inv; wz *= inv;
      const nx = qx + wx * qw + wy * qz - wz * qy, ny = qy + wy * qw + wz * qx - wx * qz;
      const nz = qz + wz * qw + wx * qy - wy * qx, nw = qw - wx * qx - wy * qy - wz * qz;
      const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
      qx = q[Q] = nx * l; qy = q[Q + 1] = ny * l; qz = q[Q + 2] = nz * l; qw = q[Q + 3] = nw * l;
      r00 = (1 - 2 * (qy * qy + qz * qz)) * hh; r01 = 2 * (qx * qy - qw * qz) * hh; r02 = 2 * (qx * qz + qw * qy) * hh;
      r10 = 2 * (qx * qy + qw * qz) * hh; r11 = (1 - 2 * (qx * qx + qz * qz)) * hh; r12 = 2 * (qy * qz - qw * qx) * hh;
      r20 = 2 * (qx * qz - qw * qy) * hh; r21 = 2 * (qy * qz + qw * qx) * hh; r22 = (1 - 2 * (qx * qx + qy * qy)) * hh;

      // volume: C = det F - 1, gradients from the cofactor matrix
      const c00 = a11 * a22 - a12 * a21, c01 = a12 * a20 - a10 * a22, c02 = a10 * a21 - a11 * a20;
      const c10 = a02 * a21 - a01 * a22, c11 = a00 * a22 - a02 * a20, c12 = a01 * a20 - a00 * a21;
      const c20 = a01 * a12 - a02 * a11, c21 = a02 * a10 - a00 * a12, c22 = a00 * a11 - a01 * a10;
      let C = a00 * c00 + a01 * c01 + a02 * c02 - 1;
      C = C > 0.6 ? 0.6 : C < -0.6 ? -0.6 : C;
      const g2 = 8 * g * g * (c00 * c00 + c01 * c01 + c02 * c02 + c10 * c10 + c11 * c11 + c12 * c12 + c20 * c20 + c21 * c21 + c22 * c22);
      const lam = (-C / (g2 + 1 / (h * h))) * kv * g;

      for (let i = 0; i < 8; i++) {
        const n = cells[o + i] * 3, s0 = S[i & 1], s1 = S[(i >> 1) & 1], s2 = S[i >> 2];
        const xx = x[n], yy = x[n + 1], zz = x[n + 2];
        x[n] += ks * (X + r00 * s0 + r01 * s1 + r02 * s2 - xx) + kd * (U - xx + px[n]) + lam * (c00 * s0 + c01 * s1 + c02 * s2);
        x[n + 1] += ks * (Y + r10 * s0 + r11 * s1 + r12 * s2 - yy) + kd * (V - yy + px[n + 1]) + lam * (c10 * s0 + c11 * s1 + c12 * s2);
        x[n + 2] += ks * (Z + r20 * s0 + r21 * s1 + r22 * s2 - zz) + kd * (W - zz + px[n + 2]) + lam * (c20 * s0 + c21 * s1 + c22 * s2);
      }
    }
  }

  // ---------------------------------------------------------------- contact

  updateSpheres() {
    const { x, si, sw, sx, sn, box } = this;
    box[0] = box[1] = box[2] = 1e9; box[3] = box[4] = box[5] = -1e9;
    for (let s = 0; s < sn; s++) {
      let X = 0, Y = 0, Z = 0;
      for (let e = s * 8, t = e + 8; e < t; e++) {
        const a = si[e] * 3, w = sw[e];
        X += w * x[a]; Y += w * x[a + 1]; Z += w * x[a + 2];
      }
      sx[s * 3] = X; sx[s * 3 + 1] = Y; sx[s * 3 + 2] = Z;
      if (X < box[0]) box[0] = X; if (Y < box[1]) box[1] = Y; if (Z < box[2]) box[2] = Z;
      if (X > box[3]) box[3] = X; if (Y > box[4]) box[4] = Y; if (Z > box[5]) box[5] = Z;
    }
  }

  /** move contact sphere s (and the nodes carrying it) by d */
  push(s: number, dx: number, dy: number, dz: number) {
    const { x, px, si, sw, sx } = this, r = 0.8; // most of the correction adds no velocity
    let w2 = 0;
    for (let e = s * 8, t = e + 8; e < t; e++) w2 += sw[e] * sw[e];
    for (let e = s * 8, t = e + 8; e < t; e++) {
      const a = si[e] * 3, w = sw[e] / w2;
      x[a] += dx * w; x[a + 1] += dy * w; x[a + 2] += dz * w;
      px[a] += dx * w * r; px[a + 1] += dy * w * r; px[a + 2] += dz * w * r;
    }
    sx[s * 3] += dx; sx[s * 3 + 1] += dy; sx[s * 3 + 2] += dz;
  }

  // ---------------------------------------------------------------- queries

  /** least-squares affine map rest -> world: columns of A and translation t */
  affine() {
    const { rest, x, n } = this;
    const c = [0, 0, 0], r = [0, 0, 0];
    for (let a = 0; a < n * 3; a++) { c[a % 3] += x[a] / n; r[a % 3] += rest[a] / n; }
    const M = new Float64Array(16), B = [new Float64Array(4), new Float64Array(4), new Float64Array(4)];
    for (let a = 0; a < n; a++) {
      const p = [rest[a * 3] - r[0], rest[a * 3 + 1] - r[1], rest[a * 3 + 2] - r[2]];
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) M[i * 4 + j] += p[i] * p[j];
        for (let d = 0; d < 3; d++) B[d][i] += p[i] * (x[a * 3 + d] - c[d]);
      }
    }
    M[15] = 1;
    const A = B.map((b) => solve4(M, Array.from(b)).slice(0, 3));
    return { A, t: c.map((v, d) => v - A[d][0] * r[0] - A[d][1] * r[1] - A[d][2] * r[2]) };
  }

  /** mean cell volume relative to rest */
  volumeRatio() {
    const { x, cells, m } = this, g = 1 / (4 * this.lat.h);
    let sum = 0;
    for (let c = 0; c < m; c++) {
      const F = new Float64Array(9);
      for (let i = 0; i < 8; i++) for (let d = 0; d < 3; d++) {
        const v = x[cells[c * 8 + i] * 3 + d] * g;
        F[d * 3] += v * S[i & 1]; F[d * 3 + 1] += v * S[(i >> 1) & 1]; F[d * 3 + 2] += v * S[i >> 2];
      }
      sum += F[0] * (F[4] * F[8] - F[5] * F[7]) - F[1] * (F[3] * F[8] - F[5] * F[6]) + F[2] * (F[3] * F[7] - F[4] * F[6]);
    }
    return sum / m;
  }

  /** largest node speed and distance from the settled pose */
  activity() {
    let s = 0;
    for (let a = 0; a < this.v.length; a++) s = Math.max(s, Math.abs(this.v[a]), Math.abs(this.rest[a] + this.home[a % 3] - this.x[a]) * 0.25);
    return s;
  }
}

function bs(k: number, f: number) {
  return k === 0 ? 0.75 - f * f : k < 0 ? 0.5 * (0.5 - f) * (0.5 - f) : 0.5 * (0.5 + f) * (0.5 + f);
}

function solve4(M: Float64Array, b: number[]): number[] {
  const A = Array.from({ length: 4 }, (_, i) => [M[i * 4], M[i * 4 + 1], M[i * 4 + 2], M[i * 4 + 3], b[i]]);
  for (let i = 0; i < 4; i++) {
    let p = i;
    for (let r = i + 1; r < 4; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]];
    const d = A[i][i] || 1e-12;
    for (let r = 0; r < 4; r++) if (r !== i) {
      const f = A[r][i] / d;
      for (let c = i; c < 5; c++) A[r][c] -= f * A[i][c];
    }
  }
  return A.map((r, i) => r[4] / (r[i] || 1e-12));
}
