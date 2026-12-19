// Hermes's routines: its cron jobs (`hermes cron`), the shape OpenClaw's have, for each Hermes agent (its home, or a
// profile's). Run now, Pause, Resume and Stop go through `hermes cron`, which writes them; agentbook only reads what
// Hermes keeps:
//
// - The jobs are <home>/cron/jobs.json ({ jobs: [...] }, or keyed by id): each its schedule ("cron" with a 5-field
//   expr, "interval" in minutes, or "once" at a time), prompt (or a script it runs with no agent), where its result
//   goes (`deliver`), and how its last run went.
// - Each fire is a row of <home>/cron/executions.db (claimed, running, then completed, failed, cancelled or missed).
// - A fire that ran the agent is a session in its state.db, source "cron", kept off the feed. Since its unified
//   runtime, Hermes names it local-<hash> and keeps which job and fire it was as its admission (session_admissions,
//   principal "cron-owner", request "cron:<job>:<execution>"); before, the session was cron_<job>_<YYYYmmdd_HHMMSS>.
// - `hermes cron run` runs the job then and there, as long as the run takes: it's left running on its own.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "../../../shared/storage/sqlite.ts";
import { failedRoutines } from "../../../shared/cron.ts";
import { short } from "../kit/steps.ts";
import type { Runtime } from "../runtime.ts";

type Row = Record<string, unknown> & { id?: number | string };
type Job = Record<string, any>;
interface Steps {
  steps: { id: string; kind: string; at: string; tool?: string; title?: string; text?: string; done?: string | null; error?: string | null }[];
  reply: { text: string; at: string } | null;
}

