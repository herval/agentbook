// A Claude Code session with a goal, for the tests that have one (goals.ts, goal-loop.ts, goal-fallbacks.ts): what its real
// hooks send, and what Claude Code 2.1.358 writes in its transcript of `/goal` and of its check after each round. The
// `claude` that agentbook calls is fake-claude.ts; the test says what the session does.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { goalAsk } from "../plugin/shared/goals.ts";
import type { Json } from "./harness-types.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export async function until<T>(f: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms = 15e3): Promise<T | null> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) {
    const x = await f();
    if (x) return x;
  }
  return null;
}

// `env`: what agentbook has. `home`: its folder, which Claude Code's is in; `fake`: FAKE_CLAUDE_DIR; `project`: where the
// sessions work; `root`: the plugin whose hooks they run.
export function claudeGoals({ env, home, fake, project, root }: { env: NodeJS.ProcessEnv; home: string; fake: string; project: string; root: string }) {
  // (Its hooks finish, however busy the machine: a test checks what they say.)
  env = { AGENTBOOK_API_MS: "30000", ...env };
  const projects = path.join(home, "claude", "projects", "-app");
  fs.mkdirSync(projects, { recursive: true });
  const now = () => new Date().toISOString();
  const calls = (): Json[] => {
    try {
      return fs.readFileSync(path.join(fake, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    } catch {
      return [];
    }
  };
  // The times a session was taken up again, each with what it was told as its first argument.
  const resumes = (id: string): Json[] => calls().filter((x) => x.args.includes("--resume") && !x.args.includes("--fork-session") && x.args.includes(id));

  let pids = 7000;
  // One in the background, as its hooks and its transcript have it.
  function session(id: string, started: Json = {}) {
    let pid = ++pids;
    const file = path.join(projects, `${id}.jsonl`);
    const job = path.join(home, "claude", "jobs", id.slice(0, 8));
    const write = (e: object) => fs.appendFileSync(file, JSON.stringify({ uuid: crypto.randomUUID(), timestamp: now(), sessionId: id, cwd: project, entrypoint: "cli", version: "2.1.358", ...e }) + "\n");
    const hook = (event: string, o: object = {}): Json => {
      const r = spawnSync(process.execPath, [path.join(root, "hooks", "hook.ts"), event], { input: JSON.stringify({ session_id: id, transcript_path: file, cwd: project, ...o }), env: { ...env, ...started, AGENTBOOK_PID: String(pid), CLAUDE_JOB_DIR: job }, encoding: "utf8", timeout: 20000 });
      try {
        return JSON.parse(r.stdout);
      } catch {
        return { text: r.stdout, err: r.stderr };
      }
    };
    const listed = (status: "busy" | "idle") => {
      const at = path.join(fake, "agents.json");
      const list = JSON.parse(fs.readFileSync(at, "utf8"));
      const me = list.find((x: Json) => x.sessionId === id);
      if (me) Object.assign(me, { status, state: status === "busy" ? "working" : "idle" });
      fs.writeFileSync(`${at}.t`, JSON.stringify(list));
      fs.renameSync(`${at}.t`, at);
    };
    let goal = "";
    let rounds = 0;
    const s = {
      id, file, write, hook, listed,
      // What its Stop hook answered last.
      stop: {} as Json,
      proc: () => `${os.hostname().split(".")[0]}-${pid}`,
      // It says something, as its closing words of a round.
      says: (text: string) => write({ type: "assistant", message: { id: crypto.randomUUID(), role: "assistant", model: "claude-opus-5-6", stop_reason: "end_turn", content: [{ type: "text", text }] } }),
      runs: (command: string) => {
        const tid = `toolu_${crypto.randomUUID().slice(0, 8)}`;
        write({ type: "assistant", message: { id: crypto.randomUUID(), role: "assistant", model: "claude-opus-5-6", stop_reason: "tool_use", content: [{ type: "tool_use", id: tid, name: "Bash", input: { command } }] } });
        write({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: tid, content: "ok" }] } });
      },
      prompt(text: string) {
        listed("busy");
        const set = goalAsk(text);
        write({ type: "user", message: { role: "user", content: set ? `<command-message>goal</command-message>\n<command-name>/goal</command-name>\n<command-args>${text.replace(/^\/goal ?/, "")}</command-args>` : text } });
        if (set?.do === "set") {
          [goal, rounds] = [set.text, 0];
          write({ type: "attachment", attachment: { type: "goal_status", met: false, sentinel: true, condition: goal } });
        }
        return hook("UserPromptSubmit", { prompt: text });
      },
      // A new process of it: agentbook resumed it.
      again() {
        pid = ++pids;
        hook("SessionStart", { source: "resume" });
      },
      // Ends a round: what its Stop hook answers, and then what Claude Code's check says, as its transcript has it.
      round(text: string, why: string, { met = false, unfinished = false }: { met?: boolean; unfinished?: boolean } = {}): string | null {
        s.says(text);
        rounds++;
        const r = (s.stop = hook("Stop", { stop_hook_active: rounds > 1, last_assistant_message: text }));
        const held = r.continue === false ? String(r.stopReason) : null;
        if (!met) write({ type: "user", isMeta: true, message: { role: "user", content: `Stop hook feedback:\n[${goal}]: ${why}` } });
        write({ type: "attachment", attachment: { type: "goal_status", met, condition: goal, reason: why, ...(met ? { iterations: rounds, durationMs: 61000, tokens: 41200, ...(unfinished ? { unfinished } : {}) } : {}) } });
        write({ type: "system", subtype: "stop_hook_summary", hookCount: 1, hookErrors: [], preventedContinuation: !!held });
        if (held || met) s.over();
        return held;
      },
      // A fork goes on with the goal of the conversation it's a copy of.
      copied: (its: string) => void (goal = its),
      // One that's in its transcript before anything read it.
      unread(why: string) {
        rounds++;
        write({ type: "attachment", attachment: { type: "goal_status", met: false, condition: goal, reason: why } });
      },
      over() {
        write({ type: "system", subtype: "turn_duration", durationMs: 61000 });
        listed("idle");
      },
      // Ends a turn of a session that has no goal.
      ends(text: string) {
        s.says(text);
        hook("Stop", { stop_hook_active: false, last_assistant_message: text });
        s.over();
      },
      // An error ends its turn, whichever round it was in.
      fails(error: string, said: string) {
        hook("StopFailure", { error, last_assistant_message: said });
        listed("idle");
      },
      // What it leaves running as its turn ends, as Claude Code saves that of a session in the background.
      leaves(...fan: { id: string; kind: string; label: string }[]) {
        fs.mkdirSync(job, { recursive: true });
        fs.writeFileSync(path.join(job, "state.json"), JSON.stringify({ state: "working", tempo: "idle", respawnFlags: [], sessionId: id, inFlight: { tasks: fan.length, queued: 0, kinds: fan.map(() => "local_bash") }, fan: fan.map((x) => ({ ...x, startedAt: Date.now() - 60e3 })) }));
      },
    };
    return s;
  }

  // Starts one by `start`, and runs what Claude Code runs as it starts. `words`: of its prompt, which tells it from others.
  // (`id`: its first 8 letters are its own, as `claude --bg` names it by those.)
  async function launch(id: string, start: () => Promise<Json>, words: string): Promise<{ s: ReturnType<typeof session>; call: Json; made: Json }> {
    fs.writeFileSync(path.join(fake, "next.txt"), id);
    const making = start();
    const call = (await until(() => calls().find((c) => c.args.includes("--bg") && !c.args.includes("--resume") && c.args[0].includes(words)))) as Json;
    const s = session(id, Object.fromEntries(Object.entries(call?.env || {}).filter(([k, v]) => /^AGENTBOOK_L/.test(k) && v)));
    s.hook("SessionStart", { source: "startup" });
    s.prompt(call?.args[0] || words);
    return { s, call, made: await making };
  }
  return { session, launch, calls, resumes };
}
export type ClaudeGoal = ReturnType<ReturnType<typeof claudeGoals>["session"]>;
