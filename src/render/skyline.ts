/**
 * One skyline all the way round, out of two photographs. Each is cut in two at a saddle, where its ridge is lowest, and at both ends;
 * the pieces follow each other, some mirrored, stretched a little so that ridge meets ridge at every joint.
 */
import * as THREE from 'three/webgpu';

/** which photograph, where it is cut (0 … 1), and mirrored or not */
export type Piece = { pic: number; from: number; to: number; flip: boolean };
/** height of the ridge in every column, as a share of the picture's height */
export type Ridge = Float32Array;

/** the lowest point of the ridge between two places */
export function saddle(r: Ridge, a: number, b: number): number {
  let best = 9;
  let at = a;
  const n = r.length;
  for (let i = Math.max(1, Math.floor(a * n)); i <= Math.min(n - 2, Math.ceil(b * n)); i++) {
    const h = (r[i - 1] + r[i] + r[i + 1]) / 3;
    if (h < best) {
      best = h;
      at = (i + 0.5) / n;
    }
  }
  return at;
}

/**
 * The order of the pieces. From the middle of the course (straight ahead is 0) no mountain is seen twice: between a piece and its
 * repetition there is at least a third of the circle, or it stands mirrored on the other side.
 */
export function around(ridges: Ridge[], first: number): Piece[] {
  const [L1, R1, L2, R2] = ridges.flatMap((r, pic) => {
    const a = saddle(r, 0.005, 0.07);
    const b = saddle(r, 0.3, 0.7);
    const c = saddle(r, 0.93, 0.995);
    return [{ pic, from: a, to: b }, { pic, from: b, to: c }];
  });
  const ring: [typeof L1, boolean][] = [[R1, false], [L2, false], [R2, false], [L1, true], [R1, true], [L2, true], [L1, false], [R1, true], [R2, true], [L2, true], [L1, false]];
  return ring.map((_, i) => {
    const [p, flip] = ring[(i + first) % ring.length];
    return { ...p, flip };
  });
}

/** Paint the panorama. Its left edge is the middle of the first piece, so that this one stands in the middle of the view. */
export function panorama(tex: THREE.Texture[], first: number, width = 7680, height = 560): THREE.Texture {
  const imgs = tex.map((t) => t.image as CanvasImageSource & { width: number; height: number });
  const N = 512;
  const ridges = imgs.map((img) => {
    const c = new OffscreenCanvas(N, 200);
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0, N, 200);
    const px = g.getImageData(0, 0, N, 200).data;
    const r = new Float32Array(N);
    for (let x = 0; x < N; x++) {
      let y = 0;
      while (y < 199 && px[(y * N + x) * 4 + 3] < 128) y++;
      r[x] = 1 - y / 200;
    }
    return r;
  });
  const pieces = around(ridges, first);
  const total = pieces.reduce((a, p) => a + p.to - p.from, 0);
  const at = (p: Piece, u: number) => (p.flip ? p.to - u * (p.to - p.from) : p.from + u * (p.to - p.from));
  const tall = (p: Piece, u: number) => ridges[p.pic][Math.min(N - 1, Math.floor(at(p, u) * N))];
  // where two pieces meet, both ridges are brought to the same height
  const joint = pieces.map((p, i) => (tall(p, 0) + tall(pieces[(i + pieces.length - 1) % pieces.length], 1)) / 2);
  const c = new OffscreenCanvas(width, height);
  const g = c.getContext('2d')!;
  let x0 = -((pieces[0].to - pieces[0].from) / total / 2) * width;
  /** how far a piece carries on beyond its end, fading, under the next one */
  const over = width * 0.007;
  pieces.forEach((p, i) => {
    const w = ((p.to - p.from) / total) * width;
    const img = imgs[p.pic];
    const s0 = joint[i] / Math.max(0.1, tall(p, 0));
    const s1 = joint[(i + 1) % pieces.length] / Math.max(0.1, tall(p, 1));
    for (let x = Math.floor(-over); x < w; x++) {
      const u = Math.max(-0.02, x / w);
      const k = Math.min(1, Math.max(0, u));
      const k2 = k * k * (3 - 2 * k);
      // only near its ends a piece is stretched; its summit keeps its shape
      const s = 1 + (s0 - 1) * Math.max(0, 1 - k2 * 2.2) + (s1 - 1) * Math.max(0, k2 * 2.2 - 1.2);
      const sx = Math.min(img.width - 1, Math.max(0, at(p, u) * img.width));
      const h = height * s;
      const X = (((Math.floor(x0 + x) % width) + width) % width);
      g.globalAlpha = x < 0 ? 1 + x / over : 1;
      if (x >= 0) g.clearRect(X, 0, 1, height);
      g.drawImage(img, sx, 0, Math.min(1, img.width - sx), img.height, X, height - h, 1, h);
    }
    x0 += w;
  });
  const t = new THREE.CanvasTexture(c as unknown as HTMLCanvasElement);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.flipY = false;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
