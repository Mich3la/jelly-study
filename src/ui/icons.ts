import type { Kind } from '../geometry/shapes';
const s = (d: string) => `<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const icons = {
  hand: s('<path d="M7 10V4.6a1.2 1.2 0 0 1 2.4 0V9m0-5.6a1.2 1.2 0 0 1 2.4 0V9m0-4.2a1.2 1.2 0 0 1 2.4 0v6.4c0 3.4-1.9 5.6-5 5.6-2.300 0-3.500-1-4.500-2.800L3.300 11.300c-.7-1.300 1-2.300 1.900-1.200L7 12"/>'),
  split: s('<path d="M3.500 16.500 16.500 3.500" stroke-dasharray="2.200 2.400"/><path d="M4 9.500A6.500 6.500 0 0 1 9.500 4M10.500 16A6.500 6.500 0 0 0 16 10.500"/>'),
  stack: s('<path d="M2 17 18 3"/><ellipse cx="6.700" cy="12.900" rx="2" ry="4" transform="rotate(-41 6.700 12.900)" fill="var(--paper)"/><ellipse cx="11.800" cy="8.400" rx="2" ry="4" transform="rotate(-41 11.800 8.400)" fill="var(--paper)"/>'),
  shake: s('<rect x="7" y="5" width="6" height="10" rx="3"/><path d="M4 7.500v5M1.800 8.800v2.400M16 7.500v5M18.200 8.800v2.400"/>'),
  feel: s('<path d="M3 6.500h6m4 0h4M3 13.500h2m4 0h8"/><circle cx="11" cy="6.500" r="2"/><circle cx="7" cy="13.500" r="2"/>'),
  view: s('<path d="m10 2.800 6.300 3.600v7.200L10 17.200l-6.300-3.600V6.400L10 2.800Z"/><path d="M3.700 6.400 10 10l6.300-3.600M10 10v7.200"/>'),
  reset: s('<path d="M4 10a6 6 0 1 0 1.900-4.400L4 7.400M4 3.700v3.700h3.700"/>'),
  copy: s('<rect x="7" y="7" width="9.500" height="9.500" rx="2"/><path d="M13 4.500A1.500 1.500 0 0 0 11.500 3.500h-6a2 2 0 0 0-2 2v6A1.500 1.500 0 0 0 4.500 13"/>'),
  bin: s('<path d="M3.500 5.500h13M8 5.300V3.500h4v1.800M5.300 5.500l.7 11h8l.7-11"/>'),
  pause: s('<path d="M7.200 4.500v11M12.800 4.500v11"/>'),
  play: s('<path d="M6.500 4.200v11.600L15.500 10 6.500 4.200Z"/>'),
};
const f = (d: string) => `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">${d}</svg>`;
export const fruit: Record<Kind, string> = {
  bear: f('<g fill="#d63f3c"><circle cx="4.700" cy="3.500" r="1.800"/><circle cx="11.300" cy="3.500" r="1.800"/><circle cx="8" cy="5.500" r="3.500"/><ellipse cx="8" cy="11.300" rx="4" ry="4"/></g>'),
  pear: f('<path d="M8 2.500c1.500 0 2.200 1.200 2.500 3 .3 1.700 2.500 2.600 2.500 5.200A4.600 4.600 0 0 1 8 15a4.600 4.600 0 0 1-5-4.300c0-2.600 2.200-3.500 2.500-5.200.3-1.800 1-3 2.500-3Z" fill="#f3eec0" stroke="#84a93a" stroke-width="1.300"/><path d="M8 2.500 8.600.8" stroke="#6b5230" stroke-width="1.200" stroke-linecap="round"/><circle cx="7" cy="10.600" r=".8" fill="#5b3517"/><circle cx="9" cy="10.600" r=".8" fill="#5b3517"/>'),
  cucumber: f('<circle cx="8" cy="8" r="5.800" fill="#dcebb0" stroke="#3f7030" stroke-width="1.300"/><g fill="#8fae5a"><circle cx="8" cy="5.500" r=".8"/><circle cx="10.200" cy="9.200" r=".8"/><circle cx="5.800" cy="9.200" r=".8"/></g>'),
  melon: f('<path d="M8 2 14 12.500Q8 15.500 2 12.500Z" fill="#ec5150"/><path d="M2 12.500Q8 15.500 14 12.500" fill="none" stroke="#417a35" stroke-width="1.600"/><g fill="#33190f"><circle cx="8" cy="7" r=".7"/><circle cx="6.300" cy="10.300" r=".7"/><circle cx="9.700" cy="10.300" r=".7"/></g>'),
  orange: f('<circle cx="8" cy="8" r="6" fill="#ffd489" stroke="#ef8a14" stroke-width="1.300"/><path d="M8 3.500v9M4.100 5.700l7.800 4.600M11.900 5.700l-7.800 4.600" stroke="#ef9a2c" stroke-width="1"/>'),
};
