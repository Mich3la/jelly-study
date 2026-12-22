/** Headless solver checks: meshes, stability, ringing, volume, cuts, stacking, timing. */
import { buildPieces, type Piece } from '../src/geometry/piece';
import { KINDS } from '../src/geometry/shapes';
import { SoftBody } from '../src/physics/SoftBody';
import { World, DT } from '../src/physics/World';

let bad = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const meshVolume = (p: Piece) => {
  let v = 0; const P = p.positions, I = p.index;
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [I[t] * 3, I[t + 1] * 3, I[t + 2] * 3];
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
};
const closed = (p: Piece) => {
  const e = new Map<string, number>();
  for (let t = 0; t < p.index.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = p.index[t + k], b = p.index[t + ((k + 1) % 3)], s = a < b ? 1 : -1, key = a < b ? `${a}_${b}` : `${b}_${a}`;
    e.set(key, (e.get(key) ?? 0) + s);
  }
  return [...e.values()].every((n) => n === 0);
};
const finite = (b: SoftBody) => b.x.every(Number.isFinite);

for (const k of KINDS) {
  const t = performance.now(), ps = buildPieces(k), p = ps[0], b = new SoftBody(p);
  const v = meshVolume(p);
  ok(ps.length === 1 && closed(p) && v > 0 && Math.abs(v / p.volume - 1) < 0.06,
    `${k}: closed mesh, ${p.positions.length / 3} verts, vol ${v.toFixed(2)}, ${b.n} nodes ${b.m} cells ${b.sn} spheres, ${(performance.now() - t).toFixed(0)}ms`);
  // embedding reproduces the rest shape exactly
  const o = [0, 0, 0]; let e = 0;
  for (let i = 0; i < p.positions.length; i += 3) { b.embed(p.positions[i], p.positions[i + 1], p.positions[i + 2], o); e = Math.max(e, Math.abs(o[0] - p.positions[i]), Math.abs(o[1] - p.positions[i + 1]), Math.abs(o[2] - p.positions[i + 2])); }
  ok(e < 1e-4, `${k}: embedding error ${e.toExponential(1)}`);
}

