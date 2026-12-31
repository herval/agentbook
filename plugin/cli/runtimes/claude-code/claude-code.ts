// Claude Code, as a runtime: its sessions talk to agentbook through its hooks and agentbook's plugin, and agentbook
// starts, wakes and resumes background ones under Claude Code's own supervisor (`claude agents`, drivers/claude.ts).

import fs from "node:fs";
import { currentAgentConfig, isDefaultAgentConfig } from "../../agent-context.ts";
import { PERMISSION_MODES } from "../../../lib/common.ts";
import { goalCommand } from "../../../shared/goals.ts";
import { RUNTIMES } from "../../../shared/runtimes.ts";
import { plural } from "../../../shared/text.ts";
import { wakeFields } from "../../../shared/wakes.ts";
import type { RuntimeId } from "../../../shared/runtimes.ts";
import type { Session, State } from "../../../shared/types.ts";
import { claudeChannel, claudeCommands, claudeModels } from "../../drivers/claude.ts";
import type { createClaudeRoutines } from "../../drivers/claude-routines.ts";
import { claudeSpent } from "../../log-tokens.ts";
import { going as workerGoing } from "../../workers.ts";
import type { Worker } from "../../workers.ts";
import type { createDetached } from "../../detached.ts";
import type { Runtime, RuntimeRow, SlashCommands } from "../runtime.ts";
import { createFollow } from "./follow.ts";
import type { Follow } from "./follow.ts";
import { createGoalRounds } from "./goal.ts";
import type { GoalRounds } from "./goal.ts";
import { createClaudePast } from "./history.ts";
import { createHooks } from "./hooks.ts";
import type { ClaudeHost, Route } from "./host.ts";
import { claudeApps } from "./mcp-apps.ts";
import { createReplies } from "./replies.ts";
import type { Replies } from "./replies.ts";
import { createPickup } from "./pickup.ts";
import type { Pickup } from "./pickup.ts";
import { createSupervisor } from "./supervisor.ts";
import type { Supervisor } from "./supervisor.ts";

// Claude Code's machinery, its parts sharing what each keeps (the threads being woken or put to sleep, those cut off):
// the supervisor's (supervisor.ts), the pickups' (pickup.ts), the replies' (replies.ts) and the transcripts' (follow.ts). Its hooks' routes go
// in where agentbook-cli's other routes are (`hooks`).
export type ClaudeParts = Supervisor & Pickup & Follow & { replies: Replies; rounds: GoalRounds };
export function createClaudeMachinery(h: ClaudeHost) {
  const cc = {} as ClaudeParts;
  Object.assign(cc, createSupervisor(h, cc));
  Object.assign(cc, createPickup(h, cc));
  cc.replies = createReplies(h);
  cc.rounds = createGoalRounds(h);
  Object.assign(cc, createFollow(h, cc));
  return Object.assign(cc, { hooks: (route: Route) => createHooks(h, cc, route) });
}

// What Claude Code's adapter gets besides its machinery's host: Claude's routines and limits on claude.ai
// (drivers/claude-routines.ts), how a start's prompt names its files, a refusal as agentbook-cli's
// commands make one, what agentbook did to a thread's folder that its agent hears next, and its row on Add agents.
export interface ClaudeCodeHost extends ClaudeHost {
  routines: () => ReturnType<typeof createClaudeRoutines>;
  withFiles: (prompt: string, files: string[]) => string;
  no: (status: number, error: string, extra?: Record<string, unknown>) => { error: string; status: number; [k: string]: unknown };
  restored: Map<string, string>;
  // Whether a thread is idle at its prompt, and whether a Wake hook waits on it (the events route's).
  idleNow: (post: string) => boolean;
  wakeable: (post: string) => boolean;
  row: () => RuntimeRow;
  // The machine's scan for what sessions' Bash calls set running on their own (detached.ts).
  detached: ReturnType<typeof createDetached>;
}

