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
  const px = w * 0.16, py = h * 0.09;
  const pts = thin(t.path, 80).map(([x, y]): [number, number] => [px + x * (w - 2 * px), py + y * (h - 2 * py)]);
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
