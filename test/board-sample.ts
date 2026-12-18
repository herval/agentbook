// A whiteboard for the tests: how a kayak shop's order goes, with one of everything a board draws, a picture whose file
// isn't there, and a second page.

import zlib from "node:zlib";
import { inBase64 } from "./sheet-sample.ts";

export { inBase64 };
type Data = Record<string, unknown>;
export const boardRows = (): Record<string, Data> => ({
  "board/pages": { v: 1, pages: { p1: { name: "Order", at: 0 }, p2: { name: "Returns", at: 1 } } },
  "elements/e1": { type: "container", x: 0, y: 100, w: 700, h: 260, text: "Shop", color: "blue" },
  "elements/e2": { type: "text", x: 0, y: 0, text: "How an order goes", size: "title" },
  "elements/e3": { type: "shape", kind: "rounded", x: 24, y: 140, w: 180, h: 100, color: "yellow", text: "**Cart**\nUp to 9 kayaks" },
  "elements/e4": { type: "shape", kind: "diamond", x: 280, y: 130, w: 160, h: 120, color: "pink", text: "In stock?" },
  "elements/e5": { type: "shape", kind: "database", x: 520, y: 140, w: 150, h: 100, color: "green", text: "Orders" },
  "elements/e6": { type: "arrow", from: "e3", to: "e4" },
  "elements/e7": { type: "arrow", from: "e4", to: "e5", label: "yes", color: "green" },
  "elements/e8": { type: "note", x: 800, y: 100, w: 180, h: 180, color: "yellow", text: "Ask Bea about **shipping**", author: "Oscar", tilt: 1 },
  "elements/e9": { type: "table", x: 0, y: 440, cols: { c1: { at: 1, w: 160 }, c2: { at: 2, w: 120 } }, rows: { r1: { at: 1, c1: "Kayak", c2: "Price" }, r2: { at: 2, c1: "Blue", c2: "$1,240" }, r3: { at: 3, c1: "Red", c2: "$990" } } },
  "elements/e10": { type: "image", x: 400, y: 440, w: 200, h: 140, src: "/_blob/abc", alt: "The shop" },
  "elements/e11": { type: "arrow", from: "e5", to: "e9", dash: true },
  "elements/e12": { type: "text", x: 700, y: 440, wrap: 280, text: "- Paid by card\n- Sent in 2 days, see [the list](https://example.com/list)" },
  "elements/e13": { type: "shape", kind: "pill", x: 0, y: 0, w: 200, h: 60, color: "purple", text: "Back in a box", page: "p2" },
});
// A picture of one color.
export function png(w: number, h: number, [r, g, b]: [number, number, number]): Buffer {
  const part = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2], 8);
  const line = Buffer.from([0, ...Array.from({ length: w }, () => [r, g, b]).flat()]);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), part("IHDR", head), part("IDAT", zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => line)))), part("IEND", Buffer.alloc(0))]);
}
export const ORDER = ["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8", "e9", "e10", "e11", "e12", "e13"];
export const boardFiles = (asIs = true): Record<string, string> => ({
  "board.json": JSON.stringify({ v: 1, title: "Kayak orders", order: ORDER, ...(asIs ? { asIs: true } : {}) }),
  "rows.json": JSON.stringify(boardRows()),
});
