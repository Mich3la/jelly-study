/**
 * Turns a shape plus a list of cut planes into closed, watertight surface meshes
 * (one per connected component) and the occupancy data the soft body is built from.
 * Cuts are true solid intersections: the solid is re-meshed, so cut faces are closed
 * by construction and there are no slivers or holes to repair.
 */
import { SHAPES, smax, type Kind } from './shapes';

export interface Plane { n: [number, number, number]; d: number } // keeps n·p < d

export interface Piece {
  kind: Kind;
  planes: Plane[];
  /** occupied samples of the shape's grid; identifies this component for later cuts */
  mask: Uint8Array;
  positions: Float32Array;
  normals: Float32Array;
  index: Uint32Array;
  min: [number, number, number];
  max: [number, number, number];
  volume: number;
  /** interior point the skewer passes through */
  center: [number, number, number];
  /** lattice cells touched by this piece */
  cells: Uint8Array;
}

export interface Grid { nx: number; ny: number; nz: number; s: number; o: [number, number, number]; f: Float32Array }
export interface Lattice { cx: number; cy: number; cz: number; h: number; o: [number, number, number] }

const SPACING: Record<Kind, number> = { pear: 0.045, bear: 0.04, cucumber: 0.028, melon: 0.045, orange: 0.04 };
const FILLET = 0.07;
const grids = new Map<Kind, Grid>();

export function gridOf(kind: Kind): Grid {
  let g = grids.get(kind);
  if (g) return g;
  const sh = SHAPES[kind], s = SPACING[kind];
  const o = sh.min.map((v) => v - 2 * s) as [number, number, number];
  const [nx, ny, nz] = sh.max.map((v, i) => Math.ceil((v + 2 * s - o[i]) / s) + 1);
  const f = new Float32Array(nx * ny * nz);
  for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, q++)
    f[q] = sh.sdf(o[0] + i * s, o[1] + j * s, o[2] + k * s);
  g = { nx, ny, nz, s, o, f };
  grids.set(kind, g);
  return g;
}

export function latticeOf(kind: Kind): Lattice {
  const sh = SHAPES[kind], h = sh.cell;
  const c = sh.max.map((v, i) => Math.ceil((v - sh.min[i]) / h - 0.05));
  const o = c.map((n, i) => (sh.min[i] + sh.max[i]) / 2 - (n * h) / 2) as [number, number, number];
  return { cx: c[0], cy: c[1], cz: c[2], h, o };
}

export function pieceSdf(kind: Kind, planes: Plane[], x: number, y: number, z: number) {
  let d = SHAPES[kind].sdf(x, y, z);
  for (const p of planes) d = smax(d, p.n[0] * x + p.n[1] * y + p.n[2] * z - p.d, FILLET);
  return d;
}

/** Meshes every connected component. `parent` restricts the result to one earlier piece. */
export function buildPieces(kind: Kind, planes: Plane[] = [], parent?: Uint8Array): Piece[] {
  const g = gridOf(kind), { nx, ny, nz, s, o } = g, nxy = nx * ny;
  let f = g.f;
  if (planes.length) {
    f = new Float32Array(g.f);
    for (const p of planes)
      for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
        const c = p.n[1] * (o[1] + j * s) + p.n[2] * (o[2] + k * s) - p.d;
        for (let i = 0; i < nx; i++, q++) f[q] = smax(f[q], p.n[0] * (o[0] + i * s) + c, FILLET);
      }
  }
  const label = new Int32Array(f.length);
  const stack: number[] = [];
  const out: Piece[] = [];
  let id = 0;
  for (let q0 = 0; q0 < f.length; q0++) {
    if (f[q0] >= 0 || label[q0]) continue;
    id++;
    const pts: number[] = [];
    label[q0] = id; stack.push(q0);
    let inParent = 0;
    while (stack.length) {
      const q = stack.pop()!;
      pts.push(q);
      if (!parent || parent[q]) inParent++;
      for (const d of [1, -1, nx, -nx, nxy, -nxy]) {
        const r = q + d;
        if (f[r] < 0 && !label[r]) { label[r] = id; stack.push(r); }
      }
    }
    if (inParent * 2 < pts.length) continue;
    out.push(meshComponent(kind, planes, g, f, label, id, pts));
  }
  return out;
}

