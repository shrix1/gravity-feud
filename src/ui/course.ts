/** Course map and height profile, drawn like the sheet pinned up at the start hut. */
import type { TrackInfo } from './api.ts';

const f = (v: number) => v.toFixed(1);

/** Smooth line through the points. */
function smooth(p: [number, number][]): string {
  if (!p.length) return '';
  let d = `M${f(p[0][0])} ${f(p[0][1])}`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], e = p[Math.min(p.length - 1, i + 2)];
    d += `C${f(b[0] + (c[0] - a[0]) / 6)} ${f(b[1] + (c[1] - a[1]) / 6)} ${f(c[0] - (e[0] - b[0]) / 6)} ${f(c[1] - (e[1] - b[1]) / 6)} ${f(c[0])} ${f(c[1])}`;
  }
  return d;
}

/** Long tracks have hundreds of points; eighty are plenty at this size. */
function thin<T>(a: T[], n: number): T[] {
  if (a.length <= n) return a;
  return Array.from({ length: n }, (_, i) => a[Math.round((i * (a.length - 1)) / (n - 1))]);
}

/** `progress` 0..1 draws only that much of the route (loading screen); omit it for the whole route. */
export function courseMap(t: TrackInfo, w: number, h: number, progress?: number): string {
  const px = w * 0.12, py = h * 0.08;
  // both directions share one scale, so the bends keep their shape; the route sits in the middle of the sheet
  const p = thin(t.path, 80);
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), bw = Math.max(...xs) - x0, bh = Math.max(...ys) - y0;
  const k = Math.min((w - 2 * px) / Math.max(bw, 1e-3), (h - 2 * py) / Math.max(bh, 1e-3));
  const pts = p.map(([x, y]): [number, number] => [w / 2 + (x - x0 - bw / 2) * k, h / 2 + (y - y0 - bh / 2) * k]);
  const d = smooth(pts);
  // height lines: bands across the slope that bulge where the route bends
  let lines = '';
  const n = 15;
  for (let i = 0; i < n; i++) {
    const y = ((i + 0.5) / n) * h;
    const row: [number, number][] = [];
    for (let k = 0; k <= 8; k++) {
      const x = (k / 8) * (w + 40) - 20;
      row.push([x, y + Math.sin(x * 0.021 + i * 0.9) * h * 0.03 + Math.sin(x * 0.009 - i * 0.55 + t.id.length) * h * 0.045]);
    }
    lines += `<path class="${i % 5 === 2 ? 'cl major' : 'cl'}" d="${smooth(row)}"/>`;
  }
  const a = pts[0] ?? [w / 2, 0], z = pts.at(-1) ?? [w / 2, h];
  const dash = progress === undefined ? '' : ` style="stroke-dashoffset:${1 - progress}"`;
  return (
    `<svg class="cmap" viewBox="0 0 ${w} ${h}" aria-hidden="true">${lines}<path class="rt-b" d="${d}"/><path class="rt" pathLength="1" d="${d}"${dash}/>` +
    `<g transform="translate(${f(a[0])} ${f(a[1])})"><circle r="9" class="st"/></g>` +
    `<g transform="translate(${f(z[0])} ${f(z[1])})"><path class="fi" d="M-9-9h18v18H-9z"/><path class="fi2" d="M-9-9h9v9h9v9H0V0h-9z"/></g></svg>`
  );
}

export function courseProfile(t: TrackInfo, w: number, h: number): string {
  const v = thin(t.profile, 90);
  const pts = v.map((y, i): [number, number] => [(i / (v.length - 1)) * w, 4 + (1 - y) * (h - 8)]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${f(p[0])} ${f(p[1])}`).join('');
  return `<svg class="cprof" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path class="fill" d="${d}L${w} ${h}L0 ${h}Z"/><path class="top" d="${d}"/></svg>`;
}

/** The picture of a course; it takes itself away when the file is missing. */
export function coursePicture(t: TrackInfo, gone: () => void): HTMLElement | null {
  if (!t.image || broken.has(t.image)) return null;
  const el = document.createElement('img');
  const src = t.image;
  el.className = 'photo';
  el.alt = '';
  el.draggable = false;
  el.addEventListener('error', () => {
    broken.add(src);
    gone();
  });
  el.src = src;
  return el;
}
const broken = new Set<string>();
