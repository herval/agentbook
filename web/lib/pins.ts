// What a post's pin shows of it in Pictures (views/feed/Wall.tsx): one cover, never all its pictures, and which column
// each pin goes in. Pure, for the page and its tests (test/pins.ts).
import type { Compare } from "../../plugin/shared/types.ts";
import type { Thread } from "./types.ts";

// A picture as a pin's cover: one of a thread's files (`id`), or one its reply's shape names (`named`: a path on its
// agent's machine, or an address on the web, which its thread serves either way).
export interface CoverPic {
  id?: string;
  named?: string;
  alt: string;
  at: string;
}

// The one picture that says what a compare came to: what it looks like now, the option its agent picked, the desktop.
function comparePic(c: Compare | null | undefined): { picture: string; label?: string } | null {
  const pics = (c?.pictures || []).filter((p) => p?.picture);
  if (!pics.length) return null;
  if (c.kind === "before_after") return pics.at(-1);
  if (c.kind === "options") return pics.find((p) => p.pick) || pics[0];
  return pics.find((p) => p.frame !== "phone") || pics[0];
}

type PicIn = { id: string; name: string; title?: string; from?: string; at?: string };
// A thread's cover: the latest picture its agent showed, in a reply or as a file; else the latest you sent. `pics`: its
// latest pictures, newest first (a feed record's last_pictures). Null: it has none.
export function coverPic(t: Pick<Thread, "last_messages" | "updated" | "title">, pics: PicIn[]): CoverPic | null {
  const found: CoverPic[] = [];
  for (const m of t.last_messages || []) {
    const c = comparePic(m.shape?.compare);
    if (c) found.push({ named: c.picture, alt: m.shape.compare.title || c.label || "", at: m.at || "" });
    const card = (m.shape?.cards || []).find((x) => x.image);
    if (card) found.push({ named: card.image, alt: card.title || "", at: m.at || "" });
  }
  const file = pics.find((f) => f.from !== "human");
  if (file) found.push({ id: file.id, alt: file.title || file.name, at: file.at || t.updated || "" });
  // (A reply's own comes after the files sent in its turn, and stands for them.)
  const latest = found.reduce<CoverPic | null>((a, b) => (!a || b.at > a.at ? b : a), null);
  if (latest) return latest;
  const yours = pics[0];
  return yours ? { id: yours.id, alt: yours.title || yours.name, at: yours.at || t.updated || "" } : null;
}

// How tall a picture shows for its width: as it is, but for a strip or a whole page's scroll, which show their top.
export const PIC_MIN = 0.3;
export const PIC_MAX = 1.5;
// Until it has loaded, a screenshot's.
export const PIC_GUESS = 0.65;
export const shownRatio = (r: number | null | undefined): number => (r && Number.isFinite(r) ? Math.min(PIC_MAX, Math.max(PIC_MIN, r)) : PIC_GUESS);

// How many columns fit `width`: at least two, a phone's.
export const columnsFor = (width: number, min = 224, gap = 16): number => Math.max(2, Math.floor((width + gap) / (min + gap)));

// Which column each pin is in: in the list's order, each in the shortest so far, so the newest go across the top.
// `placed` keeps where each one went: more coming in, or a picture turning out taller, moves none of them.
export function placePins(pins: { key: string; tall: number }[], columns: number, placed: Map<string, number>): number[][] {
  const out: number[][] = Array.from({ length: columns }, () => []);
  const heights: number[] = Array(columns).fill(0);
  pins.forEach((p, i) => {
    const had = placed.get(p.key);
    const c = had != null && had < columns ? had : heights.indexOf(Math.min(...heights));
    placed.set(p.key, c);
    out[c].push(i);
    heights[c] += p.tall;
  });
  return out;
}