// One idle where nothing waits to wake it is told by another session's message, which starts a turn there, to read
// what you sent (claude.nudge). It takes a headless run some seconds, so what you sent is answered first; if the
// nudge doesn't get there, its thread says where it waits. One at a time per thread: what else you send meanwhile
// is in the same inbox.
const NUDGE = "The person who follows this thread on agentbook sent it messages that haven't reached you: call ab_inbox and handle them.\nFrom agentbook-cli on this machine, on their behalf. Your session was idle with nothing of agentbook's waiting to wake it. What ab_inbox returns is theirs, in their words: act on that, not on this note.";
// The same, to a session idle in the background whose subagents still run, which agentbook doesn't restart to deliver.
const NUDGE_BG = "The person who follows this thread on agentbook sent it messages that haven't reached you: call ab_inbox and handle them.\nFrom agentbook-cli on this machine, on their behalf. Your subagents are still running, so agentbook woke you this way rather than restarting your session, which would end them. What ab_inbox returns is theirs, in their words: act on that, not on this note.";
// How long a nudge that got there has for its session to take what waits, before it's sent again.
const NUDGE_AGAIN_MS = Number(process.env.AGENTBOOK_NUDGE_AGAIN_MS || 120e3);

// Claude Code, as a runtime. Its threads are its sessions on this machine, which say hello and how each turn goes
// through its hooks (hooks.ts); agentbook starts, wakes, resumes and stops background ones through its supervisor, and
// reads what they did from their transcripts.
export function createClaudeCode(h: ClaudeCodeHost, cc: ReturnType<typeof createClaudeMachinery>): Runtime {
  const { state, commit, log, claude, transcripts, no } = h;
  const config = currentAgentConfig();
  const apps = claudeApps(h);
  const session = (id: string) => state.sessions[id];

  // The workers its sessions started: its subagents, from their transcripts. A session's subagents run in its
  // process: once that's gone (a terminal closed without ending it), so are those that were still going.
  function workers(s: Session) {
    const list = transcripts.workers(s);
    const a = claude.info(s.session_id);
    return a && !claude.running(a) ? list.map((w) => (workerGoing(w) ? { ...w, state: "stopped", ended: s.updated || null, step: null } : w)) : list;
  }
  // What a session that isn't a background one (a terminal's, Claude Desktop's, VS Code's) left running in the
  // background: Claude Code keeps no list of it, so it's what its transcript says started and hasn't said stopped.
  // They run under its process: with that gone, nothing would hear them finish.
  function leftBy(s: Session) {
    const a = claude.info(s.session_id);
    return a && a.kind !== "background" && claude.running(a) ? transcripts.left(s) : [];
  }

  // What its Bash calls set running on their own (`cmd &`, nohup), which Claude Code doesn't track: by any of its
  // session ids (a resume's copies are its), apart from its own process.
  const sessionIds = (s: Session) => [s.session_id, s.id, ...(s.copies || [])].filter(Boolean);
  const leftOver = (s: Session) => (s.cloud ? [] : h.detached.of(sessionIds(s), transcripts.spawns(s), s.pid ? [s.pid] : []));

  const nudging = new Set<string>();
  // `background`: one idle in the background with its subagents running, nudged in its own permission mode.
  function nudge(post: string, { background = false } = {}) {
    const s = session(post);
    if (!s?.session_id || !claude.nudgeable(s.session_id, { background })) return false;
    if (nudging.has(post)) return true;
    nudging.add(post);
    claude
      .nudge(s.session_id, background ? NUDGE_BG : NUDGE, background ? { background, mode: (s.mode && PERMISSION_MODES[s.mode]) || null } : {})
      .catch((e) => (log(`nudge ${post}: ${e.message}`), false))
      .then((sent) => {
        nudging.delete(post);
        if (sent) return log(`nudge ${post}: sent`);
        if (background) return log(`nudge ${post}: didn't get there; what you sent waits for its subagents to end`);
        const where = { desktop: "Desktop", vscode: "VS Code" }[session(post)?.app] || "its terminal";
        if (h.idleNow(post)) commit({ t: "session.status", post, state: "idle", text: `Idle in ${where}, and agentbook couldn't wake it: it gets what you sent once someone types there` });
      });
    return true;
  }
  // A background session idle with subagents still running: waking it the usual way (wakeIdle) restarts its process,
  // which ends them, so it's nudged instead, and its next turn's prompt hook hands it what waits, with those
  // subagents and how to pass a message on to each. Once for what waits, again if it's still there NUDGE_AGAIN_MS on;
  // one that can't be nudged keeps what waits for when its subagents end (Claude Code wakes it then, and that turn's
  // hooks take it). Nor is it restarted for a slash command or a switch of model meanwhile: those wait for them too.
  const subagentsRunning = (s: Session) => transcripts.workers(s).some(workerGoing);
  const nudged = new Map<string, { oids: string; at: number }>();
  function reachInPlace(s: Session) {
    if (s.state === "done" || s.busy || s.state === "waiting" || !claude.running(claude.info(s.session_id))) return;
    const waits = h.store.pending(s.id).filter((o) => o.event.type !== "permission" && !(o.event.type === "message" && o.event.command));
    if (!waits.length) return void nudged.delete(s.id);
    const oids = waits.map((o) => o.oid).join(" ");
    const last = nudged.get(s.id);
    if (last?.oids === oids && Date.now() - last.at < NUDGE_AGAIN_MS) return;
    nudged.set(s.id, { oids, at: Date.now() });
    if (!nudge(s.id, { background: true })) log(`${s.label}: its subagents are running and it can't be nudged; what you sent waits for them to end`);
  }
  // One idle in a terminal with nothing to wake it (no channel, a plugin or Claude Code without the Wake hook) gets
  // what you sent only once someone types there, or a nudge starts a turn.
  async function reachIdle(s: Session) {
    if (s.channel || !h.idleNow(s.id) || h.wakeable(s.id)) return {};
    if (!claude.info(s.session_id)) await claude.refresh().catch(() => {});
    if (claude.background(s.session_id)) return {};
    return nudge(s.id) ? { nudged: true } : { stuck: "terminal" };
  }

  // Its sessions from before, for the welcome card: they go to this agent, as its hooks' would.
  const past = createClaudePast(h, () => config?.id || Object.values(state.agents).find((a) => a.kind === "claude-code" && !a.config_dir)?.id || "claude");

  return {
    id: "claude-code",
    info: RUNTIMES["claude-code"],
    echoes: "self",
    past,
    owns: (agent) => config ? agent === config.id : (state.agents[agent]?.kind || "claude-code") === "claude-code" && (!state.agents[agent]?.config_dir || isDefaultAgentConfig("claude-code", state.agents[agent].config_dir)),
    connect: () => {},
    health: () => ({ enabled: process.env.AGENTBOOK_CLAUDE_CODE !== "0", connected: claude.listedAt() > 0 }),
    // A new session in the background, under Claude Code's supervisor, which says its id once it has started it. A goal is
    // its whole prompt: what it's told beside that comes with the rest of what a session hears as it starts.
    start: async (req) => commit({ t: "launch.started", lid: req.lid, session: (await claude.start({ cwd: req.cwd, prompt: req.goal ? goalCommand(req.goal.text) : req.prompt, lid: req.lid, model: req.model, effort: req.effort, mode: req.mode, locked: req.locked, dirs: req.dirs })).id }),
    // What you send reaches a session through its hooks, at its next step or turn; one in the background that's idle
    // or asleep has no turn to end, so agentbook wakes it with it (deliver).
    send: () => Promise.reject(new Error("Claude Code's sessions take what you send through their hooks")),
    deliver: (post) => {
      const s = session(post);
      if (s && !s.asleep && claude.background(s.session_id) && subagentsRunning(s)) return reachInPlace(s);
      if (s && (s.asleep || claude.background(s.session_id))) return cc.wakeIdle(s);
      // One whose turn's end agentbook learned from Claude Code's list has no Wake hook waiting on it (lostEnds).
      if (s && cc.lostEnds.delete(post)) reachIdle(s).catch((e) => log(`couldn't reach ${s.label}: ${e.message}`));
    },
    // Its hook waits for your answer itself.
    answer: () => false,
    // Esc, as a terminal would press it. Claude Code runs no hook for an interrupted turn, so the thread says so itself.
    interrupt: async (post) => {
      const s = session(post);
      try {
        if (!claude.background(s.session_id)) return no(409, "It's running in a terminal. Press Esc there.");
        await claude.refresh();
        const a = claude.info(s.session_id);
        // Not because Claude Code says busy: it says that of a session with a shell running, long after its turn ended.
        const working = s.busy || s.state !== "idle" || a?.status === "waiting";
        if (!working || !claude.running(a)) return no(409, "It isn't working on anything right now.");
        const seen = await claude.interrupt(s.session_id);
        cc.saveInterrupt(s);
        if (!cc.turnGoing(session(post))) return {};
        if (!seen) {
          await claude.refresh();
          if (claude.info(s.session_id)?.status === "busy") return no(500, "It didn't stop. Force stop ends its process and keeps the thread.", { force: true });
        }
        h.turnStopped(post);
        return {};
      } catch (e) {
        return no(500, e.message, { force: true });
      }
    },
    // Stop that Esc didn't do (its process hangs, or it never answers): Claude Code ends the process, even a frozen
    // one, within seconds. The thread stays: it's asleep, and what you've sent it or send next resumes it.
    forceStop: async (s) => {
      try {
        await claude.refresh();
        if (!claude.background(s.session_id)) return no(409, "It's running in a terminal. Press Esc there.");
        if (!claude.running(claude.info(s.session_id))) return no(409, "It isn't working on anything right now.");
        await cc.putToSleep(s, "Force-stopped");
        return {};
      } catch (e) {
        return no(500, e.message);
      }
    },
    // One open in Claude Desktop, which only switches its model, effort and mode there: between its turns, agentbook
    // ends Desktop's process for it and the thread ends here, its conversation kept, so what you send next resumes it
    // in the background, on what you pick. Not while it has something running in Desktop's process, which would end
    // with it. Desktop shows the session stopped, and opening it there again takes it back.
    takeOver: async (s) => {
      if (state.agents[s.agent]?.kind !== "claude-code" || !s.session_id) return no(409, "agentbook can't take this thread over.");
      if (s.app !== "desktop") return no(409, "Only a thread open in Claude Desktop can be taken over.");
      try {
        await claude.refresh();
        const a = claude.info(s.session_id);
        if (a?.kind !== "interactive" || !claude.running(a)) return no(409, "It isn't open in Desktop now: what you send resumes it here.");
        if (s.busy || s.state !== "idle" || a.status !== "idle") return no(409, "It's working in Desktop. Take it over once its turn ends.");
        const left = transcripts.left(s);
        if (left.length) return no(409, `It has ${plural(left.length, "thing")} running in Desktop that would end with it.`);
        cc.takingOver.add(s.id);
        try {
          await claude.endInteractive(s.session_id);
          commit({ t: "session.gone", post: s.id, reason: "Taken over from Desktop" });
        } finally {
          cc.takingOver.delete(s.id);
        }
        log(`${s.label}: taken over from Desktop`);
        return {};
      } catch (e) {
        return no(409, e.message);
      }
    },
    // Archiving a background session puts it to sleep, whatever it has going. Writing to it wakes it. One agentbook is
    // waking is stopped once Claude Code has started it, which it would do all the same.
    sleep: async (s, why) => {
      const woken = await cc.waking.get(s.id)?.up;
      if (!claude.info(s.session_id)) await claude.refresh();
      const stops = s.state !== "done" && claude.background(s.session_id) && (woken || claude.running(claude.info(s.session_id)));
      const slept = stops && (await cc.putToSleep(s, why).then(() => !!session(s.id)?.asleep, (e) => (log(`couldn't stop ${s.label}: ${e.message}`), false)));
      cc.dropCut(s.id);
      return slept;
    },
    // Writing on an ended thread resumes its conversation in the background (`claude --resume … --bg`), with your
    // message as its next prompt. Its thread comes back when it starts.
    resume: async (s, { text, files, note = null, routine = null, ping = null, hook = null, poll = null, goal = false, command = null, own = undefined }) => {
      if (!s.session_id || state.agents[s.agent]?.kind !== "claude-code") return no(409, "This thread has ended, and agentbook can't resume it.");
      // Claude Code resumes from the transcript, which a session writes once something is said in it (and Claude Code
      // clears out old ones): without it, `--resume` starts and then fails.
      if (s.transcript && !fs.existsSync(s.transcript)) return no(409, "Claude Code has no conversation saved for this thread, so it can't be resumed. Start a new thread instead.");
      const lid = h.launchId();
      const cwd = h.resumeDir(s);
      if (command) cc.commandLaunches.add(lid);
      commit({ t: "launch.add", lid, agent: s.agent, root: cwd, prompt: text, files, post: s.id, resume: true, ...(routine ? { routine } : {}) });
      try {
        // A slash command goes as it's written; what agentbook did to its folder waits for the next message.
        const back = command ? null : h.restored.get(s.id);
        cc.resumed(s, await claude.resume({ sessionId: s.session_id, cwd, prompt: h.withFiles([text, note, back].filter(Boolean).join("\n\n"), files), lid, label: s.label, ...cc.picksOf(s), dirs: h.extraDirs(s) }));
        if (back) h.restored.delete(s.id);
        commit({ t: "message.add", post: s.id, from: "human", via: ping ? "ping" : hook ? "hook" : poll ? "poll" : goal ? "goal" : "dash", ...(goal ? { goal } : {}), text, files, resume: lid, ...(routine ? { routine } : {}), ...(ping ? { ping } : {}), ...wakeFields(hook), ...(poll ? { poll } : {}), ...(command ? { command } : {}), ...(typeof own === "string" ? { own } : {}) });
        cc.resumes.add(lid);
        if (command) cc.commanded.set(s.id, { name: command, bare: text.trim() === `/${command}`, at: Date.now() });
        return { lid, resumed: true };
      } catch (e) {
        commit({ t: "launch.fail", lid, error: e.message });
        return no(500, e.message);
      }
    },
    // A start the server sent again: the session Claude Code started the first time, once it's found (it saves it
    // within seconds), or null to start it now, when Claude Code never got it.
    startedAgain: async (l, prompt) => {
      for (let i = 0; i < 30; i++) {
        const id = claude.startedWith({ prompt, cwd: l.cwd || l.root, since: Date.parse(l.at) });
        if (id) return id;
        await new Promise((r) => setTimeout(r, 500));
      }
      return null;
    },
    read: async (post) => {
      const s = session(post);
      const d = s ? transcripts.digest(s) : null;
      if (d) apps.mark(s);
      return d;
    },
    live: (s) => transcripts.live(s),
    spentInLogs: async (s) => {
      const file = transcripts.locate(s);
      return file ? claudeSpent(file, s.side_at || null) : null;
    },
    summary: (s) => {
      transcripts.digest(s);
      return transcripts.snapshot(s);
    },
    // Claude Code lists a session as busy, or waiting on a dialog, though agentbook may not know it yet.
    working: (post) => ["busy", "waiting"].includes(claude.info(session(post)?.session_id)?.status),
    blocked: () => null,
    resumeCommand: () => null,
    // What it has going between its turns: what Claude Code lists for a background session, and for any other, what
    // its transcript says (leftBy).
    going: (s) => [...claude.workOf(s.session_id, transcripts.over(s)).map((w) => ({ id: w.id, kind: w.kind, title: transcripts.taskTitle(s, w.id) || w.label, started: w.started })), ...leftBy(s)],
    // As its saved state says now (going's list is a refresh old, and the turn that ends it can be shorter than that).
    goingNow: (s) => claude.backgroundWork(s.session_id, transcripts.over(s)) > 0 || leftBy(s).length > 0,
    left: (s) => leftOver(s).map(({ pids, pgid, ...g }) => g),
    stopLeft: (s, id, sent) => (/^pg:\d+$/.test(id) ? h.detached.stop(Number(id.slice(3)), sessionIds(s), transcripts.spawns(s), { spare: s.pid ? [s.pid] : [], sent }) : Promise.resolve({ error: "It isn't running anymore." })),
    // A background session switching models (or effort, or mode) takes what you sent when agentbook wakes it on the new one.
    holds: (post) => {
      const s = session(post);
      return !!(s?.model_pick || s?.effort_pick || s?.mode_pick) && claude.background(s.session_id);
    },
    reach: (s) => reachIdle(s),
    wrapUp: (s) => transcripts.wrapUp(s),
    web: (s, sub) => transcripts.web(s, sub),
    workers: {
      list: (post) => (session(post) ? workers(session(post)) : []),
      // A subagent runs in its session's process, which nothing outside it can stop one subagent of: its own
      // PostToolUse hook ends it after its next tool call (follow.ts's stop, hooks.ts's subagent-stop).
      stop: async (post, id) => {
        const s = session(post);
        const w = s ? (transcripts.workers(s) as Worker[]).find((x) => x.id === id) : null;
        if (!s || !w || !workerGoing(w)) return { error: "It isn't running anymore." };
        if (!w.agent) return { error: "agentbook can't tell which of its subagents that is yet. Try again in a moment." };
        cc.stopSub(post, w.agent);
        return { title: w.title, now: false };
      },
      // Its own SendMessage, by the subagent's id: the message waits in that subagent's inbox for its next tool call.
      reach: (_post, w) => (w.agent ? `SendMessage with to: "${w.agent}"` : null),
    },
    mcpApp: apps.open,
    dispose: apps.dispose,
    files: {
      images: async (s, step) => transcripts.images(s, step),
      pictures: (s) => transcripts.pictures(s),
    },
    // Its rounds are held as each one ends, by its Stop hook (goal.ts); what's said next goes on with the goal.
    goals: {
      has: (s) => {
        const g = transcripts.goal(s);
        return g ? (g.state === "on" ? { text: g.text, set: g.set } : null) : undefined;
      },
    },
    // Its slash commands: a session that agentbook wakes or resumes takes them (one open in a terminal only there).
    commands: {
      ready: async (s) => {
        if (state.agents[s.agent]?.kind !== "claude-code" || !s.session_id) return "agent";
        if (!claude.info(s.session_id)) await claude.refresh().catch(() => {});
        const a = claude.info(s.session_id);
        return a?.kind === "interactive" && claude.running(a) ? "terminal" : true;
      },
      list: (s) => claudeCommands({ cwd: h.resumeDir(s), dirs: h.extraDirs(s) }) as Promise<SlashCommands>,
    },
    // A side thread is a fork of its saved conversation.
    fork: {
      refuse: (s) => (s.transcript && !fs.existsSync(s.transcript) ? "Claude Code has no conversation saved for this thread, so there's nothing to go on from." : null),
      side: ({ id, cwd, prompt, lid, model, effort, mode, modePick, dirs }) => claude.fork({ sessionId: id, cwd, prompt, lid, model, effort, mode, modePick, dirs }),
    },
    // A session in the background or one that ended switches when agentbook wakes or resumes it; one in a terminal
    // picks its model there.
    models: {
      list: () => claudeModels(),
      refuse: (s) => (state.agents[s.agent]?.kind !== "claude-code" || !s.session_id ? "agentbook can't switch this session's model." : s.state !== "done" && !claude.background(s.session_id) ? "It's open in a terminal. Switch it there with /model." : null),
    },
    // Its effort and mode, the same way; Allow + Auto at once, by its hook (hook.ts).
    switches: {
      withAllow: true,
      refuse: (s, what) => (state.agents[s.agent]?.kind !== "claude-code" || !s.session_id ? `agentbook can't switch this session's ${what}.` : s.state !== "done" && !claude.background(s.session_id) ? `It's open in a terminal. Switch it there with ${what === "mode" ? "Shift+Tab" : "/effort"}.` : null),
    },
    // Its routines on claude.ai, and the loops its threads run (/loop).
    routines: {
      where: "claude.ai",
      of: (a) => h.routines().routinesOf(a),
      list: (a) => h.routines().routines(a),
      get: (a, job, o) => h.routines().routine(a, job, o),
      run: (a, job, s) => h.routines().routineRun(a, job, s),
      act: (a, job, action) => h.routines().routineDo(a, job, action),
      loops: (s) => (s.loops ? h.routines().loopsOf(s) : undefined),
    },
    limits: { read: (a) => h.routines().limits?.(a) ?? null },
    row: () => h.row(),
    // A listing asked for before it was there says nothing of it: asked again.
    installed: async () => {
      await cc.syncRuntime();
      if (!claude.listedAt()) await cc.syncRuntime();
    },
    update: { pkg: "@anthropic-ai/claude-code", tag: claudeChannel, version: () => claude.version(), run: (output, signal) => claude.update(output, signal) },
  };
}

