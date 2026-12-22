import '@fontsource-variable/outfit/wght.css';
import './style.css';
import still from './assets/still.webp';
import { App } from './app/App';
import { Renderer } from './render/Renderer';
import { Ui } from './ui/Ui';

const canvas = document.getElementById('stage') as HTMLCanvasElement, root = document.getElementById('ui')!;

function fallback(why: string) {
  canvas.hidden = true;
  const noop = () => {};
  new Ui(root, { add: noop, tool: noop, stack: noop, shake: noop, reset: noop, firmness: noop, damping: noop, view: noop, slow: noop, pause: noop, tint: noop, duplicate: noop, remove: noop, menuClosed: noop })
    .still(still, why);
}

const NO_GPU = 'This browser or device doesn’t offer WebGL 2, so the live jelly can’t run here.';
if (!Renderer.supported()) fallback(NO_GPU);
else {
  try {
    const app = new App(canvas, root);
    canvas.addEventListener('webglcontextlost', () => fallback('The graphics device stopped responding. Reload the page to bring the live jelly back.'));
    if (location.search.includes('debug') || location.hash === '#debug') Object.assign(window, { jelly: app });
  } catch (e) {
    console.error(e);
    fallback(NO_GPU);
  }
}
