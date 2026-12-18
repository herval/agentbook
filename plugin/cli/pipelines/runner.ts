import { randomUUID } from "node:crypto";
import type { State } from "../../shared/types.ts";
import type { PipelineRecord as Run, PipelineRun } from "../../shared/pipelines.ts";
import { lastVisit, pendingGate } from "../../shared/pipelines.ts";
import { PipelineHistory } from "../../shared/storage/pipelines.ts";
import type { Storage } from "../../shared/storage.ts";
import { action, begin, failed, instruction, report, type Start, type Step } from "./engine.ts";

type Reply = { error?: string; status?: number };
type Services = {
  state: State;
  storage: Storage;
  start: (args: Record<string, unknown>) => Promise<Reply>;
  deliver: (args: Record<string, unknown>, pending: { mid: string; valid: () => boolean }) => Promise<Reply>;
  withdraw: (post: string, mid: string) => void;
  stop: (post: string) => Promise<Reply>;
  notice: (run: Run, text: string) => void;
};

export function createPipelines({ state, storage, start, deliver, withdraw, stop, notice }: Services) {
  const db = () => storage.use(PipelineHistory);
  function assigned(r: Run) {
    const launch = state.launches[r.lid];
    const post = r.post || launch?.post;
    if (post && state.sessions[post]?.agent === r.agent && (r.post === post || launch?.agent === r.agent)) {
      r.post = post;
      return state.sessions[post];
    }
    return null;
  }

  function saveFailure(r: Run, message: string) {
    failed(r, message);
    db().save(r);
    if (r.post && r.message) withdraw(r.post, r.message);
    if (r.post) notice(r, `Pipeline failed · ${r.stage}`);
  }

  // A lost launch or an agent that simply went idle is never evidence of a pass.
  // Reconcile here and on the CLI's deadline sweep, including after restart.
  function current(root: string, workspace: string, id: string) {
    const r = db().get(id);
    if (!r || r.root !== root || r.workspace !== workspace) throw Error("No matching run.");
    const s = assigned(r);
    if (r.status === "running") {
      const since = Date.parse(r.turnRequested);
      // An approval or retry can arrive during the previous turn's final reply.
      // Its end (and any transient API failure while busy) isn't a new turn.
      const ended = s && !s.busy && Date.parse(s.turn_started) >= since && Date.parse(s.turn_ended || s.ended) >= Date.parse(s.turn_started);
      const l = state.launches[r.lid];
      if (l?.error) saveFailure(r, l.error);
      else if (!s && Date.now() - since > 180000) saveFailure(r, "No thread registered within three minutes.");
      else if (s?.off || s?.archived) saveFailure(r, "The thread left Agentbook or was archived.");
      else if (r.message && state.outbox.some((o) => o.post === r.post && o.mid === r.message && o.failed)) saveFailure(r, "The next step couldn't reach the agent.");
      else if (ended) saveFailure(r, s.failed?.error || "The turn ended without a step result.");
      else if (Date.now() - Date.parse(lastVisit(r).started) > 3600e3) saveFailure(r, "No result within one hour.");
    }
    return r;
  }

  function detail({ root, workspace, lid, turnRequested, message, ...run }: Run): PipelineRun {
    return run;
  }

  async function read({ root, workspace, view, path, revision, id, before, filter }) {
    if (view === "runs") {
      const page = db().list(root, workspace, before, filter);
      // A reconciliation can move a row to another page or change status.
      let changed = false;
      for (const s of page.runs) {
        if (s.status !== "running") continue;
        const refreshed = current(root, workspace, s.id);
        if (refreshed.version !== s.version) changed = true;
        else s.post = refreshed.post;
      }
      return changed ? db().list(root, workspace, before, filter) : page;
    }
    if (view === "run") return { run: detail(current(root, workspace, id)) };
    const { checkout } = await import("./discover.ts");
    const repo = await checkout(root, revision);
    return view === "catalog" ? await repo.catalog() : { definition: await repo.definition(path) };
  }

  function agent(r: Run) {
    const a = state.agents[r.agent];
    if (!a || a.gone || a.hidden || a.kind !== r.definition.harness || a.kind !== "codex")
      throw Error("Choose an active agent with the matching harness.");
  }

  function requirePlan(r: Run) {
    const s = assigned(r);
    if (!s || s.off || s.archived || s.mode !== "plan" || (s.mode_pick && s.mode_pick !== "plan") || s.model_pick)
      throw Error("The assigned thread must be active in Plan mode with the original model.");
    return s;
  }

  async function command(a: Start, by: string) {
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(a.id) || !a.workspace || !a.revision || !a.path) throw Error("Invalid run reference.");
    let r: Run;
    let fresh = false;
    if (a.action === "run") {
      if (a.version !== 0) throw Error("A new pipeline starts at version zero.");
      const existing = db().get(a.id);
      if (existing) {
        if (existing.workspace === a.workspace && existing.root === a.root && existing.path === a.path && existing.revision === a.revision && existing.agent === a.agent && existing.input === (a.input || "").trim()) return { id: a.id };
        throw Error("Run ID already in use.");
      }
      const { checkout } = await import("./discover.ts");
      const def = await (await checkout(a.root, a.revision)).definition(a.path);
      r = begin(a, def, randomUUID());
      fresh = true;
    } else {
      r = current(a.root, a.workspace, a.id);
      const wasRunning = r.status === "running";
      action(r, a, by);
      if (a.action === "stop") {
        db().save(r);
        if (r.post && r.message) withdraw(r.post, r.message);
        if (r.post) notice(r, `Pipeline stopped · ${r.name}`);
        if (wasRunning && r.post && state.sessions[r.post]?.busy) {
          const outcome = await stop(r.post);
          if (outcome?.error) return { id: r.id, warning: `Run stopped. Thread still active · ${outcome.error}` };
        }
        return { id: r.id };
      }
      if (a.action === "retry" && !r.post) {
        fresh = true;
        r.lid = randomUUID();
      }
    }
    if (r.status === "running") {
      agent(r);
      if (!fresh) {
        requirePlan(r);
        r.message = randomUUID();
      }
      r.turnRequested = new Date().toISOString();
    }
    db().save(r);
    if (r.status !== "running") {
      notice(r, r.status === "waiting" ? `Approval needed · ${pendingGate(r).name}` : `Pipeline ${r.status} · ${r.name}`);
      return { id: r.id };
    }
    const version = r.version;
    try {
      let outcome: Reply;
      if (fresh) {
        const def = r.definition;
        const prompt = [`Run ${r.name}`, r.input].filter(Boolean).join("\n\n");
        const note = [`Agentbook pipeline · ${r.path} @ ${r.revision}`, def.team[0].instructions, instruction(r)].join("\n\n");
        if (prompt.length > 12000 || note.length > 16000) throw Error("The prompt exceeds the Agentbook message limit.");
        outcome = await start({ agent: r.agent, root: r.root, lid: r.lid, worktree: false, mode: "plan", visibility: "private", prompt, note, model: def.model || undefined });
      } else {
        const decisions = r.visits.at(-2)?.decisions || [];
        const text = a.action === "retry" ? `Retry ${r.stage}` : `Approved · ${decisions.map((d) => `${d.gate} — ${d.answer}`).join("\n")}`;
        if (text.length > 12000) throw Error("The answers exceed the Agentbook message limit.");
        outcome = await deliver({ post: r.post, text, note: instruction(r), queue: true }, {
          mid: r.message, valid: () => db().get(r.id)?.version === version,
        });
      }
      if (outcome?.error) throw Error(outcome.error);
      const latest = db().get(r.id);
      if (fresh && latest?.status === "stopped" && assigned(latest)?.busy) await stop(latest.post);
    } catch (e) {
      // A delayed launch response must never undo a step already reported.
      const pending = db().get(r.id);
      if (pending?.status === "running" && pending.version === version) saveFailure(pending, e.message);
    }
    return { id: r.id };
  }

  function step(post: string, b: Step) {
    const r = typeof b.run === "string" && db().get(b.run);
    if (!r || assigned(r)?.id !== post) throw Error("No matching step for the current thread.");
    const s = requirePlan(r);
    // Even if the prior turn guesses the next version it cannot report on
    // an approved or retried step before receiving the new instruction.
    if (r.message && (!(Date.parse(s.turn_started) >= Date.parse(r.turnRequested)) ||
        state.outbox.some((o) => o.post === post && o.mid === r.message && !o.delivered)))
      throw Error("The next step is still queued. End your turn.");
    report(r, b);
    db().save(r);
    if (r.status !== "running") notice(r, r.status === "waiting" ? `Approval needed · ${pendingGate(r).name}` : `Pipeline ${r.status} · ${r.name}`);
    return { instruction: instruction(r) };
  }

  function reconcile() {
    for (const { root, workspace, id } of db().active()) current(root, workspace, id);
  }

  return { read, command, step, reconcile };
}
