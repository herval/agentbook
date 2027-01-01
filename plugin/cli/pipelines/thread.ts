// A pipeline's run as a thread: what it was started with, what each step handed over with its files, what its person
// decided and why it stopped. What a step's agent does stays in that step's own thread, started from this one.
//
// The run in this machine's database (storage/pipelines.ts) is the one that counts. `show` brings its thread up to it,
// whatever the thread says already: after each change, and for one this machine stopped in the middle of.
import { folderId } from "../../shared/hash.ts";
import type { Op } from "../../shared/ops.ts";
import type { PipelineFile, PipelineRecord as Run } from "../../shared/pipelines.ts";
import { NO_RESULT, PIPELINE_AGENT, courseOf, cut, pendingGate, RUN_ASKS, runAsks, runChoices, runMessage, runStage, sendBack, stepName, title } from "../../shared/pipelines.ts";
import { RUNTIMES } from "../../shared/runtimes.ts";
import { conversationOf } from "../../shared/store.ts";
import type { State } from "../../shared/types.ts";
import { pendingFields } from "./choices.ts";

type Services = {
  state: State;
  commit: (op: Op) => unknown;
  // A folder's repository and branch.
  where: (root: string) => { repo?: string; branch?: string };
  // The same file on another thread too: a file is on one.
  copy: (file: string, post: string) => string | null;
  // The bird's name every thread has.
  label: (key: string) => string;
};
export type RunThreads = ReturnType<typeof createRunThreads>;

