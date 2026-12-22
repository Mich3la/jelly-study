import { KINDS, SHAPES, type Kind } from '../geometry/shapes';
import type { ViewName } from '../render/OrbitCamera';
import { fruit, icons } from './icons';

export type Tool = 'hand' | 'split';
export const TINTS: [string, string | null][] = [['Natural', null], ['Cherry', '#e0384a'], ['Apricot', '#f79a3a'], ['Lime', '#8fc93a'], ['Lagoon', '#2fa9b8'], ['Grape', '#8a5cc7']];

export interface Actions {
  add(k: Kind): void; tool(t: Tool): void; stack(): void; shake(): void; reset(): void;
  firmness(v: number): void; damping(v: number): void; view(v: ViewName): void; slow(on: boolean): void; pause(on: boolean): void;
  tint(c: string | null): void; duplicate(): void; remove(): void; menuClosed(): void;
}
export interface State { tool: Tool; stacked: boolean; paused: boolean; slow: boolean; count: number; max: number; firmness: number; damping: number; view: ViewName | null; reduced: boolean; busy: boolean }

const short: Partial<Record<Kind, string>> = { pear: 'Pear', cucumber: 'Cucumber', melon: 'Watermelon', orange: 'Orange' };
const tool = (id: string, icon: string, label: string, extra = '') => `<button type="button" class="tool" id="t-${id}" ${extra}>${icon}<span>${label}</span></button>`;

/** All DOM. Knows nothing about physics or WebGL: state in, actions out. */
export class Ui {
  readonly root: HTMLElement;
  private $ = <T extends HTMLElement = HTMLButtonElement>(id: string) => this.root.querySelector<T>('#' + id)!;
  private noteTimer = 0;
  private pop: 'feel' | 'view' | null = null;

