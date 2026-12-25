import { readFileSync, writeFileSync } from 'node:fs';

/** 32-bit float WAV */
export function writeWav(path: string, ch: Float32Array[], rate: number) {
  const n = ch[0].length, c = ch.length;
  const b = Buffer.alloc(44 + n * c * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * c * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(3, 20); b.writeUInt16LE(c, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * c * 4, 28);
  b.writeUInt16LE(c * 4, 32); b.writeUInt16LE(32, 34); b.write('data', 36); b.writeUInt32LE(n * c * 4, 40);
  const f = new Float32Array(b.buffer, b.byteOffset + 44, n * c);
  for (let k = 0; k < c; k++) for (let i = 0; i < n; i++) f[i * c + k] = ch[k][i];
  writeFileSync(path, b);
}

/** first channel of a 32-bit float WAV */
export function readWav(path: string): Float32Array {
  const b = readFileSync(path);
  let o = 12, c = 1;
  while (o < b.length) {
    const id = b.toString('latin1', o, o + 4), n = b.readUInt32LE(o + 4);
    if (id === 'fmt ') c = b.readUInt16LE(o + 10);
    if (id === 'data') {
      const x = new Float32Array(Math.floor(n / 4 / c));
      for (let i = 0; i < x.length; i++) x[i] = b.readFloatLE(o + 8 + i * c * 4);
      return x;
    }
    o += 8 + n + (n & 1);
  }
  throw new Error('no data');
}