function meshComponent(kind: Kind, planes: Plane[], g: Grid, f: Float32Array, label: Int32Array, id: number, pts: number[]): Piece {
  const { nx, ny, nz, s, o } = g, nxy = nx * ny;
  const mask = new Uint8Array(f.length);
  const vert = new Int32Array(f.length).fill(-1);
  const pos: number[] = [], idx: number[] = [];
  const inside = (q: number) => label[q] === id;
  const lat = latticeOf(kind);
  const cells = new Uint8Array(lat.cx * lat.cy * lat.cz);
  const clampi = (v: number, n: number) => (v < 0 ? 0 : v >= n ? n - 1 : v);
  const mark = (x: number, y: number, z: number) => {
    const i = clampi(Math.floor((x - lat.o[0]) / lat.h), lat.cx);
    const j = clampi(Math.floor((y - lat.o[1]) / lat.h), lat.cy);
    const k = clampi(Math.floor((z - lat.o[2]) / lat.h), lat.cz);
    cells[i + lat.cx * (j + lat.cy * k)] = 1;
  };

  // surface nets: one vertex per mixed cell
  const place = (c: number) => {
    if (vert[c] >= 0) return;
    let x = 0, y = 0, z = 0, n = 0;
    const cx = c % nx, cy = ((c / nx) | 0) % ny, cz = (c / nxy) | 0;
    for (let a = 0; a < 8; a++) for (let b = 0; b < 3; b++) {
      if (a & (1 << b)) continue;
      const e = a | (1 << b);
      const qa = c + (a & 1) + ((a >> 1) & 1) * nx + (a >> 2) * nxy;
      const qb = c + (e & 1) + ((e >> 1) & 1) * nx + (e >> 2) * nxy;
      if (inside(qa) === inside(qb)) continue;
      const fa = f[qa], fb = f[qb];
      const t = Math.min(1, Math.max(0, fa / (fa - fb || 1e-9)));
      x += (a & 1) + (b === 0 ? t : 0); y += ((a >> 1) & 1) + (b === 1 ? t : 0); z += (a >> 2) + (b === 2 ? t : 0);
      n++;
    }
    vert[c] = pos.length / 3;
    pos.push(o[0] + (cx + x / n) * s, o[1] + (cy + y / n) * s, o[2] + (cz + z / n) * s);
  };
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    place(a); place(b); place(c); place(d);
    const [A, B, C, D] = [vert[a], vert[b], vert[c], vert[d]];
    if (flip) idx.push(A, C, B, A, D, C); else idx.push(A, B, C, A, C, D);
  };
  let sx = 0, sy = 0;
  for (const q of pts) {
    mask[q] = 1;
    const i = q % nx, j = ((q / nx) | 0) % ny, k = (q / nxy) | 0;
    sx += i; sy += j;
    mark(o[0] + i * s, o[1] + j * s, o[2] + k * s);
    if (!inside(q + 1)) quad(q - nx - nxy, q - nxy, q, q - nx, false);
    if (!inside(q - 1)) quad(q - 1 - nx - nxy, q - 1 - nxy, q - 1, q - 1 - nx, true);
    if (!inside(q + nx)) quad(q - 1 - nxy, q - nxy, q, q - 1, true);
    if (!inside(q - nx)) quad(q - nx - 1 - nxy, q - nx - nxy, q - nx, q - nx - 1, false);
    if (!inside(q + nxy)) quad(q - 1 - nx, q - nx, q, q - 1, false);
    if (!inside(q - nxy)) quad(q - nxy - 1 - nx, q - nxy - nx, q - nxy, q - nxy - 1, true);
  }

  // project onto the exact surface and take exact normals
  const nv = pos.length / 3, positions = new Float32Array(pos), normals = new Float32Array(pos.length);
  const mn: [number, number, number] = [1e9, 1e9, 1e9], mx: [number, number, number] = [-1e9, -1e9, -1e9];
  const F = (x: number, y: number, z: number) => pieceSdf(kind, planes, x, y, z), e = 0.006;
  for (let v = 0; v < nv; v++) {
    const X = v * 3;
    let x = pos[X], y = pos[X + 1], z = pos[X + 2], gx = 0, gy = 0, gz = 1;
    for (let it = 0; it < 3; it++) {
      gx = (F(x + e, y, z) - F(x - e, y, z)) / (2 * e);
      gy = (F(x, y + e, z) - F(x, y - e, z)) / (2 * e);
      gz = (F(x, y, z + e) - F(x, y, z - e)) / (2 * e);
      const m = gx * gx + gy * gy + gz * gz || 1;
      if (it === 2) break;
      const t = Math.max(-s, Math.min(s, F(x, y, z))) / Math.max(m, 0.25);
      x -= gx * t; y -= gy * t; z -= gz * t;
    }
    const l = Math.hypot(gx, gy, gz) || 1;
    positions[X] = x; positions[X + 1] = y; positions[X + 2] = z;
    normals[X] = gx / l; normals[X + 1] = gy / l; normals[X + 2] = gz / l;
    mn[0] = Math.min(mn[0], x); mn[1] = Math.min(mn[1], y); mn[2] = Math.min(mn[2], z);
    mx[0] = Math.max(mx[0], x); mx[1] = Math.max(mx[1], y); mx[2] = Math.max(mx[2], z);
    mark(x, y, z);
  }

  // skewer point: the thick column closest to the centre of mass
  const cols = new Map<number, [number, number, number]>();
  let thick = 0;
  for (const q of pts) {
    const key = q % nxy, k = (q / nxy) | 0, c = cols.get(key);
    if (c) { c[0]++; c[1] = Math.min(c[1], k); c[2] = Math.max(c[2], k); thick = Math.max(thick, c[0]); }
    else cols.set(key, [1, k, k]);
  }
  sx /= pts.length; sy /= pts.length;
  let best = 1e9, center: [number, number, number] = [0, 0, 0];
  for (const [key, c] of cols) {
    if (c[0] < thick * 0.6) continue;
    const i = key % nx, j = (key / nx) | 0, d = (i - sx) ** 2 + (j - sy) ** 2;
    if (d < best) { best = d; center = [o[0] + i * s, o[1] + j * s, o[2] + ((c[1] + c[2]) / 2) * s]; }
  }
  return {
    kind, planes, mask, positions, normals, index: new Uint32Array(idx),
    min: mn, max: mx, volume: pts.length * s ** 3, center, cells,
  };
}
