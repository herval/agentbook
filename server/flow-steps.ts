// The home page is the only writer of shared state. Deduplication belongs to
// the run, so a later visit or even evicting a run from RAM can't forget a receipt.
import { checkedValue, codeRoute } from "../plugin/shared/flow-values.ts";
import type { Exchange, Received } from "../plugin/shared/flow-steps.ts";
import { checkRun, codeMemo, versionOf, type CheckedRun, type RoutineOp, type WidgetUpdate } from "../plugin/shared/routines.ts";
import { digestOf } from "../plugin/shared/signed.ts";
import type { Routine, RoutineCode, RoutineRun, State } from "../plugin/shared/types.ts";
import type { Decision } from "../plugin/shared/apis.ts";

export interface Host {
  state: State;
  older: (rid: string, id: string) => RoutineRun | null;
  authorized: (r: Routine, c: RoutineCode) => boolean;
  mayWrite: (r: Routine) => boolean;
  checkWrite: Parameters<typeof checkRun>[1]["checkWrite"];
  writePage: (r: Routine, out: CheckedRun) => WidgetUpdate | null;
  commit: (op: RoutineOp) => unknown;
}

// Reserve before spending. A reply lost on the way to the machine replays
// the recorded answer. An interrupted call stays unresolved until a new visit.
type Ask = (r: Routine, c: RoutineCode, connector: string, question: string, input: unknown, post?: string) => Promise<Decision & { connector: string; usd: number }>;
export async function askDecision(host: Pick<Host, "state" | "older" | "authorized" | "commit">, req: Exchange, ask: Ask, timeout = 25000): Promise<Received> {
  const { state, older, authorized, commit } = host;
  const { rid, id, step, v, visit, version } = req;
  const missing = { status: 404, error: "No matching Decide step." };
  if (!req.decide || req.result || typeof rid !== "string" || typeof id !== "string" || typeof step !== "string" ||
      !Number.isSafeInteger(visit) || visit < 0 || visit >= 120 || !Number.isSafeInteger(version) || version < 1) return missing;
  const r = state.routines[rid];
  const c = r && versionOf(state, rid, v);
  if (!c?.flow || !c.ok || !authorized(r, c)) return missing;
  const s = c.flow.definition.graph.stages.find((s) => s.id === step);
  if (!s?.decide || !s.prompt) return missing;
  const x = state.routine_runs.find((x) => x.routine === rid && x.id === id) || older(rid, id);
  if (!x || x.v !== v || x.skipped || x.interrupted || (!x.pending && !x.ok && !x.unknown)) return missing;
  const attempt = String(visit);
  const digest = digestOf(req);
  const prior = x.decisions?.[attempt];
  if (prior) {
    if (prior.digest !== digest) return { status: 409, error: "The input changed during the decision." };
    return prior.answer ? { decision: prior.answer } : { status: 409, error: prior.error || "Decision unresolved. Check connector usage before retrying." };
  }
  if (x.receipts?.[attempt]) return missing;
  const op = { t: "routine.decision" as const, rid, id, attempt };
  const connector = s.decide.connector;
  let timer: ReturnType<typeof setTimeout>;
  try {
    const input = checkedValue(req.decide.input ?? null);
    commit({ ...op, record: { digest } });
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error("Decision timed out. Check connector usage before retrying.")), timeout);
    });
    const answer = await Promise.race([ask(r, c, connector, s.prompt, input, x.post), limit]);
    const match = answer?.answers?.match;
    if (answer?.connector !== connector || match?.type !== "yes_no" || typeof match.yes !== "boolean" ||
        !Number.isFinite(match.p) || match.p < 0 || match.p > 1 || match.p === 0.5)
      throw Error("No clear answer from the Decide connector.");
    const decision = { connector, model: answer.model || "", yes: match.yes, usd: answer.usd || 0 };
    commit({ ...op, record: { digest, answer: decision } });
    return { decision };
  } catch (e) {
    const error = String(e.message || "Decision unresolved.").slice(0, 600);
    commit({ ...op, record: { digest, error } });
    return { error, status: 409 };
  } finally {
    clearTimeout(timer);
  }
}

