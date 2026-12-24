// Chrome's PNGs as the Chrome Web Store takes them: 24-bit RGB, without an alpha channel.

import zlib from "node:zlib";

// CRC32 lookup table for writing strict 24-bit RGB (colorType = 2) and 32-bit RGBA (colorType = 6) PNGs.
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crc]);
}
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

// Converts a standard 8-bit RGBA (colorType 6) or RGB (colorType 2) PNG from Chrome into strict 24-bit RGB (colorType 2).
export function pngToRgb24(png: Buffer): Buffer {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const bitDepth = png[24];
  const colorType = png[25];
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unexpected PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }
  if (colorType === 2) return png;
  const idatParts: Buffer[] = [];
  let pos = 8;
  while (pos < png.length) {
    const len = png.readUInt32BE(pos);
    const type = png.subarray(pos + 4, pos + 8).toString("ascii");
    if (type === "IDAT") idatParts.push(png.subarray(pos + 8, pos + 8 + len));
    if (type === "IEND") break;
    pos += 12 + len;
  }
  const bpp = 4;
  const rowBytes = width * bpp;
  const inflated = zlib.inflateSync(Buffer.concat(idatParts));
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (rowBytes + 1)];
    const srcOff = y * (rowBytes + 1) + 1;
    const dstOff = y * rowBytes;
    const prevOff = (y - 1) * rowBytes;
    for (let i = 0; i < rowBytes; i++) {
      const x = inflated[srcOff + i];
      const a = i >= bpp ? rgba[dstOff + i - bpp] : 0;
      const b = y > 0 ? rgba[prevOff + i] : 0;
      const c = y > 0 && i >= bpp ? rgba[prevOff + i - bpp] : 0;
      const recon =
        filter === 0 ? x :
        filter === 1 ? (x + a) & 0xff :
        filter === 2 ? (x + b) & 0xff :
        filter === 3 ? (x + ((a + b) >> 1)) & 0xff :
        (x + paeth(a, b, c)) & 0xff;
      rgba[dstOff + i] = recon;
    }
  }
  return encodeRgbPng(width, height, rgba);
}

function encodeRgbPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type 0 (None)
    for (let x = 0; x < width; x++) {
      const si = (y * width + x) * 4;
      const di = rowStart + 1 + x * 3;
      const a = rgba[si + 3] / 255;
      raw[di] = Math.round(rgba[si] * a + 255 * (1 - a));
      raw[di + 1] = Math.round(rgba[si + 1] * a + 255 * (1 - a));
      raw[di + 2] = Math.round(rgba[si + 2] * a + 255 * (1 - a));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8 bits per channel
  ihdr[9] = 2; // colorType 2 = truecolor RGB (no alpha)
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}
