// The picture a page, a group or a note shows in place of its emoji (types/agents.ts, Picture), as an op or a record
// from another page says it: a picture's hash and type, or none. Pure, for both sides.

import type { Picture } from "./types.ts";

const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export function pictureField(v: unknown): Picture | null {
  const p = v as Picture | null;
  return p && typeof p === "object" && typeof p.image === "string" && /^[0-9a-f]{20}$/.test(p.image) && TYPES.includes(p.type) ? { image: p.image, type: p.type } : null;
}