const isoOf = (v: unknown) => {
  if (v == null || v === "") return null;
  const t = typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
// As agentbook's routines say when they run (plugin/shared/routines.ts scheduleText).
function scheduleOf(s: Job | null | undefined, tz?: string | null) {
  if (!s) return null;
  if (s.kind === "cron") return { kind: "cron", expr: String(s.expr || ""), ...(tz ? { tz } : {}) };
  if (s.kind === "interval") return { kind: "every", everyMs: Number(s.minutes) * 60e3 };
  if (s.kind === "once") return { kind: "at", at: isoOf(s.run_at) };
  return null;
}
// Where a job's result goes: nowhere ("local", in Hermes only), back where it was made ("origin"), a channel
// ("telegram"), a chat on one ("telegram:<chat>"), a profile's Bot Chat or a Group Chat.
function deliveryOf(j: Job) {
  const d = String(j.deliver || "local");
  if (d === "local") return null;
  if (d === "origin") return { mode: "announce", channel: j.origin?.platform || "last", to: j.origin?.chat_name || null };
  const [channel, ...to] = d.split(":");
  return { mode: "announce", channel, to: to.join(":") || null };
}
// How a fire went, in the words OpenClaw's runs have.
const STATUS = { completed: "ok", failed: "error", cancelled: "skipped", missed: "skipped", claimed: "running", running: "running" };

export function hermesRoutines(o: {
  agent: string;
  home(): string;
  // Rows of its state.db (read-only), and a session's steps and last reply from its messages.
  all(sql: string, ...args: unknown[]): Row[];
  steps(session: string): Steps;
  // Whether a session is a thread: its runs are, but for those from before agentbook had them.
  thread(session: string): boolean;
  // `hermes`, as this agent runs it: its binary, its environment, and the --profile it needs.
  bin(): string;
  env(): NodeJS.ProcessEnv;
  args(): string[];
  log(line: string): void;
}): Runtime["routines"] & { jobOf(session: string): { id: string; name: string; prompt: string } | null } {
  const cronDir = () => path.join(o.home(), "cron");
  const refused = (status: number, message: string) => Object.assign(new Error(message), { status });

  // Read again only once jobs.json changes: the page asks for every agent's summary each time it's sent.
  let cache: { mtime: number; jobs: Job[] } | null = null;
  function jobs(): Job[] {
    const file = path.join(cronDir(), "jobs.json");
    let mtime: number;
    try {
      mtime = fs.statSync(file).mtimeMs;
    } catch {
      return [];
    }
    if (cache?.mtime === mtime) return cache.jobs;
    let list: Job[] = [];
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      const raw = Array.isArray(data) ? data : data?.jobs;
      list = (Array.isArray(raw) ? raw : raw && typeof raw === "object" ? Object.entries(raw).map(([id, j]) => ({ id, ...(j as Job) })) : []).filter((j) => j && typeof j === "object" && j.id);
    } catch (e) {
      o.log(`Hermes: couldn't read its cron jobs: ${e.message}`);
    }
    cache = { mtime, jobs: list };
    return list;
  }

  // Its fires, from executions.db: null when this Hermes has none.
  function fires<T = Row>(sql: string, ...args: unknown[]): T[] | null {
    const file = path.join(cronDir(), "executions.db");
    if (!fs.existsSync(file)) return null;
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      return db.prepare(sql).all(...(args as never[])) as T[];
    } catch (e) {
      o.log(`Hermes: couldn't read its cron runs: ${e.message}`);
      return null;
    } finally {
      db?.close();
    }
  }
  const live = () => new Map((fires<{ job_id: string; at: string }>("SELECT job_id, MAX(COALESCE(started_at, claimed_at)) AS at FROM executions WHERE status IN ('claimed', 'running') GROUP BY job_id") || []).map((r) => [r.job_id, r.at]));

  const nameOf = (j: Job) => String(j.name || short(j.prompt, 60) || j.id);
  function routineOf(j: Job, running: Map<string, string>) {
    const enabled = j.enabled !== false && j.state !== "completed";
    const status = j.last_status === "ok" ? "ok" : j.last_status === "cancelled" ? "skipped" : j.last_status ? "error" : null;
    return {
      id: String(j.id),
      agent: o.agent,
      name: nameOf(j),
      description: "",
      enabled,
      kind: j.no_agent ? "script" : "agentTurn",
      what: String((j.no_agent ? j.script : j.prompt) || j.script || ""),
      model: j.model || null,
      effort: j.reasoning_effort || null,
      schedule: scheduleOf(j.schedule, j.timezone),
      target: "isolated",
      delivery: deliveryOf(j),
      next: enabled ? isoOf(j.next_run_at) : null,
      running: isoOf(running.get(String(j.id))),
      last: isoOf(j.last_run_at),
      status,
      error: status === "error" ? short(String(j.last_error || j.last_delivery_error || j.last_failure?.detail || "It failed"), 500) : null,
      took: null,
      failing: Number(j.failure_streak) || 0,
      created: isoOf(j.created_at),
      place: j.workdir ? { cwds: [String(j.workdir)] } : null,
      acts: running.has(String(j.id)) ? ["run", "pause", "stop"] : ["run", "pause"],
    };
  }
  const mine = (agent: string) => agent === o.agent;
  const one = (job: string) => jobs().find((j) => String(j.id) === job) || null;

  // A job's fires that ran its agent, by fire: their sessions.
  function sessionsOf(job: string): Map<string, string> {
    const out = new Map<string, string>();
    const lo = `cron:${job}:`;
    for (const r of o.all("SELECT request_id, target_session_id FROM session_admissions WHERE principal_id = 'cron-owner' AND request_id >= ? AND request_id < ?", lo, `cron:${job};`)) {
      out.set(String(r.request_id).slice(lo.length), String(r.target_session_id));
    }
    return out;
  }
  const hasAdmissions = () => o.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_admissions'").length > 0;
  const legacy = (job: string) => o.all("SELECT id, started_at, ended_at, end_reason FROM sessions WHERE source = 'cron' AND id LIKE ? ESCAPE '\\' ORDER BY started_at DESC", `cron\\_${job.replace(/[\\%_]/g, "\\$&")}\\_%`);
  const lastSaid = (session: string) => {
    const m = o.all("SELECT content FROM messages WHERE session_id = ? AND active = 1 AND role = 'assistant' AND content IS NOT NULL AND content != '' ORDER BY id DESC LIMIT 1", session)[0];
    return m ? short(String(m.content), 400) : null;
  };

  // A job's runs, newest first: its fires, each with the session it ran in when it ran its agent; then the
  // sessions of the runs from before Hermes kept fires.
  function runs(job: string, offset: number) {
    const sessions = hasAdmissions() ? sessionsOf(job) : new Map<string, string>();
    const rows = fires("SELECT id, status, claimed_at, started_at, finished_at, error FROM executions WHERE job_id = ? AND status != 'missed' ORDER BY COALESCE(started_at, claimed_at) DESC", job) || [];
    const all = rows.map((r) => {
      const at = isoOf(r.started_at || r.claimed_at);
      const end = isoOf(r.finished_at);
      const session = sessions.get(String(r.id)) || null;
      const status = STATUS[String(r.status)] ?? null;
      return { id: String(r.id), job, at, took: at && end ? Date.parse(end) - Date.parse(at) : null, status, error: r.error ? short(String(r.error), 300) : null, summary: session && status !== "running" ? lastSaid(session) : null, session, post: null };
    });
    for (const s of legacy(job)) {
      const at = isoOf(s.started_at);
      const end = isoOf(s.ended_at);
      all.push({ id: String(s.id), job, at, took: at && end ? Date.parse(end) - Date.parse(at) : null, status: end ? "ok" : "running", error: null, summary: lastSaid(String(s.id)), session: String(s.id), post: null });
    }
    all.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
    const page = all.slice(offset, offset + 50).map((r) => (r.session && o.thread(r.session) ? { ...r, post: r.session } : r));
    return { runs: page, total: all.length, more: all.length > offset + 50 };
  }
  // The job a session is a run of, when Hermes still has that job.
  function jobOf(session: string) {
    const admitted = hasAdmissions() ? o.all("SELECT request_id FROM session_admissions WHERE principal_id = 'cron-owner' AND target_session_id = ? LIMIT 1", session)[0] : null;
    const id = /^cron:(.+):[^:]+$/.exec(String(admitted?.request_id || ""))?.[1] || /^cron_(.+)_\d{8}_\d{6}$/.exec(session)?.[1];
    const j = id ? one(id) : null;
    return j ? { id, name: nameOf(j), prompt: String(j.prompt || "") } : null;
  }
  // Whether a session is one of a job's runs.
  const ranIn = (job: string, session: string) =>
    (hasAdmissions() && o.all("SELECT 1 FROM session_admissions WHERE principal_id = 'cron-owner' AND target_session_id = ? AND request_id >= ? AND request_id < ?", session, `cron:${job}:`, `cron:${job};`).length > 0) ||
    new RegExp(`^cron_${job.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}_\\d{8}_\\d{6}$`).test(session);

  // `hermes cron <action> <job>`: what it said when it failed. Run now waits only for it to start well: the run
  // itself takes as long as its turn, and goes on without agentbook-cli (which restarts as its code changes).
  function cron(action: string, job: string, { wait = 60e3 }: { wait?: number } = {}) {
    return new Promise<void>((resolve, reject) => {
      const child = spawn(o.bin(), ["cron", action, job, ...o.args()], { env: o.env(), cwd: o.home(), stdio: ["ignore", "pipe", "pipe"], detached: action === "run" });
      let out = "";
      let settled = false;
      const done = (e?: Error) => {
        clearTimeout(timer);
        // A run that fails once it's left running is only logged: the page heard it started.
        if (settled) return void (e && o.log(`Hermes: cron run ${job}: ${e.message}`));
        settled = true;
        if (e) reject(e);
        else resolve();
      };
      const timer = setTimeout(() => {
        if (action !== "run") {
          child.kill();
          return done(refused(504, `Hermes didn't ${action} it in time.`));
        }
        child.unref();
        done();
      }, wait);
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      child.on("error", (e: NodeJS.ErrnoException) => done(refused(502, e.code === "ENOENT" ? "Hermes isn't installed here." : e.message)));
      child.on("exit", (code) => {
        // It says "Failed to <action> job: …" when Hermes refused, even where it exits 0.
        const failed = out.split("\n").find((l) => /^\s*(\x1b\[[\d;]*m)*Failed to /.test(l));
        if (code || failed) return done(refused(409, short((failed || out.trim().split("\n").at(-1) || `hermes cron ${action} exited ${code}`).replace(/\x1b\[[\d;]*m/g, "").trim(), 300)));
        done();
      });
    });
  }

  return {
    jobOf,
    of(agent) {
      if (!mine(agent)) return null;
      const list = jobs();
      if (!list.length) return null;
      const rs = list.map((j) => routineOf(j, new Map()));
      const running = live();
      const next = rs.map((r) => r.next).filter(Boolean).sort()[0] || null;
      const last = rs.map((r) => r.last).filter(Boolean).sort().at(-1) || null;
      return { n: rs.length, paused: rs.filter((r) => !r.enabled).length, failing: rs.filter((r) => r.enabled && r.status === "error").length, failed: failedRoutines(rs), running: rs.filter((r) => running.has(r.id)).length, next, last };
    },
    async list(agent) {
      if (!mine(agent)) return null;
      const running = live();
      return { routines: jobs().map((j) => routineOf(j, running)) };
    },
    async get(agent, job, { offset = 0 } = {}) {
      const j = mine(agent) && one(job);
      if (!j) return null;
      return { routine: routineOf(j, live()), ...runs(job, offset) };
    },
    // A run: the steps it took and its last reply, from its session's messages.
    async run(agent, job, session) {
      if (!mine(agent) || !one(job) || !session || !ranIn(job, session)) return null;
      const model = o.all("SELECT model FROM sessions WHERE id = ?", session)[0]?.model || null;
      const { steps, reply } = o.steps(session);
      return { steps, reply, model, gone: !steps.length && !reply };
    },
    // Run now, Pause, Resume, or Stop its run (`hermes cron cancel`, which leaves its schedule as it is).
    async act(agent, job, action) {
      if (!mine(agent) || !one(job)) return false;
      const verb = { run: "run", pause: "pause", resume: "resume", stop: "cancel" }[action];
      if (!verb) throw refused(400, `Hermes can't ${action} a cron job.`);
      await cron(verb, job, verb === "run" ? { wait: 4000 } : {});
      cache = null;
      return true;
    },
  };
}
