// Machine steps take the very same transitions as a native agent report.
// Keep module source, raw logs, grants and state off the run's shared thread.
import { setTimeout as delay } from "node:timers/promises";
import { digestOf } from "../../shared/signed.ts";
import type { Contact, Delivery, Exchange, Received, Resolution, SavedReview } from "../../shared/flow-steps.ts";
import { sha256 } from "../../shared/hash.ts";
import { checkedValue, codeRoute, inputFor } from "../../shared/flow-values.ts";
import { checkRun } from "../../shared/routines.ts";
import { lastVisit, runStage, type PipelineRecord as Run } from "../../shared/pipelines.ts";
import type { PipelineHistory } from "../../shared/storage/pipelines.ts";
import type { createRoutineRunner } from "../routines.ts";
import { report } from "./engine.ts";
import { redactDeep } from "../redact.ts";

export type Execute = ReturnType<typeof createRoutineRunner>["execute"];

async function contactHome(contact: Contact, body: Exchange, signal: AbortSignal) {
  if (!contact) throw Error("The page that runs the flow is unavailable.");
  const until = Date.now() + 3600e3;
  for (let pause = 500; ; pause = Math.min(30000, pause * 2)) {
    signal?.throwIfAborted();
    let answer: Received;
    try { answer = await contact(body); }
    catch (e) { answer = { error: e.message, status: 503 }; }
    signal?.throwIfAborted();
    if (!answer?.error && (body.result ? !!answer?.digest : !!answer?.data?.base)) return answer;
    // A refusal is final. A missing acknowledgement is not evidence of refusal.
    if (answer?.status >= 400 && answer?.status < 500 && ![408, 429].includes(answer.status))
      throw Object.assign(Error(answer.error || "The page refused the result."), { refused: true, status: answer.status });
    if (Date.now() >= until) throw Error(body.result ? "No receipt after an hour. Retry sends the saved result." : "The page has been unavailable for an hour.");
    await delay(pause, undefined, { signal });
  }
}

function pending(db: PipelineHistory, r: Run) {
  const saved = db.pending(r.id, r.visits.length - 1);
  const base = lastVisit(r).deliveryBase;
  if (saved && base) saved.body.result.base = base;
  return saved;
}

export async function reviewDelivery(db: PipelineHistory, run: Run, contact: Contact): Promise<SavedReview | null> {
  if (!lastVisit(run).saved || !["failed", "stopped"].includes(run.status)) return null;
  const delivery = pending(db, run);
  if (!delivery) return null;
  const { result, ...attempt } = delivery.body;
  const { summary, output, widgets, memo } = result;
  const review: SavedReview = { version: run.version, summary, output, widgets };
  const current = await contact?.(attempt).catch(() => null);
  if (current?.data?.base && current.data.base !== result.base) {
    const { base, widgets, memo: live } = current.data;
    review.conflict = { now: { widgets, memo: live }, memo, resolution: { base, digest: digestOf(delivery.body) } };
  }
  return review;
}

export function resolveDelivery(db: PipelineHistory, run: Run, choice: Resolution) {
  const saved = pending(db, run);
  if (!lastVisit(run).saved || !saved || !choice?.base || choice.digest !== digestOf(saved.body))
    throw Error("Saved result changed. Review the changes again.");
  // Persist with the retry transition. A crash before the transition leaves
  // the old decision intact. A lost reply repeats the exact accepted body.
  // Home compares the new base again in the same turn as its page write.
  lastVisit(run).deliveryBase = choice.base;
}

