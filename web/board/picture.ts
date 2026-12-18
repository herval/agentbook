// A whiteboard's pictures in its frame: where each one's bytes are, how large it is of itself, and one a person gives the
// board, made small enough to keep.

import { PICTURE_BYTES, PICTURE_TYPES, pictureId } from "../../plugin/shared/board.ts";
import { call } from "../sheet/live.ts";

export interface Size {
  w: number;
  h: number;
}
// A file of the artifact's, beside its page, or the picture itself.
export const pictureUrl = (src: string): string => ((id) => (id ? `_blob/${id}` : src))(pictureId(src));

const sizes = new Map<string, Size | "lost" | Set<(src: string) => void>>(); // the last: those to tell once it's here
// How large it is, "lost" when it isn't there, or null until it's known: `then` hears of it.
export function pictureSize(src: string, then: (src: string) => void): Size | "lost" | null {
  const had = sizes.get(src);
  if (had instanceof Set) had.add(then);
  if (had) return had instanceof Set ? null : had;
  const tell = new Set([then]);
  sizes.set(src, tell);
  const img = new Image();
  const done = (is: Size | "lost") => {
    sizes.set(src, is);
    for (const f of tell) f(src);
  };
  img.onload = () => done({ w: img.naturalWidth || 300, h: img.naturalHeight || 200 });
  img.onerror = () => done("lost");
  img.src = pictureUrl(src);
  return null;
}
// Once every picture asked for is here or lost, or after a while.
export async function picturesIn(ms = 5000): Promise<void> {
  const end = performance.now() + ms;
  while ([...sizes.values()].some((x) => x instanceof Set) && performance.now() < end) await new Promise((r) => setTimeout(r, 40));
}

// A drawing's lines in the board's own ink, whichever theme it's in: an SVG that says currentColor, for light and for dark.
const drawn = new Map<string, [light: string, dark: string] | null>();
export function inInk(src: string): [light: string, dark: string] | null {
  if (!/^data:image\/svg\+xml/i.test(src)) return null;
  let both = drawn.get(src);
  if (both === undefined) {
    const at = src.indexOf(",");
    let svg = "";
    try {
      svg = /;base64$/i.test(src.slice(0, at)) ? new TextDecoder().decode(Uint8Array.from(atob(src.slice(at + 1)), (c) => c.charCodeAt(0))) : decodeURIComponent(src.slice(at + 1));
    } catch {}
    const as = (color: string) => `data:image/svg+xml,${encodeURIComponent(svg.replace(/currentColor/gi, color))}`;
    both = /currentColor/i.test(svg) ? [as("#16181d"), as("#e8eaee")] : null;
    if (drawn.size > 400) drawn.clear();
    drawn.set(src, both);
  }
  return both;
}

/* ---------- one a person gives it ---------- */

const SIDE = 2400; // px: the longest side one is kept at
const LIGHT = 1024 * 1024; // under this it's kept as it came
export class PictureError extends Error {}
export const isImage = (f: File): boolean => /^image\//.test(f.type) || /\.(png|jpe?g|gif|webp|svg|heic|avif)$/i.test(f.name);

// Put among the board's files, as it came or smaller. -> what an element names it by, and how large it is.
export async function taken(file: File): Promise<{ src: string } & Size> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new PictureError(`this browser can't open ${file.name || "the picture"}.`);
    });
    const size = { w: img.naturalWidth || 300, h: img.naturalHeight || 200 };
    const { src } = await call<{ src: string }>("assets.upload", await small(file, img, size), 120e3);
    return { src, ...size };
  } finally {
    URL.revokeObjectURL(url);
  }
}
async function small(file: File, img: HTMLImageElement, { w, h }: Size): Promise<{ blob: Blob; type: string }> {
  const kept = Object.values(PICTURE_TYPES).includes(file.type);
  // One that moves or is drawn in lines is only ever itself.
  const itself = file.type === "image/gif" || file.type === "image/svg+xml";
  if (itself && file.size > PICTURE_BYTES) throw new PictureError(`${file.name || "the picture"} is over ${PICTURE_BYTES / 1024 / 1024} MB.`);
  if (kept && (itself || (file.size <= LIGHT && Math.max(w, h) <= SIDE))) return { blob: file, type: file.type };
  const k = Math.min(1, SIDE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const as = (type: string) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.86));
  // A browser that doesn't write WebP gives a PNG, which is kept where it's small.
  const webp = await as("image/webp");
  const best = webp?.type === "image/webp" || (webp && webp.size <= LIGHT) ? webp : file.type === "image/png" ? webp : await as("image/jpeg");
  if (!best || best.size > PICTURE_BYTES) throw new PictureError(`${file.name || "the picture"} is over ${PICTURE_BYTES / 1024 / 1024} MB.`);
  return kept && k === 1 && file.size <= best.size ? { blob: file, type: file.type } : { blob: best, type: best.type };
}
