// What the page's screens keep between their parts: the open page's detail (its versions and threads), a version of it
// you're looking at, the copy you're editing by hand, how you sorted its tables, which folds are open, and the threads
// bar's picks. Kept here, not in the components, because several parts read each, and some (a table's sort, the
// bar's picks) last as you go from page to page, as they did on the old page.
import { create } from "zustand";
import { getJSON } from "../../lib/api.ts";
import { fullPage } from "../../lib/side.ts";
import { getApp, takeRows } from "../../lib/store.ts";
import type { ArtEdit, DashAnswers, PageAt, PageEdit, PageLive, PageView } from "../../lib/types.ts";
import type { PageRec } from "./pages.ts";

export interface PageUi {
  // The open page in full (/api/pages/:id), or the id of one the server says isn't there (`missing`), and a version of
  // it (/api/pages/:id/versions/:v).
  detail: PageView | null;
  missing: string | null;
  at: PageAt | null;
  // The pages being edited by hand, by their ids: one with something changed in it stays while you look at another.
  edits: Record<string, PageEdit | ArtEdit>;
  // Versions shows all of them, not the newest 40; a routine's refreshes folded into one row, opened.
  allVersions: boolean;
  verOpen: Record<string, boolean>;
  // A table's sort, by "<page>/<widget>": how you look at it, here, until you reload.
  tblSort: Record<string, { col: number; dir: string }>;
  // The threads bar: which of its threads it lists (all, yours, others'), by state per page, and its open thread's
  // steps unfolded.
  barFilter: string;
  barState: Record<string, string>;
  barSteps: boolean;
  // The bar shows its comments instead of its threads, as picked (null: not yet; useTalk); what a new one is on (a
  // widget's id, a screen's file, "" all of it), the one that's open, and the resolved ones shown.
  talk: boolean | null;
  // An artifact's #name open in its frame (a canvas's screen), as it last said, and which of its files that shows.
  part: string;
  file: string;
  talkOn: string;
  talkAt: string | null;
  talkRes: boolean;
  // Artifacts: the type being made, from New, or "take" for one being brought in by its link ("" for none).
  making: "" | "doc" | "page" | "dashboard" | "canvas" | "slides" | "sheet" | "whiteboard" | "design system" | "3D model" | "take";
  // A dashboard's panels' answers, for the view asked for (loadDash), by page; its range's menu open, and a panel's
  // menu and query open ("<page>/<panel>").
  dash: Record<string, DashAnswers>;
  dashPick: boolean;
  pnMenu: string | null;
  pnQuery: string | null;
  // A page's live routines' answers, while it's open (loadLive), by page.
  live: Record<string, PageLive>;
}
export const usePageUi = create<PageUi>(() => ({ detail: null, missing: null, at: null, edits: {}, allVersions: false, verOpen: {}, tblSort: {}, barFilter: "all", barState: {}, barSteps: false, talk: null, part: "", file: "", talkOn: "", talkAt: null, talkRes: false, making: "", dash: {}, dashPick: false, pnMenu: null, pnQuery: null, live: {} }));
export const setPageUi = (s: Partial<PageUi> | ((s: PageUi) => Partial<PageUi>)) => usePageUi.setState(s);
export const getPageUi = usePageUi.getState;

// Whether the bar shows what's said on it: for whoever may comment, as they picked; until they do, its threads, and its
// comments for someone who can't start one.
export const useTalk = (p: { can_edit?: boolean; can_comment?: boolean }): boolean => {
  const talk = usePageUi((s) => s.talk);
  return !!p.can_comment && (talk ?? !p.can_edit);
};

// Another page, or none: what was the open page's goes, but for what you changed by hand.
export function leavePage(id: string) {
  const e = getPageUi().edits[id];
  if (e && !unsaved(e)) endEdit(id);
  setPageUi({ detail: null, missing: null, at: null, allVersions: false, barSteps: false, talk: null, part: "", file: "", talkOn: "", talkAt: null, talkRes: false });
}

