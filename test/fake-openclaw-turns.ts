// Turns that take a while, for the stand-in OpenClaw gateway (fake-openclaw-gateway.ts's `plays`): a session works
// (hasActiveRun) as its agent does something, and says so, and rests after that, as 2026.9.4's do. (Without it, a message
// is answered in the moment it's sent: fake-openclaw-state.ts.) Its agent plays a round of a goal as fake-step.ts's
// FAKE_GOAL says, or lingers until <dir>/<release> is there, or looks around and says that it's done.
//
// What's sent to one at work goes into its turn (queueMode steer), without a turn of its own. A command left running is a
// task of the gateway's; as it ends, OpenClaw wakes its agent and has it say nothing, which leaves nothing in the history.
// A turn that fails says so in the history in its agent's words, and why on its session; one that's stopped leaves its
// session "killed".
// Nothing here knows of agentbook's connection: a turn goes on while agentbook is away.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { OcMessage, OcSession, OcState, Params } from "./fake-openclaw-state.ts";
import { goalRound } from "./fake-step.ts";

interface Task {
  id: string;
  kind: "exec";
  status: "running" | "completed";
  title: string;
  sessionKey: string;
  sourceId: string;
  startedAt: number;
}
interface Turn {
  cut: boolean;
  stop?: () => void;
}
const GOES = /^(Your goal:|\[Goal check|\[News for your goal)/;

export function createTurns({ dir, broadcast, tell, run }: { dir: string; broadcast: (event: string, payload: unknown) => void; tell: (key: string, from: number) => void; run: (key: string, tool: string, args: object) => Promise<unknown> }) {
  const file = path.join(dir, "state.json");
  const turns = new Map<string, Turn>();
  const tasks: Task[] = [];
  // What agentbook's tools answered its agents.
  const called: { key: string; tool: string; result: unknown }[] = [];
  let names = 0;

  function edit<T>(f: (s: OcState) => T): T {
    const s: OcState = JSON.parse(fs.readFileSync(file, "utf8"));
    const r = f(s);
    fs.writeFileSync(`${file}.t`, JSON.stringify(s, null, 1));
    fs.renameSync(`${file}.t`, file);
    return r;
  }
  function row(key: string, more: Partial<OcSession>): void {
    edit((s) => Object.assign(s.sessions.find((x) => x.key === key)!, { updatedAt: Date.now(), ...more }));
    broadcast("sessions.changed", { reason: "run" });
  }
  function add(key: string, m: Omit<OcMessage, "timestamp">): void {
    const n = edit((s) => s.sessions.find((x) => x.key === key)!.messages.push({ ...m, timestamp: Date.now(), __openclaw: { id: crypto.randomUUID() } } as OcMessage));
    tell(key, n - 1);
  }
  const text = (t: string) => [{ type: "text", text: t }];
  const says = (key: string, t: string) => add(key, { role: "assistant", content: text(t), usage: { input: 1000, output: 100, cacheRead: 5000 } });
  async function uses(key: string, name: string, args: Record<string, unknown>, does: string | (() => Promise<string>)): Promise<void> {
    const id = `call_${crypto.randomUUID().slice(0, 8)}`;
    add(key, { role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] });
    add(key, { role: "toolResult", toolCallId: id, toolName: name, content: text(typeof does === "string" ? does : await does()), isError: false });
  }
  // Whether it's stopped within so long.
  const stopped = (t: Turn, ms: number) =>
    new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      t.stop = () => (clearTimeout(timer), resolve(true));
      if (t.cut) t.stop();
    });

  async function round(key: string, t: Turn): Promise<void> {
    const r = goalRound();
    if (r.end === "usage") throw new Error(r.why || "Quota reached.");
    const how = r.end === "done" ? "met" : r.end ? "blocked" : "not met";
    const line = r.why ? `\n\nGoal ${how}: ${r.why}` : "";
    if (r.leaves) {
      const sourceId = `sharp-valley-${++names}`;
      const task: Task = { id: crypto.randomUUID(), kind: "exec", status: "running", title: "CLI command", sessionKey: key, sourceId, startedAt: Date.now() };
      tasks.push(task);
      await uses(key, "exec", { command: "npm run build", yieldMs: 1000 }, `Command still running (session ${sourceId}, pid 4242). Use process (list/poll/log/write/kill/clear/remove) for follow-up.`);
      says(key, `Started the build in the background.${line}`);
      void (async () => {
        while (!fs.existsSync(path.join(dir, r.leaves!))) await new Promise((x) => setTimeout(x, 100));
        task.status = "completed";
        broadcast("task", { taskId: task.id, status: "completed" });
        begin(key, async (woken) => void (await stopped(woken, 300)));
      })();
      return;
    }
    if (!r.talks) await (r.looks ? uses(key, "exec", { command: "ls" }, "README.md") : uses(key, "edit", { path: "README.md", oldText: "before", newText: "after" }, "Edited README.md."));
    if (r.call) {
      const [tool, args] = r.call;
      await uses(key, tool, args as Record<string, unknown>, async () => {
        const result = await run(key, tool, args).catch((e) => ({ error: e.message }));
        called.push({ key, tool, result });
        return JSON.stringify(result);
      });
    }
    if (!(await stopped(t, r.ms || 100))) says(key, `${r.say || "Went on."}${line}`);
  }
  async function other(key: string, message: string, t: Turn): Promise<void> {
    const release = /^linger/.test(message) && (/until (\S+)/.exec(message)?.[1] || "release");
    while (release && !fs.existsSync(path.join(dir, release))) if (await stopped(t, 100)) return;
    if (!release) await uses(key, "exec", { command: "ls" }, "README.md");
    if (!(await stopped(t, 100))) says(key, `Done: ${message}`);
  }
  function begin(key: string, does: (t: Turn) => Promise<void>): void {
    const t: Turn = { cut: false };
    turns.set(key, t);
    row(key, { hasActiveRun: true, status: "running" });
    void (async () => {
      let failed: string | null = null;
      try {
        // As long as a model takes, at the least: what a turn did is told from the one before by when.
        if (!(await stopped(t, 25))) await does(t);
      } catch (e) {
        failed = e.message;
        add(key, { role: "assistant", content: text("The agent run failed before producing a reply."), stopReason: "error", usage: { input: 0, output: 0 } });
      }
      turns.delete(key);
      row(key, { hasActiveRun: false, status: t.cut ? "killed" : failed ? "failed" : "done", ...(failed ? { lastRunError: failed } : {}) });
    })();
  }
  function takes(key: string, message: string): void {
    add(key, { role: "user", content: message });
    if (turns.has(key)) return; // it hears that in the turn it's in
    begin(key, (t) => (GOES.test(message) ? round(key, t) : other(key, message, t)));
  }

  return {
    called,
    // What it answers a method with, or undefined for one that isn't about a turn.
    answer(method: string, p: Params & { displayName?: string }): object | undefined {
      const now = Date.now();
      switch (method) {
        case "sessions.create": {
          const key = `agent:${p.agentId}:${p.key}`;
          const sessionId = crypto.randomUUID();
          edit((s) => s.sessions.push({ key, sessionId, agentId: p.agentId, createdAt: now, updatedAt: now, hasActiveRun: false, ...(p.displayName ? { displayName: p.displayName } : {}), messages: [] }));
          takes(key, p.message!);
          return { ok: true, key, sessionId, runStarted: true, runId: crypto.randomUUID() };
        }
        case "chat.send":
          takes(p.sessionKey!, p.message!);
          return { runId: crypto.randomUUID(), status: "started" };
        case "sessions.abort": {
          const t = turns.get(p.key!);
          if (t) t.cut = true;
          t?.stop?.();
          return { ok: true, aborted: !!t };
        }
        case "tasks.list":
          return { tasks: tasks.filter((x) => x.sessionKey === p.sessionKey && x.status === "running") };
        default:
          return undefined;
      }
    },
  };
}
