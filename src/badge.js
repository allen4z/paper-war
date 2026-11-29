// 军衔徽章：士兵 / 军士 = V 形臂章，尉官 = 横杠，校官 / 将官 = 星。界面各页共用。
import { rankInsignia } from './config.js';

function starPoints(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + Math.PI * i / 5, rr = i % 2 ? r * 0.45 : r;
    pts.push(`${(cx + Math.cos(a) * rr).toFixed(1)},${(cy + Math.sin(a) * rr).toFixed(1)}`);
  }
  return pts.join(' ');
}

export function insigniaSVG(tier, size = 30) {
  const r = rankInsignia(tier);
  const shapes = [];
  if (r.kind === 'chevron') {
    for (let i = 0; i < r.n; i++) shapes.push(`<path d="M7 ${25 - i * 6.5} l10 -7 l10 7" fill="none"/>`);
    if (r.rocker) shapes.push('<path d="M7 31 q10 7 20 0" fill="none"/>');
  } else if (r.kind === 'bar') {
    for (let i = 0; i < r.n; i++) shapes.push(`<rect x="${7.5 + i * 8}" y="10" width="4.5" height="20" rx="1.5"/>`);
  } else {
    for (let i = 0; i < r.n; i++) shapes.push(`<polygon points="${starPoints(17 + (i - (r.n - 1) / 2) * (r.big ? 13 : 11), 20, r.big ? 7 : 5.5)}"/>`);
  }
  const fill = r.kind === 'chevron' ? 'none' : r.kind === 'bar' ? '#ffe08a' : '#f6c445';
  return `<svg viewBox="0 0 34 40" width="${size}" height="${Math.round(size * 40 / 34)}" aria-hidden="true"><g fill="${fill}" stroke="#2b2521" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round">${shapes.join('')}</g></svg>`;
}