export function exchange({ state, older, authorized, mayWrite, checkWrite, writePage, commit }: Host, req: Exchange): Received {
  const { rid, id, v, step, visit, version, result } = req;
  const missing = { error: "No matching flow visit on the machine.", status: 404 };
  if (!rid || typeof rid !== "string" || typeof id !== "string" || typeof step !== "string" ||
      !Number.isSafeInteger(visit) || visit < 0 || visit >= 120 || !Number.isSafeInteger(version) || version < 1) return missing;
  const r = state.routines[rid], c = r && versionOf(state, rid, v);
  if (!c?.flow || !c.ok || !authorized(r, c)) return missing;
  const s = c.flow.definition.graph.stages.find((s) => s.id === step);
  if (!s?.script) return missing;
  const x = state.routine_runs.find((x) => x.id === id && x.routine === rid) || older(rid, id);
  if (!x || x.v !== v || x.skipped || (!x.pending && !x.ok && !x.unknown)) return missing;
  const attempt = String(visit);
  if (x.decisions?.[attempt]) return missing;
  const had = x.receipts?.[attempt];
  if (had) return result && digestOf(req) === had.digest ? had : { error: "A different result was already saved for the visit.", status: 409 };

  const dashboard = s.script.dashboard;
  const page = dashboard && state.pages[dashboard.page];
  if (dashboard && (!page || page.archived || r.page !== dashboard.page || !mayWrite(r) || dashboard.keeps.some((w) => !r.keeps.includes(w))))
    return { error: "The dashboard changed or the flow lost access.", status: 403 };
  const previous = r.step_state?.["step/" + step];
  const memo = step === "first" ? codeMemo(r.memo) : previous?.memo || {};
  // A page can have several writers. Bind the original widget contents and
  // layout, in grant order, without coupling a visit to unrelated widgets.
  const granted = page && dashboard.keeps.map((id) => page.widgets.find((w) => w.id === id) ?? null);
  const base = digestOf({ rid, id, v, step, visit, version, memo, stamp: previous?.stamp || "", page: page?.id ?? null, widgets: granted ?? [] });
  if (result === undefined) {
    const last = previous ? { at: previous.at, ok: true } : step === "first" && r.last && r.last.id !== id ? { at: r.last.at, ok: r.last.ok } : null;
    const widgets = granted && Object.fromEntries(granted.filter(Boolean).map(({ id, type, title, data }) => [id, { id, type, title, data }]));
    const event = x.item && { watcher: rid, source: c.watch?.source, connector: c.watch?.connector, started: [x.item], stopped: [], matching: 1 };
    return { data: { base, memo, ...(last ? { last } : {}), ...(widgets ? { widgets } : {}), ...(event ? { event } : {}) } };
  }
  if (!result || result.base !== base) return { error: "The memo or dashboard changed. Review the saved result.", status: 409 };
  let op: Extract<RoutineOp, { t: "routine.result" }>;
  try {
    if (!result.memo || typeof result.memo !== "object" || Array.isArray(result.memo)) throw Error("The memo must be an object.");
    codeRoute(s, checkedValue(result.output, s.outputType));
    const checked = checkRun({ ok: true, out: result, memo: result.memo }, { page: page?.id, keeps: dashboard?.keeps, checkWrite });
    if (!checked.ok) throw Error(checked.error);
    const write = page && writePage(r, checked);
    op = { t: "routine.result", rid, id, step, attempt, digest: digestOf(req), memo: checked.memo, ...(write ? { write, version: page.version + 1 } : {}) };
  } catch (e) {
    return { error: e.message, status: 400 };
  }
  commit(op);
  return { digest: op.digest, ...(op.version ? { version: op.version } : {}) };
}
