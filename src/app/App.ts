import { buildPieces, type Piece, type Plane } from '../geometry/piece';
import { pick } from '../geometry/pick';
import { SHAPES, type Kind } from '../geometry/shapes';
import { SoftBody } from '../physics/SoftBody';
import { FLOOR, World } from '../physics/World';
import { MAX_PLANES } from '../render/jellyMaterial';
import { OrbitCamera, type Box } from '../render/OrbitCamera';
import { Renderer, type JellyView } from '../render/Renderer';
import { Ui, type State, type Tool } from '../ui/Ui';
import { bindPointers } from './pointers';

export const MAX_ITEMS = 12;
const MIN_PIECE = 0.05; // volume; smaller crumbs have too few cells to behave
const DEFAULTS = { firmness: 0.6, damping: 0.4 };

export interface Item { body: SoftBody; view: JellyView; kind: Kind; tint: string | null; slot: [number, number, number] }

export class App {
  readonly world = new World();
  readonly cam = new OrbitCamera();
  readonly gfx: Renderer;
  readonly ui: Ui;
  items: Item[] = [];
  private whole = new Map<Kind, Piece>();
  private tool: Tool = 'hand';
  private paused = false;
  private stacked = false;
  private selected: Item | null = null;
  private stamp = 0; // changes whenever shapes move; keys the picking cache
  private dirty = true;
  private last = 0;
  private slowFrames = 0;
  private scales: number[];
  private level = 0;
  private busy = true;

  constructor(readonly canvas: HTMLCanvasElement, root: HTMLElement) {
    this.gfx = new Renderer(canvas);
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.scales = [dpr, 1.25, 1, 0.75].filter((s, i) => i === 0 || s < dpr);
    this.ui = new Ui(root, {
      add: (k) => this.add(k),
      tool: (t) => this.setTool(t),
      stack: () => this.toggleStack(),
      shake: () => { this.world.shake(); },
      reset: () => this.reset(),
      firmness: (v) => { this.world.firmness = v; this.sync(); },
      damping: (v) => { this.world.damping = v; this.sync(); },
      view: (v) => { this.cam.view(v, this.bounds()); this.sync(); },
      slow: (on) => { this.world.timeScale = on ? 0.2 : 1; this.sync(); },
      pause: (on) => this.pause(on),
      tint: (c) => { if (this.selected) { this.paint(this.selected, c); this.ui.markTint(c); } },
      duplicate: () => this.duplicate(),
      remove: () => this.removeSelected(),
      menuClosed: () => { if (this.selected) this.selected.view.uniforms.uGlow.value = 0; this.selected = null; this.dirty = true; },
    });
    bindPointers(this);
    this.reset();
    const fit = () => {
      this.gfx.resize(innerWidth, innerHeight, this.scales[this.level]);
      const s = this.ui.clear();
      this.cam.resize(innerWidth, innerHeight, { top: s.top + 14, bottom: s.bottom + 22, side: innerWidth < 640 ? 14 : 40 }, this.bounds());
      this.dirty = true;
    };
    addEventListener('resize', fit);
    fit();
    document.fonts?.ready.then(fit);
    requestAnimationFrame((t) => { this.last = t; this.frame(t); });
    // build the other fruit after the pear is on screen; Add item unlocks when they are ready
    setTimeout(async () => {
      await this.gfx.warm((k) => new SoftBody(this.piece(k)), this.cam.cam);
      this.busy = false; this.sync();
    }, 60);
  }