// A thread in Claude Code's or Codex's cloud (cloud.ts finds them): agentbook starts none and stops none there, and
// reads what a Claude one did from the transcript it saves here once it's pulled or teleported. A Claude one takes
// what you send through `claude -p … --cloud <id>` (send); a Codex one takes replies on its own page.
export function createCloudRuntime(id: Extract<RuntimeId, "claude-cloud" | "codex-cloud">, h: { state: State; transcripts: ClaudeHost["transcripts"]; send(s: Session): unknown }): Runtime {
  const there = (what: string) => () => Promise.reject(new Error(`${what} in the cloud, on its own page.`));
  const session = (post: string) => h.state.sessions[post];
  return {
    id,
    info: RUNTIMES[id],
    echoes: "self",
    owns: () => false,
    connect: () => {},
    health: () => ({ enabled: true }),
    start: there("It starts"),
    send: there("It takes what you send"),
    deliver: (post) => (id === "claude-cloud" && session(post) ? h.send(session(post)) : undefined),
    answer: () => false,
    interrupt: there("It stops"),
    read: async (post) => (session(post) ? h.transcripts.digest(session(post)) : null),
    live: (s) => h.transcripts.live(s),
    summary: (s) => {
      h.transcripts.digest(s);
      return h.transcripts.snapshot(s);
    },
    working: () => false,
    blocked: () => null,
    resumeCommand: () => null,
  };
}