  constructor(root: HTMLElement, private act: Actions) {
    this.root = root;
    root.innerHTML = `
      <header class="bar"><span class="mark">${fruit.pear}Jelly Study</span><span>Soft-body playground</span></header>
      <section class="add" aria-label="Add item">
        <p>Add item <span id="count"></span></p>
        <div class="pills">${KINDS.map((k) => {
          const n = SHAPES[k].label;
          return `<button type="button" class="pill" data-kind="${k}" aria-label="Add ${n.toLowerCase()}">${fruit[k]}<span class="long">${n}</span><span class="short">${short[k] ?? n}</span></button>`;
        }).join('')}</div>
      </section>
      <p class="about" id="about">A small study in softness. Pull a slice and let it ring, cut it with one stroke, or thread the pieces on a skewer.</p>
      <div class="dock" id="dock">
        <p class="note" id="note" role="status" aria-live="polite"></p>
        <div class="pop" id="pop-feel" role="group" aria-label="Feel" hidden>
          <label for="firm">Firmness <output id="firm-o"></output></label><input type="range" id="firm" min="0" max="100">
          <label for="damp">Damping <output id="damp-o"></output></label><input type="range" id="damp" min="0" max="100">
        </div>
        <div class="pop" id="pop-view" role="group" aria-label="View" hidden>
          <div class="seg">${(['front', 'quarter', 'side'] as const).map((v) => `<button type="button" data-view="${v}" ${v === 'quarter' ? 'aria-label="Three-quarter"' : ''}>${{ front: 'Front', quarter: '¾', side: 'Side' }[v]}</button>`).join('')}</div>
          <div class="seg two"><button type="button" id="slow" aria-pressed="false">Slow motion</button><button type="button" id="pause"></button></div>
        </div>
        <div class="toolbar" role="toolbar" aria-label="Tools">
          ${tool('hand', icons.hand, 'Hand', 'aria-pressed="true"')}${tool('split', icons.split, 'Split', 'aria-pressed="false"')}${tool('stack', icons.stack, 'Stack', 'aria-pressed="false"')}
          <i></i>${tool('shake', icons.shake, 'Shake')}${tool('feel', icons.feel, 'Feel', 'aria-expanded="false" aria-controls="pop-feel"')}${tool('view', icons.view, 'View', 'aria-expanded="false" aria-controls="pop-view"')}
          <i></i>${tool('reset', icons.reset, 'Reset')}
        </div>
      </div>
      <div class="menu" id="menu" role="dialog" hidden>
        <div class="swatches" role="group" aria-label="Color">${TINTS.map(([n, c]) => `<button type="button" data-tint="${c ?? ''}" aria-label="${n}" title="${n}" style="--c:${c ?? 'transparent'}"></button>`).join('')}</div>
        <div class="row"><button type="button" id="m-dup">${icons.copy}Duplicate</button><button type="button" id="m-del">${icons.bin}Remove</button></div>
      </div>
      <svg class="stroke" id="stroke" aria-hidden="true"><line/><circle r="3"/><circle r="3"/></svg>`;

    const on = (id: string, f: () => void) => this.$(id).addEventListener('click', f);
    root.querySelectorAll<HTMLElement>('[data-kind]').forEach((b) => b.addEventListener('click', () => act.add(b.dataset.kind as Kind)));
    root.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => b.addEventListener('click', () => act.view(b.dataset.view as ViewName)));
    root.querySelectorAll<HTMLElement>('[data-tint]').forEach((b) => b.addEventListener('click', () => act.tint(b.dataset.tint || null)));
    on('t-hand', () => act.tool('hand'));
    on('t-split', () => act.tool('split'));
    on('t-stack', () => act.stack());
    on('t-shake', () => act.shake());
    on('t-reset', () => act.reset());
    on('t-feel', () => this.openPop(this.pop === 'feel' ? null : 'feel'));
    on('t-view', () => this.openPop(this.pop === 'view' ? null : 'view'));
    on('slow', () => act.slow(this.$('slow').getAttribute('aria-pressed') !== 'true'));
    on('pause', () => act.pause(this.$('pause').dataset.on !== '1'));
    on('m-dup', () => act.duplicate());
    on('m-del', () => act.remove());
    this.$<HTMLInputElement>('firm').addEventListener('input', (e) => act.firmness(+(e.target as HTMLInputElement).value / 100));
    this.$<HTMLInputElement>('damp').addEventListener('input', (e) => act.damping(+(e.target as HTMLInputElement).value / 100));
    addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this.menuOpen) this.closeMenu(true);
      else if (this.pop) { const p = this.pop; this.openPop(null); this.$('t-' + p).focus(); }
    });
  }

  openPop(p: 'feel' | 'view' | null) {
    this.pop = p;
    if (p) this.closeMenu();
    for (const k of ['feel', 'view'] as const) {
      this.$('pop-' + k).hidden = p !== k;
      this.$('t-' + k).setAttribute('aria-expanded', String(p === k));
    }
    this.root.classList.toggle('popped', !!p);
  }

  render(s: State) {
    const full = s.count >= s.max;
    this.$('count').textContent = `${s.count} of ${s.max}`;
    this.$('count').classList.toggle('full', full);
    this.root.querySelectorAll<HTMLButtonElement>('[data-kind]').forEach((b) => (b.disabled = full || s.busy));
    this.press('t-hand', s.tool === 'hand'); this.press('t-split', s.tool === 'split'); this.press('t-stack', s.stacked);
    this.$('t-stack').querySelector('span')!.textContent = s.stacked ? 'Unstack' : 'Stack';
    // Split stays focusable while stacked so it can explain itself
    this.$('t-split').setAttribute('aria-disabled', String(s.stacked || s.paused || !s.count));
    this.$('t-split').title = s.stacked ? 'Unstack first to split' : s.paused ? 'Resume to split' : '';
    this.$('t-shake').disabled = s.paused || !s.count;
    this.$('t-stack').disabled = s.paused || !s.count;
    this.$('m-dup').disabled = full;
    this.press('slow', s.slow);
    const p = this.$('pause');
    p.dataset.on = s.paused ? '1' : '0';
    p.innerHTML = s.paused ? `${icons.play}Resume` : `${icons.pause}Pause`;
    this.root.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === s.view)));
    this.$<HTMLInputElement>('firm').value = String(Math.round(s.firmness * 100));
    this.$<HTMLInputElement>('damp').value = String(Math.round(s.damping * 100));
    this.$('firm-o').textContent = String(Math.round(s.firmness * 100));
    this.$('damp-o').textContent = String(Math.round(s.damping * 100));
    const keep = s.reduced ? 'Drawing at reduced resolution to stay responsive on this device.' : '';
    this.$('about').dataset.quality = keep;
    this.$('t-view').classList.toggle('dot', s.paused || s.slow);
  }
  private press(id: string, on: boolean) { this.$(id).setAttribute('aria-pressed', String(on)); }

  note(text: string, ms = 3600) {
    const n = this.$('note');
    n.textContent = text;
    n.classList.add('on'); this.root.classList.add('noted');
    clearTimeout(this.noteTimer);
    if (ms) this.noteTimer = window.setTimeout(() => { n.classList.remove('on'); this.root.classList.remove('noted'); }, ms);
  }

  get menuOpen() { return !this.$('menu').hidden; }
  openMenu(name: string, tint: string | null, focus: boolean) {
    this.openPop(null);
    const m = this.$('menu');
    m.setAttribute('aria-label', name);
    m.hidden = false;
    this.markTint(tint);
    if (focus) m.querySelector('button')!.focus();
  }
  markTint(tint: string | null) {
    this.root.querySelectorAll<HTMLElement>('[data-tint]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.tint || null) === tint)));
  }
  closeMenu(refocus = false) {
    if (!this.menuOpen) return;
    this.$('menu').hidden = true;
    this.act.menuClosed();
    if (refocus) document.getElementById('stage')?.focus();
  }
  /** beside the object if there is room, otherwise over it, always clear of the controls */
  placeMenu(x0: number, x1: number, y0: number, y1: number) {
    const m = this.$('menu'), w = m.offsetWidth, h = m.offsetHeight, s = this.free();
    let x = x1 + 14, y = (y0 + y1) / 2;
    if (x + w > innerWidth - 12) x = x0 - 14 - w;
    if (x < 12) { // no room on either side: go below or above, whichever has more space
      x = (x0 + x1 - w) / 2;
      y = innerHeight - s.bottom - y1 > y0 - s.top ? y1 + 10 + h / 2 : y0 - 10 - h / 2;
    }
    x = Math.max(12, Math.min(innerWidth - 12 - w, x));
    const top = Math.max(s.top + 8, Math.min(innerHeight - s.bottom - 8 - h, y - h / 2));
    m.style.transform = `translate(${Math.round(x)}px,${Math.round(top)}px)`;
  }

  /** space taken by the controls at the top and bottom */
  free() {
    const add = this.root.querySelector('.add')!.getBoundingClientRect(), bar = this.root.querySelector('.toolbar')!.getBoundingClientRect();
    return { top: add.bottom, bottom: innerHeight - bar.top };
  }
  /** the picture also stays above the description where that sits over the toolbar */
  clear() {
    const f = this.free(), about = this.root.querySelector('.about')!.getBoundingClientRect(), bar = innerHeight - f.bottom;
    return about.height && about.bottom <= bar ? { ...f, bottom: innerHeight - about.top - 18 } : f;
  }

  stroke(a: number[] | null, b?: number[]) {
    const s = this.root.querySelector<SVGElement>('#stroke')!;
    s.classList.toggle('on', !!a);
    if (!a || !b) return;
    const [l, c0, c1] = Array.from(s.children);
    l.setAttribute('x1', String(a[0])); l.setAttribute('y1', String(a[1])); l.setAttribute('x2', String(b[0])); l.setAttribute('y2', String(b[1]));
    c0.setAttribute('cx', String(a[0])); c0.setAttribute('cy', String(a[1])); c1.setAttribute('cx', String(b[0])); c1.setAttribute('cy', String(b[1]));
  }

  /** honest fallback: a labelled picture, with everything that needs the simulation switched off */
  still(src: string, why: string) {
    this.root.querySelectorAll('button,input').forEach((b) => ((b as HTMLButtonElement).disabled = true));
    this.openPop(null); this.closeMenu();
    this.$('count').textContent = '';
    const f = document.createElement('figure');
    f.className = 'still';
    f.innerHTML = `<img alt="Still image of the jelly pear slice"><figcaption><b>Still preview.</b> <span></span></figcaption>`;
    f.querySelector('img')!.src = src;
    f.querySelector('span')!.textContent = why;
    this.root.prepend(f);
  }
}
