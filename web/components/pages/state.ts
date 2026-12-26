// What the page's screens keep between their parts: the open page's detail (its versions and threads), a version of it
// you're looking at, the copy you're editing by hand, how you sorted its tables, which folds are open, and the threads
// bar's picks. Kept here, not in the components, because several parts read each, and some (a table's sort, the
// bar's picks) last as you go from page to page, as they did on the old page.
import { create } from "zustand";
import { getJSON } from "../../lib/api.ts";
import { fullPage } from "../../lib/side.ts";
import { getApp, takeRows } from "../../lib/store.ts";
import type { DashAnswers, PageAt, PageEdit, PageLive, PageView } from "../../lib/types.ts";
import type { PageRec } from "./pages.ts";

export interface PageUi {
  // The open page in full (/api/pages/:id), or the id of one the server says isn't there (`missing`), and a version of
  // it (/api/pages/:id/versions/:v).
  detail: PageView | null;
  missing: string | null;
  at: PageAt | null;
  // The page being edited by hand.
  edit: PageEdit | null;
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
  // An artifact's #name open in its frame (a canvas's screen), as it last said.
  part: string;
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
export const usePageUi = create<PageUi>(() => ({ detail: null, missing: null, at: null, edit: null, allVersions: false, verOpen: {}, tblSort: {}, barFilter: "all", barState: {}, barSteps: false, talk: null, part: "", talkOn: "", talkAt: null, talkRes: false, making: "", dash: {}, dashPick: false, pnMenu: null, pnQuery: null, live: {} }));
export const setPageUi = (s: Partial<PageUi> | ((s: PageUi) => Partial<PageUi>)) => usePageUi.setState(s);
export const getPageUi = usePageUi.getState;

// Whether the bar shows what's said on it: for whoever may comment, as they picked; until they do, its threads, and its
// comments for someone who can't start one.
export const useTalk = (p: { can_edit?: boolean; can_comment?: boolean }): boolean => {
  const talk = usePageUi((s) => s.talk);
  return !!p.can_comment && (talk ?? !p.can_edit);
};

// Another page, or none: what was the open page's goes.
export function leavePage() {
  setPageUi({ detail: null, missing: null, at: null, edit: null, allVersions: false, barSteps: false, talk: null, part: "", talkOn: "", talkAt: null, talkRes: false });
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
export const useEdit = (p: PageRec | undefined) => usePageUi((s) => (p && s.edit?.pid === p.id ? s.edit : null));
export const editOf = (p: { id: string } | undefined) => {
  const e = getPageUi().edit;
  return p && e?.pid === p.id ? e : null;
};
// Change the copy being edited, as `fn` says.
export const changeEdit = (fn: (e: PageEdit) => Partial<PageEdit>) => setPageUi((s) => (s.edit ? { edit: { ...s.edit, ...fn(s.edit) } } : {}));