// The page in full: its versions and the threads on it, whose rows the page keeps for its bar and chips. One at a
// time: asking again while it's asking asks once more after.
let asking: Promise<void> | null = null;
let again = false;
let want: { id: string; tab: string; v: string | null } | null = null;
export function loadPage(id: string, tab: string, v: string | null) {
  want = { id, tab, v };
  if (asking) return void (again = true);
  asking = (async () => {
    const enc = encodeURIComponent;
    const [detail, at] = await Promise.all([
      getJSON<PageView>(`/api/pages/${enc(id)}`),
      tab === "at" && v ? fetch(`/api/pages/${enc(id)}/versions/${enc(v)}`).then((r) => (r.ok ? r.json() : r.status === 404 ? { missing: true, v: Number(v), page: id } : null)).catch(() => null) : null,
    ]);
    // Its widgets in full, which the chrome sends without what they show (lib/side.ts's fullPage): even when another
    // page is wanted by now, so this one opens filled in next time.
    fullPage(detail);
    if (want?.id !== id) return;
    takeRows(detail?.threads);
    setPageUi({ ...(detail ? { detail, missing: null } : { missing: id }), ...(at ? { at: { ...at, page: id, v: Number(v) } } : {}) });
  })().finally(() => {
    asking = null;
    if (again && want) {
      again = false;
      loadPage(want.id, want.tab, want.v);
    }
  });
}
// The open page in full again (a version, an answer to one of its items): if it's still the one open.
export function reloadPage() {
  const r = getApp().route;
  if (r.name === "page") loadPage(r.id, r.tab, r.v || null);
}
export const usePageDetail = (p: PageRec | undefined) => usePageUi((s) => (p && s.detail?.id === p.id ? s.detail : null));

/* ---------- edited by hand ---------- */

type Edit = PageEdit | ArtEdit;
export const useEdit = (p: { id: string } | undefined): Edit | null => usePageUi((s) => (p && s.edits[p.id]) || null);
export const editOf = (p: { id: string } | undefined): Edit | null => (p && getPageUi().edits[p.id]) || null;
// A dashboard's, or an artifact's.
export const dashEdit = (e: Edit | null): PageEdit | null => (e && !("art" in e) ? e : null);
export const artEdit = (e: Edit | null): ArtEdit | null => (e && "art" in e ? e : null);
// `fn` says what's other in it. Of one that has ended, nothing is.
export const changeEdit = <E extends Edit>(pid: string, fn: (e: E) => Partial<E>) => setPageUi(({ edits }) => (edits[pid] ? { edits: { ...edits, [pid]: { ...edits[pid], ...fn(edits[pid] as E) } } } : {}));
export const beginEdit = (e: Edit) => setPageUi(({ edits }) => ({ edits: { ...edits, [e.pid]: e } }));
export const endEdit = (pid: string) => setPageUi(({ edits: { [pid]: _, ...edits } }) => ({ edits }));
export const wordsIn = ({ title, emoji, about }: { title: string; emoji: string; about?: string }) => ({ title, emoji, about: about || "" });
// Its title, icon and description, those of them that were changed.
export const newWords = (e: Edit): { title?: string; emoji?: string; about?: string } => ({
  ...(e.title !== e.were.title && { title: e.title }),
  ...(e.emoji !== e.were.emoji && { emoji: e.emoji }),
  ...(e.about !== e.were.about && { about: e.about }),
});
const filesOther = ({ was, files, held }: ArtEdit["art"]) => Object.keys(held).length > 0 || (!!was && Object.keys({ ...was, ...files }).some((path) => was[path] !== files[path]));
export const unsaved = (e: Edit): boolean => Object.keys(newWords(e)).length > 0 || ("art" in e ? filesOther(e.art) : e.n > 0);
export const editing = (): boolean => Object.values(getPageUi().edits).some(unsaved);
