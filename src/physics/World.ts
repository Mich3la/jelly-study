/** Steps all bodies together: grabs, contacts, the floor and the skewer. */
import type { Params, SoftBody, Weights } from './SoftBody';

export const FLOOR = -1.78;
export const DT = 1 / 480;
const MAX_STEPS = 16; // per frame; beyond this time slows down instead of spiralling

interface Grab { body: SoftBody; point: Weights; kernel: Weights; gain: number; start: number[]; want: number[]; at: number[]; }
interface Pin { body: SoftBody; point: Weights; kernel: Weights; gain: number }
export interface Stick { a: number[]; b: number[]; va: number[]; vb: number[]; home: { x: number; y: number; z0: number; z1: number }; grip: number }

const MAX_PULL = 1.25;
const GLIDE = 1.3;
const ease = (t: number) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };

export class World {
  bodies: SoftBody[] = [];
  stick: Stick | null = null;
  private pins: Pin[] = [];
  private grabs = new Map<number, Grab>();
  private acc = 0;
  private transit = 0;
  private transitMode: 'stack' | 'free' = 'free';
  private shakeT = 0;
  private shakeN = 0;
  private quiet = 0;
  firmness = 0.6;
  damping = 0.4;
  timeScale = 1;
  // candidate contact pairs, rebuilt once per frame
  private pairs = new Int32Array(4 * 4096);
  private np = 0;
  private hash = new Int32Array(4097);
  private items = new Int32Array(2048);
  private flat = new Int32Array(2 * 2048);

  get asleep() { return this.quiet > 30 && !this.grabs.size && this.transit <= 0; }
  wake() { this.quiet = 0; }

  params(): Params {
    // firmness 0..1 → elastic rate, always firm enough to hold its silhouette
    const w = 260 * Math.pow(3, this.firmness);
    const k = (w * DT) ** 2;
    return {
      shape: k / (1 + k),
      volume: 0.35,
      damp: 0.001 + 0.012 * this.damping,
      drag: 1 + 9 * this.damping,
      tether: 140 + 130 * this.firmness,
      bob: 1.5 + 4 * this.damping,
    };
  }

  // ------------------------------------------------------------------ grab
  grab(id: number, body: SoftBody, rest: number[], at: number[]) {
    const point = body.weights(rest[0], rest[1], rest[2]);
    const kernel = body.kernel(rest[0], rest[1], rest[2], body.lat.h * 2.6);
    this.grabs.set(id, { body, point, kernel, gain: gain(point, kernel), start: at.slice(), want: at.slice(), at: at.slice() });
    this.wake();
  }
  drag(id: number, to: number[]) {
    const g = this.grabs.get(id);
    if (!g) return;
    // pull saturates smoothly so nothing can be stretched past its structure
    const d = to.map((v, i) => v - g.start[i]), l = Math.hypot(d[0], d[1], d[2]) || 1;
    const max = MAX_PULL * Math.min(1, (g.body.piece.max[1] - g.body.piece.min[1]) / 2.2 + 0.15);
    const s = (max * Math.tanh(l / max)) / l;
    for (let i = 0; i < 3; i++) g.want[i] = g.start[i] + d[i] * s;
    this.wake();
  }
  release(id: number) { this.grabs.delete(id); this.wake(); }
  releaseAll() { this.grabs.clear(); }
  releaseBody(b: SoftBody) { for (const [k, g] of this.grabs) if (g.body === b) this.grabs.delete(k); }
  get grabbing() { return this.grabs.size > 0; }

  shake() { this.shakeN = 5; this.shakeT = 0; this.wake(); }
  private kick() {
    const s = this.shakeN % 2 ? 1 : -1, amp = 3.4 * (0.5 + this.shakeN / 10);
    this.bodies.forEach((b, n) => {
      const cy = b.home[1] + b.piece.center[1], a = n * 1.7;
      for (let i = 0; i < b.x.length; i += 3) {
        const t = (b.x[i + 1] - cy) * 0.55;
        b.v[i] += s * amp * (0.75 + t);
        b.v[i + 1] += amp * 0.35 * Math.cos(a + this.shakeN * 2.1);
        b.v[i + 2] += s * amp * 0.5 * (Math.sin(a + 1) * 0.6 + t);
      }
    });
  }

  // ------------------------------------------------------------------ stick
  /** Bodies glide to their goals; contacts pause until they are clear of each other. */
  beginTransit(mode: 'stack' | 'free') {
    this.transit = GLIDE; this.transitMode = mode; this.wake();
    for (const b of this.bodies) for (let d = 0; d < 3; d++) b.from[d] = b.home[d];
  }
  get travelling() { return this.transit > 0; }

