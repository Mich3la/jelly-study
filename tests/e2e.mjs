// Drives the built page with real mouse/touch events. usage: node tests/e2e.mjs [desktop|mobile|nogpu]
import { createRequire } from 'module';
import { mkdirSync } from 'fs';
const { chromium } = createRequire('/')('playwright');
const OUT = process.env.OUT ?? 'test-results'; mkdirSync(OUT, { recursive: true });
// each flow runs in its own process: <desktop|mobile>:<touch|edit|limit>, or nogpu
const [which, flow] = (process.argv[2] ?? 'desktop:touch').split(':'), url = new URL('../dist/index.html', import.meta.url).href;
let bad = 0; const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'} [${which}] ${m}`); if (!c) bad++; };
const gl = which === 'nogpu' ? ['--disable-gpu', '--disable-3d-apis'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const b = await chromium.launch({ args: gl });
const mobile = which === 'mobile';
const p = await b.newPage({ viewport: mobile ? { width: 360, height: 740 } : { width: 1440, height: 900 }, hasTouch: mobile, isMobile: mobile });
const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text().slice(0, 300)));
const shot = (n) => p.screenshot({ path: `${OUT}/${which}-${n}.png` });
await p.goto(url + '?debug');

if (which === 'nogpu') {
  await p.waitForSelector('.still img');
  ok(await p.evaluate(() => { const i = document.querySelector('.still img'); return i.complete && i.naturalWidth > 200; }), 'still image shown');
  ok(/Still preview/.test(await p.textContent('.still figcaption')), 'labelled as a still preview');
  ok(await p.evaluate(() => [...document.querySelectorAll('button,input')].every((e) => e.disabled)), 'all simulation controls disabled');
  await shot('still');
} else {
  await p.waitForFunction(() => window.jelly && !jelly.busy, null, { timeout: 60000 });
  const wait = (ms) => p.waitForTimeout(ms);
  const J = (f, a) => p.evaluate(f, a);
// fast-forward the app's own solver until it falls asleep (up to 15 simulated seconds)
  const calm = async () => { const t = await J(() => { let i = 0; const w = jelly.world, s = w.timeScale; while (!w.asleep && i < 900) { w.step(8); i++; } w.timeScale = s; jelly.stamp++; for (const v of jelly.items) v.view.sync(); jelly.cam.snap(); jelly.gfx.setStick(w.stick, 9); jelly.redraw(); return i; }); if (t >= 900) ok(false, 'did not settle within 15 s'); await wait(60); };
  // screen position of an item's surface point, found by picking
  const spot = (i, dx = 0, dy = 0) => J(([i, dx, dy]) => {
    const it = jelly.items[i], b = it.body.box, c = jelly.cam.project([(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2]);
    for (let r = 0; r < 160; r += 6) for (let a = 0; a < 6.3; a += 0.5) { const x = c[0] + dx + Math.cos(a) * r, y = c[1] + dy + Math.sin(a) * r; if (document.elementFromPoint(x, y)?.id === 'stage' && jelly.hit(x, y)?.body === it.body) return [x, y]; }
  }, [i, dx, dy]);
  const far = (i) => J((i) => { const b = jelly.items[i].body; let m = 0; for (let a = 0; a < b.x.length; a++) m = Math.max(m, Math.abs(b.x[a] - b.rest[a] - b.home[a % 3])); return m; }, i);
  const n = () => J(() => jelly.items.length);
  const cdp = mobile ? await p.context().newCDPSession(p) : null;
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const drag = async (a, c, hold) => {
    if (mobile) { await touch('touchStart', [a]); for (let i = 1; i <= 6; i++) await touch('touchMove', [[a[0] + (c[0] - a[0]) * i / 6, a[1] + (c[1] - a[1]) * i / 6]]); await hold?.(); await touch('touchEnd', []); }
    else { await p.mouse.move(...a); await p.mouse.down(); await p.mouse.move(...c, { steps: 6 }); await hold?.(); await p.mouse.up(); }
  };
  const tap = (q) => (mobile ? p.touchscreen.tap(...q) : p.mouse.click(...q));
  const press = (s, o = {}) => (mobile ? p.tap(s, { timeout: 8000, ...o }) : p.click(s, { timeout: 8000, ...o }));
  const menu = () => p.isVisible('#menu');
  // software GL in CI is slow: draw small, the interaction under test is unchanged
  await J(() => { jelly.scales = [0.5]; jelly.gfx.resize(innerWidth, innerHeight, 0.5); });
  let q, f = 0, o = 0;
  if (flow === 'touch') {
  await calm(); await shot('start');

  // layout
  const L = await J(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const add = r('.add .pills'), bar = r('.toolbar'), ab = r('.about'), t = r('.title');
    return { over: hit(ab, bar) || hit(add, t) || hit(add, bar), c: [add, bar].map((q) => Math.abs((q.left + q.right) / 2 - innerWidth / 2)), wide: document.documentElement.scrollWidth <= innerWidth && bar.left >= 0 && t.right <= innerWidth + 1,
      z: +getComputedStyle(document.querySelector('.title')).zIndex < +getComputedStyle(document.querySelector('#stage')).zIndex, font: document.fonts.check('700 40px "Outfit Variable"'),
      small: [...document.querySelectorAll('.tool')].filter((e) => e.getBoundingClientRect().width < 44 || e.getBoundingClientRect().height < 44).length }; });
  ok(!L.over && L.wide && L.c.every((v) => v < 1.5) && L.z && L.font && !L.small, `layout: no overlaps, centred, nothing clipped, title behind canvas, Outfit loaded, 44px tools ${JSON.stringify(L)}`);

  // grab / release / tap / orbit
  q = await spot(0, 0, 60); let yaw = await J(() => jelly.cam.to.yaw), peak = 0;
  await drag(q, [q[0] + 90, q[1] - 40], async () => { await wait(1300); peak = await far(0); await shot('pull'); });
  ok(peak > 0.25 && !(await menu()) && yaw === (await J(() => jelly.cam.to.yaw)), `drag on pear stretches it (${peak.toFixed(2)}), no menu, no orbit`);
  await calm(); ok((await far(0)) < 0.02, 'springs back and settles');
  await drag([30, mobile ? 560 : 640], [110, mobile ? 540 : 620]);
  ok(Math.abs(yaw - (await J(() => jelly.cam.to.yaw))) > 0.2 && (await far(0)) < 0.02, 'drag on empty space orbits');
  if (mobile) {
    await calm(); q = await spot(0); const d0 = await J(() => jelly.cam.to.dist);
    await touch('touchStart', [q]); await touch('touchStart', [q, [q[0] + 60, q[1]]]);
    for (let i = 1; i < 6; i++) await touch('touchMove', [[q[0] - i * 8, q[1]], [q[0] + 60 + i * 8, q[1]]]);
    await touch('touchEnd', [q]); await touch('touchMove', [[q[0] - 90, q[1] + 60]]); await touch('touchEnd', []);
    ok((await J(() => jelly.cam.to.dist)) < d0 * 0.8 && (await far(0)) < 0.05 && !(await menu()), 'pinch zooms without stretching or opening the menu');
    ok(await J(() => scrollY === 0 && visualViewport.scale === 1), 'page neither scrolled nor zoomed');
  } else {
    const d0 = await J(() => jelly.cam.to.dist); await p.mouse.move(720, 450); await p.mouse.wheel(0, -200);
    await wait(200); ok((await J(() => jelly.cam.to.dist)) < d0, 'wheel zooms');
  }

  // view popover
  await press('#t-view'); await press('[data-view=side]'); await calm(); await shot('side');
  await press('[data-view=front]'); await press('#slow'); ok((await J(() => jelly.world.timeScale)) === 0.2, 'slow motion'); await press('#slow');
  await press('#pause'); ok(await p.isDisabled('#t-shake'), 'pause disables Shake'); await press('#pause'); await press('[data-view=quarter]'); await shot('view');
  await press('#t-feel'); await p.fill('#firm', '90'); ok((await J(() => jelly.world.firmness)) === 0.9, 'firmness slider'); await p.fill('#firm', '60'); await press('#t-feel');
  await press('#t-shake'); await wait(700); ok((await far(0)) > 0.02, 'shake excites the jelly');

  // add, recolour, duplicate
  for (const k of ['orange', 'cucumber']) await press(`[data-kind=${k}]`);
  await calm(); ok((await n()) === 3, 'added orange and cucumber');
  ok(await J(() => { const B = jelly.items.map((i) => i.body.box); return B.every((a, i) => B.every((c, j) => i === j || a[0] > c[3] || c[0] > a[3] || a[1] > c[4] || c[1] > a[4])); }), 'items do not overlap');
  await tap(await spot(1)); ok(await menu(), 'tap opens menu'); await wait(200); await shot('menu');
  ok(await J(() => { const m = document.querySelector('#menu').getBoundingClientRect(), t = document.querySelector('.toolbar').getBoundingClientRect(), a = document.querySelector('.add').getBoundingClientRect(); return m.left >= 0 && m.right <= innerWidth && m.top >= a.bottom && m.bottom <= t.top; }), 'menu clear of controls');
  await press('[data-tint="#2fa9b8"]'); ok((await J(() => jelly.items[1].tint)) === '#2fa9b8', 'recolour');
  await press('#m-dup'); await calm(); ok((await n()) === 4 && (await J(() => jelly.items[3].tint)) === '#2fa9b8', 'duplicate keeps colour');

  } else if (flow === 'edit') {
  for (const k of ['orange', 'cucumber', 'orange']) await press(`[data-kind=${k}]`);
  // split
  await press('#t-view'); await press('[data-view=front]'); await press('#t-split'); await calm();
  await drag([20, mobile ? 640 : 560], [60, mobile ? 646 : 566]); ok((await n()) === 4, 'stroke that misses changes nothing');
  const B = await J(() => { const b = jelly.items[0].body.box, m = 0.08; return [[b[0] - m, -0.35, 0.4], [b[3] + m, 0.15, 0.4]].map((v) => jelly.cam.project(v)); });
  if (!mobile) { await p.mouse.move(...B[0]); await p.mouse.down(); await p.mouse.move(...B[1], { steps: 5 }); await shot('stroke'); await p.mouse.up(); } else await drag(B[0], B[1]);
  ok((await n()) === 5, `split pear into two (${await n()} items)`); await calm(); await shot('split');
  ok(await J(() => jelly.items.slice(-2).every((i) => i.body.piece.planes.length === 1)), 'both halves are real cut solids');
  await press('#t-hand');
  for (const i of [3, 4]) { q = await spot(i); await drag(q, [q[0] + 45, q[1] + 25], async () => { await wait(900); f = await far(i); o = await far(7 - i); }); ok(f > 0.1 && o < f * 0.7, `half ${i - 2} pulls independently (${f.toFixed(2)} vs ${o.toFixed(2)})`); await calm(); }

  // stack
  await press('#t-stack'); await wait(300); await calm(); await shot('stack');
  ok((await p.textContent('#t-stack span')) === 'Unstack', 'button reads Unstack');
  const off = () => J(() => { const s = jelly.world.stick, c = [0, 0, 0]; return Math.max(...jelly.items.map(({ body: b }) => { b.embed(...b.piece.center, c); const t = (c[2] - s.a[2]) / (s.b[2] - s.a[2]); return Math.hypot(c[0] - s.a[0] - (s.b[0] - s.a[0]) * t, c[1] - s.a[1] - (s.b[1] - s.a[1]) * t); })); });
  ok((await off()) < 0.03, 'all pieces centred on the skewer');
  await press('#t-split', { force: true }); ok(/Unstack first/.test(await p.textContent('#note')) && !(await J(() => jelly.cutting)), 'Split refuses while stacked and says why');
  await press('[data-kind=bear]'); await wait(300); await calm(); ok((await n()) === 6 && (await off()) < 0.03, 'added bear joins the stack'); await shot('stack2');
  const top = await J(() => jelly.items.findIndex((i) => i.kind === 'cucumber')); q = await spot(top);
  await drag(q, [q[0] + 60, q[1] + 30], async () => { await wait(1000); f = await far(top); o = await off(); await shot('stackpull'); });
  ok(f > 0.05 && o < 0.2, `stacked piece stretches (${f.toFixed(2)}) while its centre stays on the stick (${o.toFixed(3)})`); await calm();
  await tap(await spot(top)); await press('#m-del'); await wait(300); await calm(); ok((await n()) === 5 && (await off()) < 0.03, 'removed a piece; stack closed up');
  await press('#t-stack'); await wait(300); let mx = 0; for (let i = 0; i < 8; i++) { await wait(150); mx = Math.max(mx, ...(await J(() => jelly.items.map((i) => i.body.volumeRatio())))); }
  await calm(); ok(mx < 1.15 && (await J(() => !jelly.world.stick)), `unstack is calm (max volume ratio ${mx.toFixed(2)})`); await shot('unstacked');

  } else {
  // limit, reset, resources
  for (const k of 'bear melon orange cucumber pear bear cucumber orange melon cucumber cucumber'.split(' ')) await press(`[data-kind=${k}]`);
  ok((await n()) === 12 && (await p.isDisabled('[data-kind=bear]')), 'limit of 12 reached, Add disabled'); await calm(); await shot('full');
  await press('#t-reset'); await calm();
  const R = await J(() => ({ n: jelly.items.length, k: jelly.items[0].kind, view: jelly.cam.current, mem: jelly.gfx.gl.info.memory.geometries, tex: jelly.gfx.gl.info.memory.textures, f: jelly.world.firmness }));
  ok(R.n === 1 && R.k === 'pear' && R.view === 'quarter' && R.f === 0.6 && (await far(0)) < 0.02 && R.mem <= 5 && R.tex <= 4, `reset restores the scene, GPU memory released ${JSON.stringify(R)}`);
  // keyboard
  await p.focus('#stage'); await p.keyboard.press('Enter'); ok(await menu(), 'keyboard opens menu'); await p.keyboard.press('Escape'); ok(!(await menu()), 'Escape closes it');
  }
}
ok(!errs.length, 'no page errors ' + errs.slice(0, 2).join(' | '));
await b.close(); process.exit(bad ? 1 : 0);
