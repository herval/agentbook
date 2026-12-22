// Artifacts: everything kept here that's made to be read, used or looked at, under one name with a type
// (design/unified-artifacts.md): a doc (a note), a dashboard (a widget grid or a custom layout), an app (HTML of its own), a canvas
// (an app laid out as screens), slides (a deck), a sheet (a workbook) or a whiteboard. What each type is called, its icon, and the rows Artifacts lists, from the notes and
// pages the chrome has. A note and a page are still two records, so a row says which (`rec`).
import { typeOfPage as recordType } from "../../plugin/shared/artifact-type.ts";
import type { PageType } from "../../plugin/shared/artifact-type.ts";
import { noteHref, pageHref, theirThingHref } from "./route.ts";
import type { IconName } from "../components/Icon.tsx";
import type { SharedRow } from "../../plugin/shared/api.ts";
import type { NoteRow, PageRow } from "./types.ts";

// The stored kind and the old list URLs stay valid. Both kinds of widget grid share a library type.
const displayType = <T extends string>(type: T) => type === "page" ? "dashboard" : type;
export const typeOfPage = (p: Parameters<typeof recordType>[0]): PageType => displayType(recordType(p));
export type ArtType = "doc" | PageType;
// Each type: its name, how several are called, and its icon.
export const ART_TYPES: { key: ArtType; one: string; many: string; ico: IconName }[] = [
  { key: "doc", one: "Doc", many: "Docs", ico: "note" },
  { key: "dashboard", one: "Dashboard", many: "Dashboards", ico: "gauge" },
  { key: "app", one: "App", many: "Apps", ico: "code" },
  { key: "canvas", one: "Canvas", many: "Canvases", ico: "board" },
  { key: "slides", one: "Slides", many: "Slides", ico: "slides" },
  { key: "sheet", one: "Sheet", many: "Sheets", ico: "sheet" },
  { key: "whiteboard", one: "Whiteboard", many: "Whiteboards", ico: "whiteboard" },
];
export const artType = (key: string | null | undefined) => ART_TYPES.find((t) => t.key === displayType(key)) || null;

// The address of the list, at a type and narrowed ("mine", "archived", …).
export const artifactsHref = (type: ArtType | "" = "", show = "") => {
  const q = new URLSearchParams();
  if (type) q.set("type", displayType(type));
  if (show && show !== "all") q.set("show", show);
  return `#/artifacts${q.size ? `?${q}` : ""}`;
};

export interface ArtRow {
  key: string;
  id: string;
  type: ArtType;
  title: string;
  href: string;
  updated: string;
  archived: boolean;
  mine: boolean;
  // An agent made it, for a note; a page says who keeps it, not who made it.
  byAgent: boolean;
  followed: boolean;
  comments: number;
  // Where it was copied from, when it was.
  came: "claude" | "chatgpt" | "";
  // What finds it: its title, what it's about, how it starts.
  words: string;
  note?: NoteRow;
  page?: PageRow;
  // Someone's on another agentbook, shared with you.
  shared?: SharedRow;
}
// Where a link something was copied from goes: claude.ai, or ChatGPT (a page of it, or a site made there).
export const cameFrom = (url: string | null | undefined): ArtRow["came"] => (/^https:\/\/claude\.ai\//.test(url || "") ? "claude" : /^https:\/\/(chatgpt\.com\/|[\w.-]+\.chatgpt\.site\b)/.test(url || "") ? "chatgpt" : "");
export const CAME_WORDS = { claude: "From claude.ai", chatgpt: "From ChatGPT" };
export const noteRowOf = (n: NoteRow): ArtRow => ({ key: `note:${n.id}`, id: n.id, type: "doc", title: n.title || "Untitled", href: noteHref(n.id), updated: String(n.updated || ""), archived: !!n.archived, mine: n.mine !== false, byAgent: !!n.made, followed: false, comments: n.comments || 0, came: cameFrom(n.from), words: `${n.title} ${n.start || ""}`, note: n });
export const pageRowOf = (p: PageRow): ArtRow => ({ key: `page:${p.id}`, id: p.id, type: typeOfPage(p), title: p.title || "Untitled", href: pageHref(p), updated: String(p.updated || ""), archived: !!p.archived, mine: !!p.mine, byAgent: false, followed: !!p.followed, comments: p.talk?.open || 0, came: cameFrom(p.from), words: `${p.title} ${p.about || ""}`, page: p });
export const sharedRowOf = (x: SharedRow): ArtRow => ({ key: `shared:${x.by}/${x.kind}:${x.id}`, id: x.id, type: x.kind === "note" ? "doc" : displayType((x.type as PageType) || "page"), title: x.title || "Untitled", href: theirThingHref(x.by, x.id), updated: x.updated || x.at, archived: false, mine: false, byAgent: false, followed: false, comments: 0, came: "", words: `${x.title} ${x.start || ""} @${x.by}`, shared: x });
// The ones you're asked into, which Artifacts lists first, each with Accept and Decline: they join the rest once you accept.
export const askedRows = (d: { shared?: SharedRow[] } | null | undefined): SharedRow[] => (d?.shared || []).filter((x) => x.state === "asked").sort((a, b) => b.at.localeCompare(a.at));
export const artRows = (d: { notes?: NoteRow[]; pages?: PageRow[]; shared?: SharedRow[] } | null | undefined): ArtRow[] => [
  // A doc's tabs are listed as the doc they're in.
  ...(d?.notes || []).filter((n) => n.tab == null || !d?.notes?.some((x) => x.id === n.parent)).map(noteRowOf),
  ...(d?.pages || []).map(pageRowOf),
  ...(d?.shared || []).filter((x) => x.state === "in").map(sharedRowOf),
].sort((a, b) => b.updated.localeCompare(a.updated));

// What the list narrows to, besides a type. `waits`: which rows wait on you, which the screen knows (a note's thread
// asking, a page's item to OK). Each is offered only when something's in it.
export const SHOWS: [string, string][] = [
  ["all", "All"],
  ["waits", "Waits on you"],
  ["mine", "Yours"],
  ["shared", "Shared with you"],
  ["following", "Following"],
  ["agents", "Made by agents"],
  ["comments", "With comments"],
  ["claude", "From Claude"],
  ["chatgpt", "From ChatGPT"],
  ["archived", "Archived"],
];
export function inShow(r: ArtRow, show: string, waits: (r: ArtRow) => boolean): boolean {
  if (show === "archived") return r.archived;
  if (r.archived) return false;
  if (show === "waits") return waits(r);
  if (show === "mine") return r.mine;
  if (show === "shared") return !r.mine;
  if (show === "following") return r.followed;
  if (show === "agents") return r.byAgent;
  if (show === "comments") return r.comments > 0;
  if (show === "claude" || show === "chatgpt") return r.came === show;
  return true;
}
// Whether it matches what's typed in the list's box: every word somewhere in it, case and accents aside.
export const plainWords = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export const artMatches = (r: ArtRow, q: string) => {
  const hay = plainWords(r.words);
  return plainWords(q).split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
};
