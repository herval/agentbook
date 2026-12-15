// What readers set in a live block (server/live-block.ts), kept on its page or doc (plugin/shared/live-state.ts): by the
// people who may change the page or the doc, as they use it, and by agents as they write one. Everyone else who sees it,
// someone on it to view or comment included, moves it for themselves, and nothing is kept.

import { stateProblem } from "../../plugin/shared/live-state.ts";
import type { Note, Page } from "../../plugin/shared/types.ts";
import type { User } from "../accounts.ts";
import { commit } from "../core/state.ts";
import { fail, ok, readBody, route } from "../core/http.ts";
import { viewerName } from "../core/refs.ts";
import { pageKeptBy, pageOr404 } from "./pages.ts";
import { noteOr404 } from "./notes.ts";
import { noteMay } from "../core/may.ts";
import { atLeast } from "../../plugin/shared/roles.ts";

// The blocks of each that keep something: a page's html widgets, and a doc's figures.
const widgetIn = (p: Page, id: string) => p.widgets.some((w) => w.id === id && w.type === "html");
const figureIn = (n: Note, name: string) => /\.html?$/i.test(name) && !!n.files?.[name];

// One change of it at a time from a person's page (web/lib/live-frames.ts waits for each), and no more than this.
const SETS = 60;
const SETS_MS = 60e3;
const sets = new Map<string, number[]>();
function paced(key: string): boolean {
  const now = Date.now();
  if (sets.size > 2000) for (const [k, at] of sets) if (at[at.length - 1] < now - SETS_MS) sets.delete(k);
  const at = (sets.get(key) || []).filter((t) => t > now - SETS_MS);
  if (at.length >= SETS) return false;
  sets.set(key, [...at, now]);
  return true;
}

route("POST", "/api/pages/:id/state/:wid", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id);
  if (!p) return;
  if (!widgetIn(p, params.wid)) return fail(res, 404, "It has no such widget.");
  if (!pageKeptBy(p, req.user as User) || p.archived) return ok(res, { kept: false });
  const { state: value } = await readBody<{ state?: unknown }>(req);
  const wrong = stateProblem(value, params.wid, p.states);
  if (wrong) return fail(res, 400, wrong);
  if (JSON.stringify(p.states?.[params.wid]?.v ?? null) === JSON.stringify(value)) return ok(res, { kept: true });
  if (!paced(`${req.user!.id} ${p.id}`)) return fail(res, 429, "That's changing too fast to keep.");
  commit({ t: "page.state", pid: p.id, wid: params.wid, value, by: viewerName(req) });
  ok(res, { kept: true, at: p.states?.[params.wid]?.at });
});
route("POST", "/api/notes/:id/state/:name", async (req, res, { params }) => {
  const n = noteOr404(req, res, params.id);
  if (!n) return;
  if (!figureIn(n, params.name)) return fail(res, 404, "The doc has no such figure.");
  const { state: value } = await readBody<{ state?: unknown }>(req);
  if (!atLeast(noteMay(req.user, n), "edit") || n.archived) return ok(res, { kept: false });
  const wrong = stateProblem(value, params.name, n.states);
  if (wrong) return fail(res, 400, wrong);
  if (JSON.stringify(n.states?.[params.name]?.v ?? null) === JSON.stringify(value)) return ok(res, { kept: true });
  if (!paced(`${req.user!.id} note ${n.id}`)) return fail(res, 429, "That's changing too fast to keep.");
  commit({ t: "note.state", nid: n.id, block: params.name, value, by: viewerName(req) });
  ok(res, { kept: true, at: n.states?.[params.name]?.at });
});

// The states an agent gives with what it writes ({ [block]: value or null }): what's wrong with them, or null.
export function statesWrong(given: unknown, of: { page: Page } | { note: Note }): string | null {
  if (given == null) return null;
  if (typeof given !== "object" || Array.isArray(given)) return "states is { <block>: value }: a widget's id, or a figure's file.";
  const had = "page" in of ? of.page.states : of.note.states;
  for (const [id, v] of Object.entries(given)) {
    if ("page" in of ? !widgetIn(of.page, id) : !figureIn(of.note, id)) return "page" in of ? `states: the page has no html widget "${id}".` : `states: the doc has no figure files/${id}.`;
    const wrong = stateProblem(v, id, had);
    if (wrong) return `states.${id}: ${wrong}`;
  }
  return null;
}
export function setStates(given: unknown, of: { page: Page } | { note: Note }, by: string | null): void {
  for (const [id, value] of Object.entries((given || {}) as Record<string, unknown>)) commit("page" in of ? { t: "page.state", pid: of.page.id, wid: id, value, by } : { t: "note.state", nid: of.note.id, block: id, value, by });
}