type Visit = { enter?: () => Promise<void>; release?: () => void; clean?: <T>(value: T) => T };
export async function perform(db: PipelineHistory, r: Run, root: string, execute: Execute, signal?: AbortSignal, contact?: Contact,
  { enter, release, clean = redactDeep }: Visit = {}) {
  const { id: run, stage, version } = r;
  const step = runStage(r);
  const index = r.visits.length - 1;
  const input = inputFor(r, step);
  const ref = { run, version, stage, status: "done" as const };
  if (step.approval) {
    report(r, { ...ref, result: "Ready for approval.", output: input });
    return () => { db.save(r); return true; };
  }
  if (step.decide) {
    if (!contact || !r.pipeline?.startsWith("routine:")) throw Error("No connection to the flow’s page.");
    const reply = await contact({ rid: r.pipeline.slice(8), id: run, v: r.v, step: stage, visit: index, version, decide: { input: input ?? null } });
    signal?.throwIfAborted();
    const d = reply?.decision;
    if (reply?.error || d?.connector !== step.decide.connector || typeof d?.yes !== "boolean")
      throw Error(reply?.error || "Decision unresolved. Check connector usage before retrying.");
    lastVisit(r).decision = d;
    const result = d.yes ? "Yes" : "No";
    report(r, { ...ref, result, output: d.yes, ...codeRoute(step, d.yes), reason: d.connector + " · " + result });
    return () => { db.save(r); return true; };
  }
  if (!step.script || !execute) throw Error("Update agentbook-cli to run Code.");
  const scope = JSON.stringify([r.root, r.pipeline || r.path, stage]);
  const rid = r.pipeline?.startsWith("routine:") && r.pipeline.slice(8);
  const attempt = { rid, id: run, v: r.v, step: stage, visit: index, version };
  const saved = rid && pending(db, r);
  const dashboard = step.script.dashboard;
  if (dashboard && !rid) throw Error("The flow needs a dashboard on the page that runs the schedule.");
  let generation = 0;
  let delivery: Delivery = saved || null;
  if (!delivery) {
    const from = rid && (await contactHome(contact, attempt, signal)).data;
    const { memo, generation: gen } = from ? { memo: from.memo, generation: 0 } : db.memo(scope);
    generation = gen;
    signal?.throwIfAborted();
    // Wait for the page without holding the checkout. We still own the
    // step's memo until the receipt or a terminal failure.
    await enter?.();
    signal?.throwIfAborted();
    const raw = clean(await execute({
      rid: "flow-" + sha256(scope), ...step.script, input, root, toolRoot: r.root, memo, signal,
      ...(from && { widgets: from.widgets, event: from.event, last: from.last }),
    }));
    release?.();
    if (raw.log) lastVisit(r).log = String(raw.log).slice(0, 8192);
    const checked = checkRun(raw, { page: dashboard?.page, keeps: dashboard?.keeps,
      // The home page checks widget schemas against the current page before committing.
      checkWrite: (_, { widgets }) => ({ widgets, changes: [] }),
    });
    if (!checked.ok) throw Error(checked.error);
    if (checked.ask) throw Error("Add an approval step to ask for a decision.");
    const output = checkedValue((raw.out as { output?: unknown })?.output, step.outputType);
    const result = {
      base: from?.base || "", memo: checked.memo || {}, summary: checked.summary || checked.notable || "Code completed.",
      ...(checked.notable ? { notable: checked.notable } : {}), ...(dashboard ? { widgets: checked.widgets } : {}),
      ...(output !== undefined ? { output } : {}),
    };
    // The exact masked value is stored, routed, hashed and retried. The
    // transport applies the same policy as a final boundary.
    delivery = { body: clean({ ...attempt, result }), log: lastVisit(r).log };
    if (Buffer.byteLength(JSON.stringify(delivery)) > 2 * 1024 * 1024) throw Error("Code returned more than 2 MB.");
  }
  if (delivery.log) lastVisit(r).log = delivery.log;
  const { output, summary, memo } = delivery.body.result;
  const done = { ...ref, result: summary, output, ...codeRoute(step, output) };
  if (rid) {
    // Complete all checks, including the chosen route, before trying to write.
    report(structuredClone(r), done);
    if (!saved) db.enqueue(delivery);
    try {
      const receipt = await contactHome(contact, delivery.body, signal);
      if (receipt.digest !== digestOf(delivery.body)) throw Error("The receipt did not match. Retry sends the saved result.");
      if (receipt.version) lastVisit(r).widgetVersion = receipt.version;
    } catch (e) {
      // Only a malformed result needs another execution. A temporarily
      // missing visit (404), changed widget or lost grant can recover.
      if (e.refused && [400, 413, 422].includes(e.status)) db.dropDelivery(run, index);
      throw e;
    }
  }
  const current = db.get(run);
  if (current?.version !== version) throw Error("The run changed during the step.");
  r.agents = current.agents;
  r.changed = current.changed;
  delete lastVisit(r).saved;
  delete lastVisit(r).deliveryBase;
  report(r, done);
  return () => db.finishCode(r, index, scope, generation, rid ? undefined : memo);
}