  setStick(home: Stick['home'] | null) {
    this.pins = [];
    if (!home) { this.stick = null; this.wake(); return; }
    if (this.stick) this.stick.home = home;
    else this.stick = { a: [home.x, home.y, home.z0], b: [home.x, home.y, home.z1], va: [0, 0, 0], vb: [0, 0, 0], home, grip: 0 };
    this.stick.grip = 0;
    for (const body of this.bodies) {
      const { center: c, min, max } = body.piece, r = Math.max(0.3, body.lat.h * 1.5);
      const t = Math.min(c[2] - min[2], max[2] - c[2]) * 0.6;
      for (const z of [-t, t]) {
        const point = body.weights(c[0], c[1], c[2] + z), kernel = body.kernel(c[0], c[1], c[2] + z, r);
        this.pins.push({ body, point, kernel, gain: gain(point, kernel) });
      }
    }
    this.wake();
  }

  // ------------------------------------------------------------------ step
  /** advance by real seconds; returns true when anything moved */
  advance(seconds: number): boolean {
    if (this.asleep) return false;
    this.acc = Math.min(this.acc + seconds * this.timeScale, MAX_STEPS * DT);
    const steps = Math.floor(this.acc / DT + 1e-6);
    if (!steps) return false;
    this.acc -= steps * DT;
    this.step(steps);
    return true;
  }

  step(steps: number) {
    const p = this.params(), T = steps * DT;
    this.transit = Math.max(0, this.transit - T);
    // homes glide to goals: depth first when stacking (so layers never cross), last when unstacking
    const t = 1 - this.transit / GLIDE, stacking = this.transitMode === 'stack';
    const early = ease(t / 0.55), late = ease((t - 0.3) / 0.7), settle = 1 - Math.exp(-7 * T);
    for (const b of this.bodies) for (let d = 0; d < 3; d++) {
      if (this.transit > 0) b.home[d] = b.from[d] + (b.goal[d] - b.from[d]) * ((d === 2) === stacking ? early : late);
      else b.home[d] += (b.goal[d] - b.home[d]) * settle;
    }
    if (this.stick && this.transit < 0.35) this.stick.grip = Math.min(1, this.stick.grip + T * 2.5);
    const contacts = this.transit <= 0 && this.bodies.length > 1;
    this.np = 0;
    if (contacts) this.findPairs();

    for (let s = 0; s < steps; s++) {
      if (this.shakeN > 0 && (this.shakeT -= DT) <= 0) { this.kick(); this.shakeN--; this.shakeT = 0.085; }
      for (const b of this.bodies) b.integrate(DT, p);
      for (const g of this.grabs.values()) this.solveGrab(g);
      for (const b of this.bodies) b.solveCells(p);
      if (s % 2 === 0) {
        for (const b of this.bodies) b.updateSpheres();
        if (this.np) this.solveContacts();
        this.solveFloor();
      }
      this.solveStick();
      for (const b of this.bodies) b.finish(DT);
    }
    let act = this.stick && this.stick.grip < 1 ? 1 : this.shakeN;
    for (const b of this.bodies) { b.writeTexture(); act = Math.max(act, b.activity()); }
    this.quiet = act < 0.012 ? this.quiet + steps / 8 : 0;
  }

  private solveGrab(g: Grab) {
    const { x } = g.body, soft = 1 - Math.exp(-22 * DT);
    for (let d = 0; d < 3; d++) {
      g.at[d] += (g.want[d] - g.at[d]) * soft;
      const c = (g.at[d] - at(x, g.point, d)) * 0.12;
      spread(x, g.kernel, d, c / g.gain);
    }
  }

  private solveStick() {
    const st = this.stick;
    if (!st) return;
    const { a, b, va, vb, home: h } = st, a0 = [...a], b0 = [...b], goal = [h.x, h.y];
    for (let d = 0; d < 2; d++) {
      va[d] = (va[d] + (goal[d] - a[d]) * 160 * DT) * (1 - 5 * DT);
      vb[d] = (vb[d] + (goal[d] - b[d]) * 160 * DT) * (1 - 5 * DT);
      a[d] += va[d] * DT; b[d] += vb[d] * DT;
    }
    const ez = 1 - Math.exp(-9 * DT);
    a[2] += (h.z0 - a[2]) * ez; b[2] += (h.z1 - b[2]) * ez;
    const k = 0.45 * st.grip * st.grip;
    if (k > 0) for (const p of this.pins) {
      const x = p.body.x, z = at(x, p.point, 2), t = Math.max(0, Math.min(1, (z - a[2]) / (b[2] - a[2])));
      for (let d = 0; d < 2; d++) {
        const c = (a[d] + (b[d] - a[d]) * t - at(x, p.point, d)) * k;
        spread(x, p.kernel, d, (c * 0.97) / p.gain);
        a[d] -= c * 0.03 * (1 - t); b[d] -= c * 0.03 * t;
      }
    }
    for (let d = 0; d < 2; d++) { va[d] = (a[d] - a0[d]) / DT; vb[d] = (b[d] - b0[d]) / DT; }
  }

  private solveFloor() {
    for (const b of this.bodies) {
      const lo = FLOOR + b.sr;
      if (b.box[1] > lo) continue;
      for (let s = 0; s < b.sn; s++) { const y = b.sx[s * 3 + 1]; if (y < lo) b.push(s, 0, (lo - y) * 0.6, 0); }
    }
  }