{ // grab, hold, release
  const w = new World(), b = new SoftBody(buildPieces('pear')[0]);
  w.bodies = [b];
  w.grab(1, b, [0.05, 1.1, 0.4], [0.05, 1.1, 0.4]);
  w.drag(1, [1.1, 1.7, 0.4]);
  const top = [0, 0, 0], bot = [0, 0, 0];
  const log: string[] = [];
  for (let f = 0; f < 60; f++) { w.step(8); if (f % 6 === 0) { b.embed(0.05, 1.1, 0.4, top); log.push(top[0].toFixed(2)); } }
  b.embed(0.05, 1.1, 0.4, top); b.embed(0, -1.2, 0.4, bot);
  console.log('  pull x(t):', log.join(' '));
  ok(top[0] - 0.05 > 0.6 && Math.abs(bot[0]) < 0.45 * (top[0] - 0.05), `localised pull: top moved ${(top[0] - 0.05).toFixed(2)}, base ${bot[0].toFixed(2)}`);
  ok(Math.abs(b.volumeRatio() - 1) < 0.05, `volume held while stretched: ${b.volumeRatio().toFixed(3)}`);
  w.release(1);
  const xs: number[] = [];
  for (let f = 0; f < 300; f++) { w.step(8); b.embed(0.05, 1.1, 0.4, top); b.embed(0, -1.2, 0.4, bot); xs.push(top[0] - bot[0] - 0.05); }
  console.log('  ring:', xs.slice(0, 90).filter((_, i) => i % 3 === 0).map((v) => v.toFixed(2)).join(' '));
  let cross = 0; for (let i = 1; i < 120; i++) if (xs[i] * xs[i - 1] < 0) cross++;
  const over = Math.min(...xs);
  ok(over < -0.03 && over > -0.7, `overshoot ${over.toFixed(2)}`);
  ok(cross >= 3, `lingering vibration: ${cross} crossings in 2 s (~${(cross / 4).toFixed(1)} Hz)`);
  ok(Math.max(...xs.slice(240).map(Math.abs)) < 0.02, `settles: residual ${Math.max(...xs.slice(240).map(Math.abs)).toFixed(4)}`);
}
{ // abuse
  const w = new World(), b = new SoftBody(buildPieces('pear')[0]); w.bodies = [b];
  let worst = 0, vmin = 9, vmax = 0;
  for (let i = 0; i < 40; i++) {
    const p = b.piece.positions, a = ((i * 7919) % (p.length / 3)) * 3, r = [p[a], p[a + 1], p[a + 2]], s = [0, 0, 0];
    b.embed(r[0], r[1], r[2], s);
    w.firmness = (i % 5) / 4; w.damping = (i % 3) / 2;
    w.grab(1, b, r, s);
    w.drag(1, [s[0] + Math.sin(i) * 9, s[1] + Math.cos(i * 2) * 9, s[2] + Math.sin(i * 3) * 9]);
    if (i % 9 === 0) w.shake();
    for (let f = 0; f < 12; f++) { w.step(8); const v = b.volumeRatio(); vmin = Math.min(vmin, v); vmax = Math.max(vmax, v); }
    w.release(1);
    for (let f = 0; f < 5; f++) w.step(8);
    worst = Math.max(worst, b.activity());
  }
  w.firmness = 0.6; w.damping = 0.4;
  for (let f = 0; f < 420; f++) w.step(8);
  ok(finite(b) && b.activity() < 0.02, `40 violent grabs: volume ${vmin.toFixed(2)}–${vmax.toFixed(2)}, settles to ${b.activity().toFixed(4)}, asleep=${w.asleep}`);
}
{ // cuts
  const src = new SoftBody(buildPieces('pear')[0]);
  const n: [number, number, number] = [0.6, 0.8, 0], neg = n.map((v) => -v) as typeof n;
  const parts = [...buildPieces('pear', [{ n, d: 0 }], src.piece.mask), ...buildPieces('pear', [{ n: neg, d: -0 }], src.piece.mask)];
  const total = parts.reduce((s, p) => s + p.volume, 0);
  ok(parts.length === 2 && parts.every((p) => closed(p) && meshVolume(p) > 0), `pear cut: ${parts.length} closed pieces, volume kept ${(total / src.piece.volume).toFixed(3)}`);
  const w = new World(); w.bodies = parts.map((p) => new SoftBody(p, src));
  w.bodies[0].goal[0] -= 0.12;  w.bodies[1].goal[0] += 0.12; w.bodies[1].goal[1] += 0.32;
  let peak = 0; for (let f = 0; f < 240; f++) { w.step(8); peak = Math.max(peak, ...w.bodies.map((b) => b.activity())); }
  ok(w.bodies.every(finite) && peak < 6, `cut pieces separate calmly: peak speed ${peak.toFixed(2)}, final ${Math.max(...w.bodies.map((b) => b.activity())).toFixed(3)}`);
  const legs = buildPieces('bear', [{ n: [0, 1, 0], d: -1.06 }]);
  ok(legs.length === 2 && legs.every(closed), `cut through bear legs gives ${legs.length} separate closed components`);
}
{ // stack + timing
  const w = new World(); const ks = ['pear', 'melon', 'bear', 'orange', 'cucumber', 'orange'] as const;
  w.bodies = ks.map((k) => new SoftBody(buildPieces(k)[0]));
  let z = -2; w.bodies.forEach((b, i) => { b.place(i * 3 - 6, 0.3, 0); const p = b.piece; b.goal[0] = -p.center[0]; b.goal[1] = -p.center[1]; b.goal[2] = z - p.min[2]; z += p.max[2] - p.min[2] + 0.06; });
  w.beginTransit('stack'); w.setStick({ x: 0, y: 0, z0: -3, z1: z + 1 });
  let peak = 0; for (let f = 0; f < 240; f++) w.step(8);
  const c = [0, 0, 0], off = () => Math.max(...w.bodies.map((b) => { b.embed(b.piece.center[0], b.piece.center[1], b.piece.center[2], c); const s = w.stick!, t = (c[2] - s.a[2]) / (s.b[2] - s.a[2]); return Math.hypot(c[0] - s.a[0] - (s.b[0] - s.a[0]) * t, c[1] - s.a[1] - (s.b[1] - s.a[1]) * t); }));
  ok(off() < 0.02, `stacked: centres ${off().toFixed(4)} from stick`);
  const b = w.bodies[1], s = [0, 0, 0]; b.embed(1.0, -0.9, 0.3, s); w.grab(1, b, [1.0, -0.9, 0.3], s); w.drag(1, [s[0] + 0.5, s[1], s[2] + 1.5]);
  let order = 9, o2 = 0;
  for (let f = 0; f < 120; f++) { w.step(8); o2 = Math.max(o2, off()); for (let i = 1; i < 6; i++) order = Math.min(order, mid(w.bodies[i]) - mid(w.bodies[i - 1])); }
  function mid(q: SoftBody) { let m = 0; for (let i = 2; i < q.x.length; i += 3) m += q.x[i]; return m / q.n; }
  ok(order > 0.2 && o2 < 0.12, `pulling a layer: order kept (min gap ${order.toFixed(2)}), centre off stick ≤ ${o2.toFixed(3)}`);
  peak = 0; w.release(1); w.setStick(null); w.bodies.forEach((q, i) => { q.goal[0] = i * 3 - 6; q.goal[1] = 0.3; q.goal[2] = 0; }); w.beginTransit('free');
  for (let f = 0; f < 400; f++) { w.step(8); peak = Math.max(peak, ...w.bodies.map((q) => q.activity())); }
  ok(w.bodies.every(finite) && peak < 25 && Math.max(...w.bodies.map((q) => q.activity())) < 0.03, `unstack settles, peak speed ${peak.toFixed(1)}`);
  w.bodies.push(...ks.map((k, i) => { const q = new SoftBody(buildPieces(k)[0]); q.place(i * 3 - 6, 5, 0); return q; }));
  const t = performance.now(); for (let f = 0; f < 120; f++) w.step(8);
  const ms = (performance.now() - t) / 120;
  ok(ms < 12, `12 bodies: ${ms.toFixed(2)} ms per 60 Hz frame (${w.bodies.reduce((a, q) => a + q.m, 0)} cells × 8 substeps)`);
}
void DT;
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
