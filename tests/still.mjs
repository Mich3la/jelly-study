// Regenerates src/assets/still.webp (the no-GPU preview) from the real renderer. Run after `npm run build`.
import { createRequire } from 'module'; import { writeFileSync } from 'fs';
const { chromium } = createRequire('/')('playwright');
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 1000 } });
await p.goto(new URL('../dist/index.html', import.meta.url).href + '?debug');
await p.waitForFunction(() => window.jelly && !jelly.busy);
const d = await p.evaluate(() => { const j = jelly; j.gfx.resize(900, 1000, 1.5); j.cam.snap(); j.gfx.render(j.cam.cam);
  const s = j.canvas, c = document.createElement('canvas'), w = s.width * 0.8, y = s.height * 0.13, h = s.height * 0.82; c.width = w * 0.75; c.height = h * 0.75; c.getContext('2d').drawImage(s, (s.width - w) / 2, y, w, h, 0, 0, c.width, c.height); return c.toDataURL('image/webp', 0.9); });
writeFileSync(new URL('../src/assets/still.webp', import.meta.url), Buffer.from(d.split(',')[1], 'base64')); await b.close();
