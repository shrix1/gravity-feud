/**
 * Pictures in two parts. A KTX2 file holds the same picture in many sizes, and the largest of them is three quarters of the bytes. The
 * title needs only the others: vite.config.ts cuts the big files with this, the game puts them together again (src/render/loaders.ts).
 * Nothing is lost and nothing is sent twice. The files in public/ stay whole.
 */
import { closeSync, openSync, readdirSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** a largest size below this many bytes is not worth a request of its own */
export const WORTH = 300_000;
/** the header of a KTX2 file; behind it 24 bytes for every size: where it is, how long it is, how long it is unpacked */
const HEAD = 80;
const ETC1S = 1;

/** the big pictures below a folder, as paths from there */
export function big(root) {
  const list = [];
  const walk = (dir) => {
    for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const f = path.posix.join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else if (f.endsWith('.ktx2')) {
        const b = Buffer.alloc(HEAD + 16);
        const fd = openSync(path.join(root, f), 'r');
        readSync(fd, b, 0, b.length, 0);
        closeSync(fd);
        // more than one size, and how long the largest is
        if (b.readUInt32LE(40) > 1 && b.readBigUInt64LE(HEAD + 8) >= WORTH) list.push(f);
      }
    }
  };
  walk('.');
  return list.sort();
}

/** @param {Buffer} file @returns {{ rest: Buffer, top: Buffer }} two KTX2 files: all sizes but the largest, and the largest alone */
export function split(file) {
  const u64 = (at) => Number(file.readBigUInt64LE(at));
  const cut = (at, size) => file.subarray(at, at + size);
  const count = file.readUInt32LE(40);
  const sizes = Array.from({ length: count }, (_, i) => ({ data: cut(u64(HEAD + i * 24), u64(HEAD + i * 24 + 8)), raw: file.readBigUInt64LE(HEAD + i * 24 + 16) }));
  const dfd = cut(file.readUInt32LE(48), file.readUInt32LE(52));
  const kvd = cut(file.readUInt32LE(56), file.readUInt32LE(60));
  const sgd = cut(u64(64), u64(72));
  const part = (from, to) => {
    const keep = sizes.slice(from, to);
    let words = sgd;
    if (sgd.length && file.readUInt32LE(44) === ETC1S) {
      // 20 bytes, then 20 for every single picture, largest size first, then the dictionary they all share
      const each = Math.max(1, file.readUInt32LE(32)) * file.readUInt32LE(36) * 20;
      words = Buffer.concat([sgd.subarray(0, 20), sgd.subarray(20 + from * each, 20 + to * each), sgd.subarray(20 + count * each)]);
    }
    const front = Buffer.alloc(HEAD + keep.length * 24);
    file.copy(front, 0, 0, HEAD);
    front.writeUInt32LE(Math.max(1, file.readUInt32LE(20) >> from), 20);
    front.writeUInt32LE(Math.max(1, file.readUInt32LE(24) >> from), 24);
    front.writeUInt32LE(keep.length, 40);
    let at = front.length;
    front.writeUInt32LE(at, 48);
    front.writeUInt32LE(kvd.length ? (at += dfd.length) : 0, 56);
    at = front.length + dfd.length + kvd.length;
    const gap = Buffer.alloc(words.length ? (8 - (at % 8)) % 8 : 0);
    at += gap.length;
    front.writeBigUInt64LE(BigInt(words.length ? at : 0), 64);
    front.writeBigUInt64LE(BigInt(words.length), 72);
    at += words.length;
    // the smallest comes first in the file and last in the list
    for (let i = keep.length - 1; i >= 0; i--) {
      front.writeBigUInt64LE(BigInt(at), HEAD + i * 24);
      front.writeBigUInt64LE(BigInt(keep[i].data.length), HEAD + i * 24 + 8);
      front.writeBigUInt64LE(keep[i].raw, HEAD + i * 24 + 16);
      at += keep[i].data.length;
    }
    return Buffer.concat([front, dfd, kvd, gap, words, ...keep.map((k) => k.data).reverse()]);
  };
  return { rest: part(1, count), top: part(0, 1) };
}

/** the name of the second part */
export const topOf = (f) => f.replace(/\.ktx2$/, '.top.ktx2');
export function splitAll(root, list) {
  for (const f of list) {
    const { rest, top } = split(readFileSync(path.join(root, f)));
    writeFileSync(path.join(root, f), rest);
    writeFileSync(path.join(root, topOf(f)), top);
  }
}