  private findPairs() {
    const B = this.bodies, m = 0.12;
    let n = 0;
    // keep only spheres near some other body
    for (let i = 0; i < B.length; i++) {
      const a = B[i];
      for (let s = 0; s < a.sn; s++) {
        const x = a.sx[s * 3], y = a.sx[s * 3 + 1], z = a.sx[s * 3 + 2], r = a.sr + m;
        for (let j = 0; j < B.length; j++) {
          if (j === i) continue;
          const o = B[j].box, q = r + B[j].sr;
          if (x < o[0] - q || y < o[1] - q || z < o[2] - q || x > o[3] + q || y > o[4] + q || z > o[5] + q) continue;
          if (n * 2 + 2 > this.flat.length) { this.flat = grow(this.flat); this.items = grow(this.items); }
          this.flat[n * 2] = i; this.flat[n * 2 + 1] = s; n++;
          break;
        }
      }
    }
    if (!n) return;
    const H = this.hash, size = 0.45, key = (x: number, y: number, z: number) =>
      ((Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0) & 4095;
    const F = this.flat;
    H.fill(0);
    const cell = (e: number, d: number) => Math.floor(B[F[e * 2]].sx[F[e * 2 + 1] * 3 + d] / size);
    for (let e = 0; e < n; e++) H[key(cell(e, 0), cell(e, 1), cell(e, 2))]++;
    for (let i = 1; i < 4097; i++) H[i] += H[i - 1];
    for (let e = 0; e < n; e++) this.items[--H[key(cell(e, 0), cell(e, 1), cell(e, 2))]] = e;
    for (let e = 0; e < n; e++) {
      const i = F[e * 2], s = F[e * 2 + 1], A = B[i], X = A.sx[s * 3], Y = A.sx[s * 3 + 1], Z = A.sx[s * 3 + 2];
      const cx = cell(e, 0), cy = cell(e, 1), cz = cell(e, 2);
      for (let c = -1; c < 2; c++) for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) {
        const k = key(cx + a, cy + b, cz + c);
        for (let t = H[k]; t < H[k + 1]; t++) {
          const f = this.items[t], j = F[f * 2];
          if (j <= i) continue;
          const C = B[j], u = F[f * 2 + 1], r = A.sr + C.sr + m;
          const dx = C.sx[u * 3] - X, dy = C.sx[u * 3 + 1] - Y, dz = C.sx[u * 3 + 2] - Z;
          if (dx * dx + dy * dy + dz * dz > r * r) continue;
          if (this.np * 4 + 4 > this.pairs.length) this.pairs = grow(this.pairs);
          this.pairs.set([i, s, j, u], this.np++ * 4);
        }
      }
    }
  }

  private solveContacts() {
    const P = this.pairs, B = this.bodies, stacked = !!this.stick;
    for (let e = 0; e < this.np * 4; e += 4) {
      const a = B[P[e]], s = P[e + 1], b = B[P[e + 2]], u = P[e + 3], r = a.sr + b.sr;
      let dx = b.sx[u * 3] - a.sx[s * 3], dy = b.sx[u * 3 + 1] - a.sx[s * 3 + 1], dz = b.sx[u * 3 + 2] - a.sx[s * 3 + 2];
      let depth: number;
      if (stacked) {
        // layers keep their order: contact always separates along the stick
        const lat = dx * dx + dy * dy, sign = b.goal[2] > a.goal[2] ? 1 : -1;
        if (lat >= r * r) continue;
        depth = Math.sqrt(r * r - lat) - dz * sign;
        if (depth <= 0) continue;
        dx = dy = 0; dz = sign;
      } else {
        const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
        depth = r - l;
        if (depth <= 0 || l < 1e-6) continue;
        dx /= l; dy /= l; dz /= l;
      }
      const k = Math.min(depth, 0.08) * 0.18;
      a.push(s, -dx * k, -dy * k, -dz * k);
      b.push(u, dx * k, dy * k, dz * k);
    }
  }
}

const at = (x: Float64Array, p: Weights, d: number) => {
  let s = 0;
  for (let e = 0; e < p.i.length; e++) s += p.w[e] * x[p.i[e] * 3 + d];
  return s;
};
const spread = (x: Float64Array, k: Weights, d: number, c: number) => {
  for (let e = 0; e < k.i.length; e++) x[k.i[e] * 3 + d] += k.w[e] * c;
};
/** how far the embedded point moves when the kernel is applied once */
const gain = (p: Weights, k: Weights) => {
  let s = 0;
  for (let e = 0; e < p.i.length; e++) { const j = k.i.indexOf(p.i[e]); if (j >= 0) s += p.w[e] * k.w[j]; }
  return Math.max(s, 0.15);
};
const grow = (a: Int32Array) => { const b = new Int32Array(a.length * 2); b.set(a); return b; };
