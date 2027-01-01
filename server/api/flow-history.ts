// The normal record stream carries a small working set. Page older results
// directly from the clock's owner without writing or replaying any records.
import type { Routine, RoutineRun } from "../../plugin/shared/types.ts";
import { ACCOUNT } from "../config.ts";
import { fail, ok, readBody, route } from "../core/http.ts";
import { firesHere, historyOn, idHere, recordMachine, refOf, type Ref } from "../core/machines.ts";
import { ownerOf } from "../core/refs.ts";
import { state, store } from "../core/state.ts";
import { deviceOf } from "./cli.ts";
import { historyPath, readsHistory, requestHistory } from "./mesh.ts";
import { lineOf, reading, workedBefore } from "./flow-results.ts";
import { historyPage, routineOwner } from "./routines.ts";
import type { RunLine } from "../../plugin/shared/run-words.ts";

const key = (r: Routine) => JSON.stringify([recordMachine(r), r.alias || r.id]);
// A run as its page shows it: with what it came to, in the words the Flows list has.
export type ToldRun = RoutineRun & { told?: Pick<RunLine, "kind" | "text" | "missing"> };
type PageRequest = { flows: string[]; before: string; id?: string };
type Row = { run: Omit<ToldRun, "post" | "lid">; post: Ref | null; lid: Ref | null };
type RemotePage = { runs: Row[]; next: string; missing?: string[] };

function toldPage(mine: Routine[], before: string, id?: string) {
  const page = historyPage(mine, before, id);
  const read = reading();
  return { ...page, runs: page.runs.map((x, i): ToldRun => {
    const r = state.routines[x.routine];
    const before = r.kind === "code" && x.ok && !x.page ? workedBefore(x) : undefined;
    const { kind, text, missing } = lineOf(r, x, before, page.runs.slice(0, i).findLast((y) => y.routine === x.routine), read);
    return { ...x, told: { kind, ...(text ? { text } : {}), ...(missing ? { missing } : {}) } };
  }) };
}

// Hub to page over an authenticated link, only with a signed list. A spoke
// never reads another page's logs, and the request cannot be forwarded.
route("POST", historyPath, async (req, res) => {
  const D = deviceOf(req, res);
  if (!D) return;
  const uid = ACCOUNT?.person;
  if (!uid || ownerOf(D)?.id !== uid || !readsHistory(D.name) || !(req.socket as { irohKey?: string }).irohKey)
    return fail(res, 403, "Only a linked hub can read flow history.");
  const b = await readBody<PageRequest>(req).catch(() => null);
  if (!Array.isArray(b?.flows) || !b.flows.length || !b.flows.every((k) => typeof k === "string" && k.length <= 1024) ||
      typeof b.before !== "string" || b.before.length > 1024 ||
      (b.id != null && (typeof b.id !== "string" || b.flows.length !== 1))) return fail(res, 400, "Invalid flow request.");
  const allowed = new Set<string>(b.flows);
  const mine = Object.values(state.routines).filter((r) => allowed.has(key(r)) && firesHere(r) && routineOwner(r) === uid);
  if (ownerOf(D)?.id !== uid || !readsHistory(D.name)) return fail(res, 403, "Only a linked hub can read flow history.");
  const matched = new Set(mine.map(key));
  const missing = [...allowed].filter((k) => !matched.has(k));
  const { runs, next } = toldPage(mine, b.before, b.id);
  const rows: Row[] = runs.map(({ post, lid, ...x }) => ({
    run: { ...x, routine: key(state.routines[x.routine]) }, post: refOf(post), lid: refOf(lid),
  }));
  ok(res, { next, runs: rows, ...(missing.length && { missing }) });
});

async function fromPage(source: string, mine: Routine[], before: string, id?: string) {
  const keys = new Map(mine.map((r) => [key(r), r.id]));
  const b: PageRequest = { flows: [...keys.keys()], before, id };
  const page = await requestHistory(source, b) as RemotePage;
  if (!Array.isArray(page?.runs) || page.runs.length > 50 || typeof page.next !== "string") return;
  if (page.missing != null && (!Array.isArray(page.missing) || page.missing.length > keys.size)) return;
  const missing: string[] = [];
  for (const k of new Set(page.missing)) {
    const r = state.routines[keys.get(k)];
    if (!r || key(r) !== k || historyOn(r) !== source || routineOwner(r) !== ACCOUNT?.person) return;
    missing.push(r.id);
  }
  const runs: ToldRun[] = [];
  for (const { run, lid, post } of page.runs) {
    const r = state.routines[keys.get(run.routine)];
    if (!r || key(r) !== run.routine || historyOn(r) !== source || routineOwner(r) !== ACCOUNT?.person ||
        typeof run.id !== "string" || (id && id !== run.id) || typeof run.at !== "string") return;
    runs.push({ ...run, routine: r.id, page: r.page, lid: idHere(lid), post: idHere(post) });
  }
  return { runs, next: page.next, ...(missing.length && { missing }) };
}

// A source has its own cursor. The local page always remains readable, even
// when one of its peers is offline. A direct result link can outlive the cache.
route("GET", "/api/flow-runs", async (req, res, { query }) => {
  if (!req.user) return fail(res, 401, "Sign in first.");
  if (req.user.as) return fail(res, 403, "Only the owner can read flow results.");
  const rid = query.get("routine"), id = query.get("id") || undefined;
  const source = query.get("source"), before = query.get("before") || "";
  if (id && !rid) return fail(res, 400, "Choose a flow.");
  const mine = Object.values(state.routines).filter((r) => (!rid || r.id === rid) && routineOwner(r) === req.user.id &&
    (!source || historyOn(r) === source));
  if ((rid || source) && !mine.length) return fail(res, 404, "No such flow.");
  if (!source && !id && query.has("storage")) {
    store.checkpoint();
    return ok(res, { bytes: store.tables.runs.bytes(mine.map((r) => r.id)) });
  }
  const local = !source && toldPage(mine, before, id);
  const remote = source || (id && historyOn(mine[0]));
  if (!remote || (local && local.runs[0] && !local.runs[0].unknown && !local.runs[0].pending)) return ok(res, local);
  if (req.user.id !== ACCOUNT?.person) return fail(res, 403, "Only the owner can read linked flows.");
  const page = await fromPage(remote, mine, before, id).catch(() => null);
  if (page && (!id || page.runs.length)) return ok(res, page);
  if (local && (local.runs.length || page)) return ok(res, local);
  fail(res, 503, "History unavailable.");
});
