// Artifacts: everything kept here that's made to be read, used or looked at, under one name with a type
// (design/unified-artifacts.md): a doc (a note), a page of widgets, a dashboard, an app (HTML of its own) or a canvas
// (an app laid out as screens). What each type is called, its icon, and the rows Artifacts lists, from the notes and
// pages the chrome has. A note and a page are still two records, so a row says which (`rec`).
import { noteHref, pageHref } from "./route.ts";
import type { IconName } from "../components/Icon.tsx";
import type { NoteRow, PageRow } from "./types.ts";

export type ArtType = "doc" | "page" | "dashboard" | "app" | "canvas";
// Each type: its name, how several are called, its icon, what it is in a line, and what's asked of an agent for one.
export const ART_TYPES: { key: ArtType; one: string; many: string; ico: IconName; what: string }[] = [
  { key: "doc", one: "Doc", many: "Docs", ico: "note", what: "A document you write, that agents comment on and suggest edits in" },
  { key: "page", one: "Page", many: "Pages", ico: "page", what: "Widgets your agents keep up to date: an exploration, a plan, a draft" },
  { key: "dashboard", one: "Dashboard", many: "Dashboards", ico: "gauge", what: "Numbers from Datadog, your other sources or files, with filters, and where each one comes from" },
  { key: "app", one: "App", many: "Apps", ico: "code", what: "HTML of its own, in a frame with no network: an explainer, a tool, a report" },
  { key: "canvas", one: "Canvas", many: "Canvases", ico: "board", what: "Screens laid out side by side, to pan, zoom and open" },
];
export const artType = (key: string | null | undefined) => ART_TYPES.find((t) => t.key === key) || null;
// A page record's type: a canvas is an app whose files lay out screens (canvas.json), and a dashboard with a layout of
// its own one whose files name its datasets (dashboard.json).
export const typeOfPage = (p: { kind?: string; files?: Record<string, unknown> } | null | undefined): ArtType => (p?.kind === "dashboard" ? "dashboard" : p?.kind === "artifact" ? (p.files?.["canvas.json"] ? "canvas" : p.files?.["dashboard.json"] ? "dashboard" : "app") : "page");

// The address of the list, at a type and narrowed ("mine", "archived", …).
export const artifactsHref = (type: ArtType | "" = "", show = "") => {
  const q = new URLSearchParams();
  if (type) q.set("type", type);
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
  visibility: string;
  comments: number;
  // Where it was copied from, when it was.
  came: "claude" | "chatgpt" | "";
  // What finds it: its title, what it's about, how it starts.
  words: string;
  note?: NoteRow;
  page?: PageRow;
}
// Where a link something was copied from goes: claude.ai, or ChatGPT (a page of it, or a site made there).
export const cameFrom = (url: string | null | undefined): ArtRow["came"] => (/^https:\/\/claude\.ai\//.test(url || "") ? "claude" : /^https:\/\/(chatgpt\.com\/|[\w.-]+\.chatgpt\.site\b)/.test(url || "") ? "chatgpt" : "");
export const CAME_WORDS = { claude: "From claude.ai", chatgpt: "From ChatGPT" };
export const noteRowOf = (n: NoteRow): ArtRow => ({ key: `note:${n.id}`, id: n.id, type: "doc", title: n.title || "Untitled", href: noteHref(n.id), updated: String(n.updated || ""), archived: !!n.archived, mine: n.mine !== false, byAgent: !!n.made, followed: false, visibility: String(n.visibility || "private"), comments: n.comments || 0, came: cameFrom(n.from), words: `${n.title} ${n.start || ""}`, note: n });
export const pageRowOf = (p: PageRow): ArtRow => ({ key: `page:${p.id}`, id: p.id, type: typeOfPage(p), title: p.title || "Untitled", href: pageHref(p), updated: String(p.updated || ""), archived: !!p.archived, mine: !!p.mine, byAgent: false, followed: !!p.followed, visibility: String(p.visibility || "private"), comments: p.talk?.open || 0, came: cameFrom(p.from), words: `${p.title} ${p.about || ""}`, page: p });
export const artRows = (d: { notes?: NoteRow[]; pages?: PageRow[] } | null | undefined): ArtRow[] => [
  // A doc's tabs are listed as the doc they're in.
  ...(d?.notes || []).filter((n) => n.tab == null || !d?.notes?.some((x) => x.id === n.parent)).map(noteRowOf),
  ...(d?.pages || []).map(pageRowOf),
].sort((a, b) => b.updated.localeCompare(a.updated));

// What the list narrows to, besides a type. `waits`: which rows wait on you, which the screen knows (a note's thread
// asking, a page's item to OK). Each is offered only when something's in it.
export const SHOWS: [string, string][] = [
  ["all", "All"],
  ["waits", "Waits on you"],
  ["mine", "Yours"],
  ["shared", "Shared with you"],
  ["following", "Following"],
  ["public", "Public"],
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
  if (show === "public") return r.visibility === "public";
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