export function createRunThreads({ state, commit, where, copy, label }: Services) {
  function open(r: Run) {
    const lid = `${r.id}-run`;
    commit({ t: "launch.add", lid, agent: PIPELINE_AGENT, root: r.root, prompt: r.input || r.name, ...(r.own !== undefined && { own: r.own }), visibility: "private" });
    const { repo, branch } = r.root ? where(r.root) : {};
    commit({
      t: "session.hello", proc: `${RUNTIMES.pipeline.procs[0]}:${r.id}`, session_id: r.thread, launch: lid, channel: true,
      agent: PIPELINE_AGENT, agent_name: RUNTIMES.pipeline.name, kind: RUNTIMES.pipeline.id, label: label(r.thread),
      cwd: r.root, root: r.root, repo, branch, started: r.started,
    });
  }

  // Everything said on it so far, each once: a message's id says which part of the run it is.
  function speak(r: Run) {
    const post = r.thread;
    const said = new Set(conversationOf(state, post).map((m) => m.id));
    const say = (from: "human" | "agent", text: string, id: string, files?: PipelineFile[]) => {
      if (said.has(id) || !(text || files?.length)) return;
      // `ext`: it's on record here, and nothing is left to send to anyone.
      commit({ t: "message.add", post, mid: id, ext: id, from, via: "dash", text, ...(r.own !== undefined && id === runMessage(r.id, "input") && { own: r.own }), ...(files?.length ? { files: files.map((f) => copy(f.id, post)).filter(Boolean) } : {}) });
    };
    if (r.input) say("human", r.input, runMessage(r.id, "input"));
    else if (!state.sessions[post].title) commit({ t: "session.post", post, title: r.automation ? title(r.automation) : r.name });
    r.visits.forEach((v, i) => {
      if (v.said) say("human", v.said, runMessage(r.id, "again", i));
      if (v.result && !runStage(r, v.stage).approval) say("agent", v.result, runMessage(r.id, "step", i), v.files);
      v.decisions.forEach((d, n) => say("human", d.answer, runMessage(r.id, "answer", i, n)));
      // Whoever sees the thread reads this. Why this machine ended a step goes with the run instead (courseOf), to its owner.
      if (v.error) say("agent", v.told ? v.error : NO_RESULT, runMessage(r.id, "failed", i), v.result ? undefined : v.files);
    });
  }

  // What its person picked since the question was asked, as an answer to that: they can answer beside the run's row too.
  function decided(r: Run, asked: string) {
    const v = r.visits.findLast((x) => x.decisions.length);
    const d = v?.decisions.at(-1);
    if (r.replacedBy || !d || d.at < asked) return { value: null };
    if (d.answers) return { value: d.answer, answers: d.answers };
    const value = d.rejected ? "Reject" : d.to ? sendBack(r, d.to) : (v.edge != null && runStage(r, v.stage).to[v.edge].when) || "Approve";
    return { value };
  }

  // The question at an approval, open for as long as the run waits there.
  function ask(r: Run) {
    const key = r.status === "waiting" ? runAsks(r) : "";
    const open = state.questions.filter((q) => q.post === r.thread && !q.answered && String(q.key).startsWith(RUN_ASKS));
    for (const q of open) if (q.key !== key) {
      const answer = decided(r, q.asked);
      commit({ t: "question.answer", qid: q.id, ...answer, by: answer.value ? "human" : "gone" });
    }
    if (!key) return;
    const fields = pendingFields(r);
    // Reissue an old route-only question once when a waiting run gains a form.
    if (open.some((q) => q.key === key && !!q.fields === !!fields)) return;
    const { name, prompt } = pendingGate(r);
    const asks = prompt.trim();
    const short = asks.length <= 200 && !asks.includes("\n");
    const choices = fields ? [] : runChoices(r);
    commit({
      t: "question.ask", post: r.thread, key, kind: fields ? "form" : choices.length > 2 ? "choice" : "approve", ...(fields ? { fields } : {}),
      title: short && asks ? asks : title(name), detail: short ? "" : cut(asks, 2000), options: choices.map(({ label }) => ({ label, detail: "" })),
    });
  }

  // Whether its thread stands as a run's status has it.
  function stands(id: string, status: Run["status"]) {
    const { busy, state: now, failed } = state.sessions[id];
    if (status === "running") return busy;
    return !busy && (status === "failed" ? !!failed : status === "waiting" ? now === "waiting" : !failed && now === "idle");
  }
  function stand(r: Run) {
    const post = r.thread;
    const be = (op: Partial<Extract<Op, { t: "session.status" }>>) => commit({ t: "session.status", post, ...op });
    if (!stands(post, r.status)) {
      if (r.status === "running") be({ state: "working", turn: "start", text: stepName(r) });
      else if (r.status === "waiting") be({ state: "waiting", turn: "end" });
      else if (r.status === "failed") be({ state: "idle", turn: "end", failed: "pipeline", text: cut(`${stepName(r)}: ${r.error}`, 400) });
      else be({ state: "idle", turn: "end", failed: null, text: r.replacedBy ? "Replaced" : r.status === "succeeded" ? "Completed" : r.status === "rejected" ? "Rejected" : "Stopped" });
    } else if (r.status === "running" && state.sessions[post].doing !== stepName(r)) be({ text: stepName(r) });
  }

  return {
    show(r: Run) {
      if (!r.thread) return;
      if (!state.sessions[r.thread]) open(r);
      // Kept off agentbook by its person, or not taken.
      if (!state.sessions[r.thread] || state.sessions[r.thread].off) return;
      const course = courseOf(r, folderId(r.root));
      if (JSON.stringify(state.sessions[r.thread].pipeline) !== JSON.stringify(course)) commit({ t: "session.pipeline", post: r.thread, pipeline: course });
      speak(r);
      ask(r);
      stand(r);
    },
    // Whether its thread can lack something of a run, as when this machine stopped in the middle of `show`: how it stands
    // comes last there. One that's over, and whose thread has gone from here since, has nothing more to say.
    behind({ id, version, status }: Pick<Run, "id" | "version" | "status">) {
      if (status === "running" || status === "waiting") return true;
      const s = state.sessions[id];
      return !!s && (s.pipeline?.version !== version || !stands(id, status));
    },
    // The thread a run's step is in now, for what its person writes on the run: none while it starts, or with none at work.
    at(post: string): { step?: string; to?: string } | null {
      const c = state.sessions[post]?.pipeline;
      if (!c || c.status !== "running") return null;
      const v = c.visits.at(-1);
      return { step: c.stages.find((s) => s.stage === c.stage)?.name, to: v?.post && state.sessions[v.post] ? v.post : undefined };
    },
  };
}
