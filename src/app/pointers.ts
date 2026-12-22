import type { Hit } from '../geometry/pick';
import type { App } from './App';

const SLOP = 6, TAP_MS = 450;
type Mode = 'idle' | 'press' | 'pull' | 'orbit' | 'cut' | 'pinch' | 'spent';

/** One pointer pulls, orbits or cuts; a second pointer always turns the gesture into a pinch. */
export function bindPointers(app: App) {
  const el = app.canvas, pts = new Map<number, number[]>();
  let mode: Mode = 'idle', start: number[] = [0, 0], prev: number[] = [0, 0], t0 = 0, hit: Hit | null = null, gap = 0, hadMenu = false;
  let hover: number[] | null = null;
  const cls = (c: string | null) => { for (const k of ['pull', 'turn', 'over']) el.classList.toggle(k, k === c); };
  const spread = () => { const [a, b] = [...pts.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; };

  const target = (p: number[]) => {
    // follow the pointer in the plane through the grabbed point that faces the camera
    const r = app.cam.ray(p[0], p[1]), f = app.cam.forward(), h = hit!.at;
    const k = ((h[0] - r.o[0]) * f[0] + (h[1] - r.o[1]) * f[1] + (h[2] - r.o[2]) * f[2]) / (r.d[0] * f[0] + r.d[1] * f[1] + r.d[2] * f[2]);
    return r.o.map((o, i) => o + r.d[i] * k);
  };
  const cancel = () => { app.world.releaseAll(); app.ui.stroke(null); cls(null); };

  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur();
    el.setPointerCapture(e.pointerId);
    const p = [e.clientX, e.clientY];
    pts.set(e.pointerId, p);
    app.ui.openPop(null);
    if (pts.size === 2) { cancel(); app.ui.closeMenu(); mode = 'pinch'; gap = spread(); return; }
    if (pts.size > 2) return;
    hadMenu = app.ui.menuOpen;
    app.ui.closeMenu();
    start = prev = p; t0 = performance.now();
    if (app.cutting) { mode = 'cut'; hit = null; return; }
    hit = app.hit(p[0], p[1]);
    mode = 'press';
  });

  el.addEventListener('pointermove', (e) => {
    const p = [e.clientX, e.clientY];
    if (!pts.has(e.pointerId)) { if (e.pointerType === 'mouse') hover = p; return; }
    pts.set(e.pointerId, p);
    if (mode === 'pinch') {
      if (pts.size < 2) return;
      const g = spread(); app.cam.zoom(gap / g); gap = g; return;
    }
    if (mode === 'press' && Math.hypot(p[0] - start[0], p[1] - start[1]) > SLOP) {
      if (hit && app.isPaused) { app.ui.note('Paused. Resume to pull the jelly.'); mode = 'spent'; return; }
      if (hit) { mode = 'pull'; app.world.grab(e.pointerId, hit.body, hit.rest, hit.at); cls('pull'); }
      else { mode = 'orbit'; cls('turn'); }
    }
    if (mode === 'pull') app.world.drag(e.pointerId, target(p));
    else if (mode === 'orbit') { app.cam.orbit(p[0] - prev[0], p[1] - prev[1]); app.sync(); }
    else if (mode === 'cut') app.ui.stroke(start, p);
    prev = p;
  });

  const end = (e: PointerEvent, ok: boolean) => {
    if (!pts.delete(e.pointerId)) return;
    const was = mode, p = [e.clientX, e.clientY];
    app.world.release(e.pointerId);
    app.ui.stroke(null);
    if (ok && was === 'cut') app.split(start, p);
    if (ok && was === 'press' && performance.now() - t0 < TAP_MS && hit) app.openMenu(hit.body);
    else if (ok && was === 'press' && !hit && hadMenu) app.redraw();
    // after a pinch the remaining finger does nothing until it lifts
    mode = pts.size ? 'spent' : 'idle';
    cls(null);
  };
  el.addEventListener('pointerup', (e) => end(e, true));
  el.addEventListener('pointercancel', (e) => end(e, false));
  el.addEventListener('pointerleave', () => (hover = null));
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('wheel', (e) => { e.preventDefault(); app.cam.zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode ? 20 : 1))) * (e.ctrlKey ? 0.01 : 0.0018))); }, { passive: false });
  // iOS Safari: keep page zoom and rubber-banding out of the playground
  for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, (e) => e.preventDefault());
  document.addEventListener('touchmove', (e) => { if (!(e.target as Element).closest?.('input')) e.preventDefault(); }, { passive: false });

  el.addEventListener('keydown', (e) => {
    const k = e.key, step = 14;
    if (k === 'ArrowLeft') app.cam.orbit(-step, 0); else if (k === 'ArrowRight') app.cam.orbit(step, 0);
    else if (k === 'ArrowUp') app.cam.orbit(0, step); else if (k === 'ArrowDown') app.cam.orbit(0, -step);
    else if (k === '+' || k === '=') app.cam.zoom(0.9); else if (k === '-') app.cam.zoom(1.11);
    else if (k === 'Enter') app.cycleMenu(); else return;
    e.preventDefault(); app.sync();
  });

  // cursor feedback, at most a few times a second
  setInterval(() => {
    if (!hover || mode !== 'idle' || app.cutting) return;
    el.classList.toggle('over', !!app.hit(hover[0], hover[1]));
    hover = null;
  }, 90);
}