  // ------------------------------------------------------------- loop
  private frame = (t: number) => {
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, Math.max(0, (t - this.last) / 1000));
    this.last = t;
    const moved = !this.paused && this.world.advance(dt);
    if (moved) { this.stamp++; for (const i of this.items) i.view.sync(); }
    const turning = this.cam.update(dt), sliding = this.gfx.setStick(this.world.stick, this.paused ? 0 : dt);
    if (!(moved || turning || sliding || this.dirty)) { this.slowFrames = 0; return; }
    this.dirty = false;
    this.gfx.render(this.cam.cam);
    if (this.selected) this.placeMenu();
    // sustained slowness lowers resolution one step, and says so
    this.slowFrames = dt > 0.03 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 2);
    if (this.slowFrames > 75 && this.level < this.scales.length - 1) {
      this.level++; this.slowFrames = 0;
      this.gfx.resize(innerWidth, innerHeight, this.scales[this.level]);
      if (this.level === 1) this.ui.note('Resolution reduced to keep the jelly responsive.');
      this.sync();
    }
  };
  redraw() { this.dirty = true; }
  sync() {
    this.dirty = true;
    const w = this.world, s: State = {
      tool: this.tool, stacked: this.stacked, paused: this.paused, slow: w.timeScale < 1, count: this.items.length, max: MAX_ITEMS,
      firmness: w.firmness, damping: w.damping, view: this.cam.current, reduced: this.level > 0, busy: this.busy,
    };
    this.ui.render(s);
    this.canvas.classList.toggle('cut', this.tool === 'split');
    this.canvas.setAttribute('aria-label', `3D stage with ${this.items.length} jelly ${this.items.length === 1 ? 'item' : 'items'}. Arrow keys orbit, plus and minus zoom, Enter opens the next item's menu.`);
  }

  // ------------------------------------------------------------- items
  private piece(k: Kind) {
    let p = this.whole.get(k);
    if (!p) this.whole.set(k, (p = buildPieces(k)[0]));
    return p;
  }
  private insert(body: SoftBody, tint: string | null, slot: Item['slot']) {
    const item: Item = { body, view: this.gfx.add(body), kind: body.piece.kind, tint: null, slot };
    this.items.push(item);
    this.world.bodies.push(body);
    this.paint(item, tint);
    this.stamp++; this.world.wake();
    return item;
  }
  private drop(item: Item) {
    this.world.releaseBody(item.body);
    this.gfx.remove(item.view);
    this.items.splice(this.items.indexOf(item), 1);
    this.world.bodies.splice(this.world.bodies.indexOf(item.body), 1);
    this.world.wake(); this.dirty = true;
  }
  paint(i: Item, c: string | null) { i.tint = c; i.view.tint(c); this.dirty = true; }

  private spawn(piece: Piece, tint: string | null) {
    if (this.items.length >= MAX_ITEMS) { this.ui.note(`The stage holds ${MAX_ITEMS} pieces. Remove one to add another.`); return; }
    const slot = this.findSlot(piece), body = new SoftBody(piece);
    // arrives slightly high and settles on its own elasticity
    body.place(slot[0], slot[1], slot[2]);
    if (!this.paused) { body.translate(0, 0.35, 0); body.home[1] -= 0.35; body.goal[1] -= 0.35; }
    this.insert(body, tint, slot);
    if (this.stacked) this.arrangeStack();
    this.refit(true); this.sync();
  }
  add(k: Kind) { this.ui.closeMenu(); this.spawn(this.piece(k), null); }
  duplicate() {
    const s = this.selected;
    if (!s) return;
    this.ui.closeMenu(true);
    this.spawn(s.body.piece, s.tint);
  }
  removeSelected() {
    const s = this.selected;
    if (!s) return;
    this.ui.closeMenu(true);
    this.drop(s);
    if (!this.items.length) this.unstack();
    else if (this.stacked) this.arrangeStack();
    this.refit(false); this.sync();
  }

  /** nearest free place to the middle that keeps clear of every other item */
  private findSlot(p: Piece): Item['slot'] {
    const gap = 0.24, w = (p.max[0] - p.min[0]) / 2, h = (p.max[1] - p.min[1]) / 2, a = Math.max(0.55, Math.min(3.2, (innerWidth / innerHeight) ** 1.3 * 1.6));
    let best: Item['slot'] = [0, 0, 0], cost = Infinity;
    for (let j = 0; j < 60; j++) for (let i = -70; i <= 70; i++) {
      const x = i * 0.15, y = FLOOR + 0.12 + h + j * 0.15, c = (x / a) ** 2 + (j * 0.15) ** 2 + (x < 0 ? 0.01 : 0);
      if (c >= cost) continue;
      const free = this.items.every((o) => {
        const q = o.body.piece, ox = o.slot[0] + (q.min[0] + q.max[0]) / 2, oy = o.slot[1] + (q.min[1] + q.max[1]) / 2;
        return Math.abs(x - ox) > w + (q.max[0] - q.min[0]) / 2 + gap || Math.abs(y - oy) > h + (q.max[1] - q.min[1]) / 2 + gap;
      });
      if (free) { cost = c; best = [x - (p.min[0] + p.max[0]) / 2, y - (p.min[1] + p.max[1]) / 2, 0]; }
    }
    return best;
  }

  // ------------------------------------------------------------- stack
  toggleStack() {
    this.ui.closeMenu();
    if (this.stacked) { this.unstack(); this.refit(true); }
    else if (this.items.length) {
      if (this.tool === 'split') this.tool = 'hand';
      this.stacked = true;
      this.arrangeStack();
      this.cam.view('quarter', this.bounds());
    }
    this.sync();
  }
  private arrangeStack() {
    this.world.releaseAll();
    // largest at the back, so every layer can be seen
    const area = (i: Item) => (i.body.piece.max[0] - i.body.piece.min[0]) * (i.body.piece.max[1] - i.body.piece.min[1]);
    const order = [...this.items].sort((a, b) => area(b) - area(a)), gap = 0.07;
    const depth = order.reduce((s, i) => s + i.body.piece.max[2] - i.body.piece.min[2] + gap, -gap);
    const y = FLOOR + 0.12 + Math.max(...order.map((i) => i.body.piece.center[1] - i.body.piece.min[1]));
    let z = -depth / 2;
    for (const i of order) {
      const p = i.body.piece;
      i.body.goal[0] = -p.center[0]; i.body.goal[1] = y - p.center[1]; i.body.goal[2] = z - p.min[2];
      z += p.max[2] - p.min[2] + gap;
    }
    this.world.beginTransit('stack');
    this.world.setStick({ x: 0, y, z0: -depth / 2 - 0.75, z1: depth / 2 + 1.05 });
  }
  private unstack() {
    this.world.releaseAll();
    this.stacked = false;
    this.world.setStick(null);
    for (const i of this.items) for (let d = 0; d < 3; d++) i.body.goal[d] = i.slot[d];
    this.world.beginTransit('free');
  }

  // ------------------------------------------------------------- split
  setTool(t: Tool) {
    this.ui.closeMenu();
    if (t === 'split' && this.stacked) { this.ui.note('Unstack first: pieces on the skewer can’t be split.'); return; }
    if (t === 'split' && this.paused) { this.ui.note('Resume the simulation to split.'); return; }
    if (t === 'split' && !this.items.length) return;
    this.tool = t;
    this.ui.openPop(null);
    if (t === 'split') this.ui.note('Draw a line right across a piece.');
    this.sync();
  }
  get cutting() { return this.tool === 'split'; }

  /** cut everything the straight stroke a→b passes over, along the plane it makes with the eye */
  split(a: number[], b: number[]) {
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 14) return;
    // a stroke that stops just short of an edge still counts as crossing it
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), ex = Math.min(28, len * 0.15) / len, e = [(b[0] - a[0]) * ex, (b[1] - a[1]) * ex];
    a = [a[0] - e[0], a[1] - e[1]]; b = [b[0] + e[0], b[1] + e[1]];
    const hits = new Set<SoftBody>(), N = 48;
    let first: SoftBody | null = null, last: SoftBody | null = null;
    for (let i = 0; i <= N; i++) {
      const r = this.cam.ray(a[0] + ((b[0] - a[0]) * i) / N, a[1] + ((b[1] - a[1]) * i) / N), h = pick(this.world.bodies, r.o, r.d, this.stamp);
      if (h) hits.add(h.body);
      if (i === 0) first = h?.body ?? null;
      if (i === N) last = h?.body ?? null;
    }
    if (!hits.size) return; // a miss changes nothing
    const targets = [...hits].filter((h) => h !== first && h !== last);
    if (!targets.length) { this.ui.note('Start and finish outside the piece to cut right through it.'); return; }
    const A = this.cam.ray(a[0], a[1]), B = this.cam.ray(b[0], b[1]).d, o = A.o, d = A.d;
    let n = [d[1] * B[2] - d[2] * B[1], d[2] * B[0] - d[0] * B[2], d[0] * B[1] - d[1] * B[0]];
    const l = Math.hypot(n[0], n[1], n[2]);
    n = n.map((v) => v / l);
    const off = n[0] * o[0] + n[1] * o[1] + n[2] * o[2];
    let done = 0, problem = '';
    for (const t of targets) { const p = this.cut(this.items.find((i) => i.body === t)!, n, off); if (p) problem = p; else done++; }
    if (problem) this.ui.note(problem);
    if (done) { this.refit(false); this.sync(); }
  }
  /** returns a reason when the cut is refused; nothing has been changed in that case */
  private cut(item: Item, n: number[], d: number): string | null {
    const { body } = item, src = body.piece;
    if (src.planes.length >= MAX_PLANES) return 'That piece has been cut as many times as it can be.';
    // carry the world plane back into the solid's rest space
    const { A, t } = body.affine(), r = [0, 1, 2].map((i) => A[0][i] * n[0] + A[1][i] * n[1] + A[2][i] * n[2]);
    const l = Math.hypot(r[0], r[1], r[2]);
    if (!(l > 0.2)) return 'That piece is too distorted to cut. Let it settle first.';
    const nr = r.map((v) => v / l) as Plane['n'], dr = (d - n[0] * t[0] - n[1] * t[1] - n[2] * t[2]) / l;
    const sides = [-1, 1].map((s) => buildPieces(src.kind, [...src.planes, { n: nr.map((v) => -v * s) as Plane['n'], d: -dr * s }], src.mask));
    const parts = sides.flat();
    if (!sides[0].length || !sides[1].length || parts.some((p) => p.volume < MIN_PIECE)) return 'That cut would leave a piece too small to hold together.';
    if (this.items.length - 1 + parts.length > MAX_ITEMS) return `The stage holds ${MAX_ITEMS} pieces. Remove one before cutting again.`;
    const shift = 0.13, made: Item[] = [];
    sides.forEach((ps, k) => ps.forEach((p) => {
      const s = k ? 1 : -1; // each side moves away from the cut
      made.push(this.insert(new SoftBody(p, body), item.tint, item.slot.map((v, i) => v + n[i] * s * shift) as Item['slot']));
    }));
    const low = Math.min(...made.map((m) => m.slot[1] + m.body.piece.min[1])), lift = Math.max(0, FLOOR + 0.06 - low);
    for (const m of made) { m.slot[1] += lift; for (let i = 0; i < 3; i++) m.body.goal[i] = m.slot[i]; }
    this.drop(item);
    return null;
  }

  // ------------------------------------------------------------- scene
  reset() {
    this.ui.closeMenu(); this.ui.openPop(null);
    this.world.releaseAll();
    for (const i of [...this.items]) this.drop(i);
    this.world.setStick(null);
    this.stacked = false; this.tool = 'hand'; this.paused = false;
    Object.assign(this.world, DEFAULTS, { timeScale: 1 });
    const body = new SoftBody(this.piece('pear'));
    body.place(0, 0, 0);
    this.insert(body, null, [0, 0, 0]);
    this.cam.view('quarter', this.bounds());
    this.sync();
  }
  pause(on: boolean) {
    this.paused = on;
    if (on) { this.world.releaseAll(); if (this.tool === 'split') this.tool = 'hand'; }
    this.sync();
  }
  get isPaused() { return this.paused; }

  bounds(): Box {
    const b: Box = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
    for (const { body } of this.items) for (let i = 0; i < 3; i++) {
      b.min[i] = Math.min(b.min[i], body.goal[i] + body.piece.min[i]);
      b.max[i] = Math.max(b.max[i], body.goal[i] + body.piece.max[i]);
    }
    if (!this.items.length) return { min: [-1.2, -1.7, -0.5], max: [1.2, 1.8, 0.5] };
    const s = this.world.stick;
    if (s) { b.min[2] = Math.min(b.min[2], s.home.z0); b.max[2] = Math.max(b.max[2], s.home.z1); }
    return b;
  }
  private refit(force: boolean) { if (force) this.cam.zoomed = false; if (!this.cam.zoomed) this.cam.frame(this.bounds()); }

  // ------------------------------------------------------------- picking + menu
  hit(x: number, y: number) { const r = this.cam.ray(x, y); return pick(this.world.bodies, r.o, r.d, this.stamp); }
  openMenu(body: SoftBody, focus = false) {
    const item = this.items.find((i) => i.body === body);
    if (!item) return;
    this.ui.closeMenu();
    this.selected = item;
    item.view.uniforms.uGlow.value = 1;
    this.ui.openMenu(SHAPES[item.kind].label, item.tint, focus);
    this.placeMenu();
    this.dirty = true;
  }
  cycleMenu() {
    if (!this.items.length) return;
    this.cycle = (this.cycle + 1) % this.items.length;
    this.openMenu(this.items[this.cycle].body, true);
  }
  private cycle = -1;
  private placeMenu() {
    const b = this.selected!.body.box;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let i = 0; i < 8; i++) {
      const [x, y] = this.cam.project([b[i & 1 ? 3 : 0], b[i & 2 ? 4 : 1], b[i & 4 ? 5 : 2]]);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    this.ui.placeMenu(x0, x1, y0, y1);
  }
}
