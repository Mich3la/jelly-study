import * as THREE from 'three';

export interface Box { min: number[]; max: number[] }
export interface Safe { top: number; bottom: number; side: number }
export const VIEWS = { front: [0, 0.07], quarter: [-0.62, 0.24], side: [-Math.PI / 2, 0.09] } as const;
export type ViewName = keyof typeof VIEWS;

const FOV = 26;

/** Damped orbit camera that frames the scene inside the area left free by the controls. */
export class OrbitCamera {
  readonly cam = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200);
  private cur = { yaw: 0, pitch: 0, dist: 12, x: 0, y: 0, z: 0 };
  private to = { yaw: 0, pitch: 0, dist: 12, x: 0, y: 0, z: 0 };
  private fit = 12;
  zoomed = false;
  private w = 1; private h = 1;
  safe: Safe = { top: 0, bottom: 0, side: 16 };
  calm = matchMedia('(prefers-reduced-motion: reduce)');

  constructor() { [this.to.yaw, this.to.pitch] = VIEWS.quarter; }

  resize(w: number, h: number, safe: Safe, box: Box) {
    this.w = w; this.h = h; this.safe = safe;
    this.cam.aspect = w / h;
    // centre the picture on the free area without distorting perspective
    this.cam.setViewOffset(w, h, 0, (safe.bottom - safe.top) / 2, w, h);
    const k = this.to.dist / this.fit;
    this.frame(box);
    if (this.zoomed) this.to.dist = this.fit * k;
    this.snap();
  }
  orbit(dx: number, dy: number) {
    this.to.yaw -= dx * 0.0062;
    this.to.pitch = Math.max(-0.02, Math.min(1.35, this.to.pitch + dy * 0.005));
  }
  zoom(f: number) {
    this.zoomed = true;
    this.to.dist = Math.max(this.fit * 0.35, Math.min(this.fit * 2.6, this.to.dist * f));
  }
  view(v: ViewName, box: Box) {
    // take the short way round
    const [yaw, pitch] = VIEWS[v], t = Math.PI * 2;
    this.to.yaw = yaw + Math.round((this.to.yaw - yaw) / t) * t;
    this.to.pitch = pitch;
    this.zoomed = false;
    this.frame(box);
  }
  get current(): ViewName | null {
    for (const v of Object.keys(VIEWS) as ViewName[]) {
      const d = this.to.yaw - VIEWS[v][0];
      if (Math.abs(d - Math.round(d / (2 * Math.PI)) * 2 * Math.PI) < 1e-3 && Math.abs(this.to.pitch - VIEWS[v][1]) < 1e-3) return v;
    }
    return null;
  }
  frame(b: Box) {
    const { yaw, pitch } = this.to, c = [0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2);
    const d = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
    const r = [Math.cos(yaw), 0, -Math.sin(yaw)];
    const u = [d[1] * r[2] - d[2] * r[1], d[2] * r[0] - d[0] * r[2], d[0] * r[1] - d[1] * r[0]];
    const t = Math.tan((FOV * Math.PI) / 360);
    const ty = (t * Math.max(120, this.h - this.safe.top - this.safe.bottom)) / this.h;
    const tx = (t * this.cam.aspect * (this.w - 2 * this.safe.side)) / this.w;
    let dist = 5;
    for (let i = 0; i < 8; i++) {
      const p = [0, 1, 2].map((a) => (i & (1 << a) ? b.max[a] : b.min[a]) - c[a]);
      const dot = (q: number[]) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
      dist = Math.max(dist, dot(d) + Math.abs(dot(r)) / tx, dot(d) + Math.abs(dot(u)) / ty);
    }
    this.fit = this.to.dist = dist * 1.08;
    [this.to.x, this.to.y, this.to.z] = c;
  }
  snap() { Object.assign(this.cur, this.to); this.apply(); }
  /** returns true while moving */
  update(dt: number) {
    const k = this.calm.matches ? 1 : 1 - Math.exp(-9 * dt);
    let moving = false;
    for (const f of Object.keys(this.cur) as (keyof typeof this.cur)[]) {
      const d = this.to[f] - this.cur[f];
      if (Math.abs(d) > 5e-4) { moving = true; this.cur[f] += d * k; } else this.cur[f] = this.to[f];
    }
    this.apply();
    return moving;
  }
  private apply() {
    const c = this.cur;
    this.cam.position.set(c.x + c.dist * Math.sin(c.yaw) * Math.cos(c.pitch), c.y + c.dist * Math.sin(c.pitch), c.z + c.dist * Math.cos(c.yaw) * Math.cos(c.pitch));
    this.cam.lookAt(c.x, c.y, c.z);
    this.cam.updateMatrixWorld();
  }
  /** ray through a CSS pixel */
  ray(x: number, y: number) {
    const o = this.cam.position, v = new THREE.Vector3((x / this.w) * 2 - 1, 1 - (y / this.h) * 2, 0.5).unproject(this.cam).sub(o).normalize();
    return { o: [o.x, o.y, o.z], d: [v.x, v.y, v.z] };
  }
  forward() { const v = new THREE.Vector3(); this.cam.getWorldDirection(v); return [v.x, v.y, v.z]; }
  project(p: number[]) {
    const v = new THREE.Vector3(p[0], p[1], p[2]).project(this.cam);
    return [((v.x + 1) / 2) * this.w, ((1 - v.y) / 2) * this.h];
  }
}
