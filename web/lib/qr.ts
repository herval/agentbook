// A QR code (ISO/IEC 18004) of a text, as its squares: for a phone to scan off the page (a pairing link). Bytes, at
// error correction M, as large as the text needs (up to version 25: 997 bytes). No dependency: it's a page of code, and the
// page loads nothing from elsewhere.

// Error correction M, by version: codewords of it per block, and how many blocks.
const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21];

// How many squares hold data in a version: all of them less the patterns a reader finds its way by.
function rawModules(v: number): number {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const k = Math.floor(v / 7) + 2;
    n -= (25 * k - 10) * k - 55;
    if (v >= 7) n -= 36;
  }
  return n;
}
const dataCodewords = (v: number) => Math.floor(rawModules(v) / 8) - ECC[v] * BLOCKS[v];

// Reed-Solomon over GF(2^8), 0x11d.
function mul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}
function divisor(degree: number): number[] {
  const out = Array<number>(degree - 1).fill(0).concat(1);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      out[j] = mul(out[j], root);
      if (j + 1 < degree) out[j] ^= out[j + 1];
    }
    root = mul(root, 2);
  }
  return out;
}
function remainder(data: number[], div: number[]): number[] {
  const out = Array<number>(div.length).fill(0);
  for (const b of data) {
    const f = b ^ out.shift();
    out.push(0);
    div.forEach((d, i) => (out[i] ^= mul(d, f)));
  }
  return out;
}

export function qrCode(text: string): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)];
  let v = 1;
  const lengthBits = () => (v < 10 ? 8 : 16);
  while (v < ECC.length && 4 + lengthBits() + bytes.length * 8 > dataCodewords(v) * 8) v++;
  if (v >= ECC.length) throw new Error("Too long for a QR code");

  // The data: the mode (bytes), how many, the bytes, and padding.
  const bits: number[] = [];
  const put = (value: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(4, 4);
  put(bytes.length, lengthBits());
  for (const b of bytes) put(b, 8);
  const room = dataCodewords(v) * 8;
  put(0, Math.min(4, room - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < room; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

  // In blocks, each with its error correction, then interleaved.
  const raw = Math.floor(rawModules(v) / 8);
  const short = BLOCKS[v] - (raw % BLOCKS[v]);
  const shortLen = Math.floor(raw / BLOCKS[v]);
  const div = divisor(ECC[v]);
  const blocks: number[][] = [];
  for (let i = 0, k = 0; i < BLOCKS[v]; i++) {
    const dat = data.slice(k, k + shortLen - ECC[v] + (i < short ? 0 : 1));
    k += dat.length;
    const ecc = remainder(dat, div);
    if (i < short) dat.push(-1); // no codeword here: skipped below
    blocks.push(dat.concat(ecc));
  }
  const words: number[] = [];
  for (let i = 0; i < blocks[0].length; i++) for (const b of blocks) if (b[i] !== -1) words.push(b[i]);

  // The squares: the patterns first, then the data in the rest.
  const size = v * 4 + 17;
  const on = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const fixed = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => {
    on[y][x] = dark;
    fixed[y][x] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        if (cx + dx >= 0 && cx + dx < size && cy + dy >= 0 && cy + dy < size) set(cx + dx, cy + dy, d !== 2 && d !== 4);
      }
  const at = alignment(v, size);
  at.forEach((x, i) =>
    at.forEach((y, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === at.length - 1) || (i === at.length - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );
  const format = (mask: number) => {
    const d = mask; // M is 0 in the two bits before the mask
    let rem = d;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const b = ((d << 10) | rem) ^ 0x5412;
    const bit = (i: number) => ((b >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0);
  if (v >= 7) {
    let rem = v;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const b = (v << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((b >>> i) & 1) === 1;
      set(size - 11 + (i % 3), Math.floor(i / 3), dark);
      set(Math.floor(i / 3), size - 11 + (i % 3), dark);
    }
  }
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++)
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!fixed[y][x] && i < words.length * 8) {
          on[y][x] = ((words[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
          i++;
        }
      }
  }

  // The mask that's easiest to read.
  const MASKS = [
    (x: number, y: number) => (x + y) % 2 === 0,
    (_: number, y: number) => y % 2 === 0,
    (x: number) => x % 3 === 0,
    (x: number, y: number) => (x + y) % 3 === 0,
    (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  const apply = (m: number) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[m](x, y)) on[y][x] = !on[y][x];
  };
  let best = 0;
  let least = Infinity;
  for (let m = 0; m < 8; m++) {
    apply(m);
    format(m);
    const p = penalty(on);
    if (p < least) [best, least] = [m, p];
    apply(m); // off again
  }
  apply(best);
  format(best);
  return on;
}
function alignment(v: number, size: number): number[] {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2;
  const step = Math.floor((v * 8 + n * 3 + 5) / (n * 4 - 4)) * 2;
  const out = [6];
  for (let pos = size - 7; out.length < n; pos -= step) out.splice(1, 0, pos);
  return out;
}
// How hard a code is to read: runs of one color, blocks of it, what looks like a corner's pattern, and how far it is
// from half dark.
function penalty(on: boolean[][]): number {
  const size = on.length;
  let p = 0;
  for (const line of [...on, ...on.map((_, x) => on.map((row) => row[x]))]) {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) p += run - 2;
        run = 1;
      }
    }
    const s = line.map((d) => (d ? "1" : "0")).join("");
    for (const look of ["10111010000", "00001011101"]) for (let i = s.indexOf(look); i >= 0; i = s.indexOf(look, i + 1)) p += 40;
  }
  for (let y = 1; y < size; y++) for (let x = 1; x < size; x++) if (on[y][x] === on[y - 1][x] && on[y][x] === on[y][x - 1] && on[y][x] === on[y - 1][x - 1]) p += 3;
  const dark = on.flat().filter(Boolean).length;
  return p + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
}
// Its squares as an SVG path, one unit each, with the empty border a reader needs (4 squares).
export function qrPath(on: boolean[][]): { path: string; size: number } {
  const path = on.flatMap((row, y) => row.flatMap((d, x) => (d ? [`M${x + 4},${y + 4}h1v1h-1z`] : []))).join("");
  return { path, size: on.length + 8 };
}
