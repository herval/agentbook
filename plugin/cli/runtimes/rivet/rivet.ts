// Rivet: Pi Durable agents (@rivet-dev/pi, https://rivet.dev/ecosystem/pi-durable/) that run as Rivet Actors, on a
// Rivet endpoint this machine is connected to (a local `registry.start()`, http://localhost:6420, a self-hosted one or
// Rivet's cloud). Each thread is one actor of the agent's (its name, "agent" unless you name another), keyed by the
// thread's id ("agentbook-<uuid>"): its own conversations, files and sandbox. The thread is its root conversation, and
// its post's proc is "rivet:<key>". Only threads started here are followed: actors other clients made aren't anyone's
// thread here.
//
// Everything goes through Rivet's gateway as one HTTP call per action (POST /gateway/{actor}/action/{action}, its
// arguments in `args`, https://rivet.dev/docs/api/gateway/call-action/), with the actions `pi()` defines
// (https://github.com/rivet-dev/agents/blob/main/packages/pi/src/actions.ts): `harness.root` once, `conversation.submit`
// to send, `conversation.abort` to stop, and while something can change without you, `conversation.watch` for whether a
// run is going (and why the last one ended without an answer) and `conversation.entries` for what was said since. Pi
// Durable has no approval of its own over the wire (a `beforeTool` hook decides), so nothing here asks to be allowed.

import { randomUUID } from "node:crypto";
import path from "node:path";
import { RUNTIMES, runtimeOfProc } from "../../../shared/runtimes.ts";
import type { Session } from "../../../shared/types.ts";
import { addSay, addTool, blank, iso, liveOf, short, summaryOf, toolDone } from "../kit/steps.ts";
import type { DriverDigest } from "../kit/steps.ts";
import { callApi, filesOn, keptFile, offBy, remoteRow } from "../kit/remote.ts";
import type { Attached, Kept, StatusError } from "../kit/remote.ts";
import type { Runtime, RuntimeContext, SetupValues, StartRequest } from "../runtime.ts";

const AGENT = "rivet";
const NAME = "Rivet";
const ACTOR = "agent"; // the name Rivet's quickstart gives a pi() actor in setup({ use: { agent } })
const NAMESPACE = "default";
const POOL = "default"; // the pool a runner registers unless setup({ … }) names one (Hive's is "hive-pi")
const POLL_MS = () => Number(process.env.AGENTBOOK_RIVET_POLL_MS || 1500);
const RETRY_MS = () => POLL_MS() * 10;
const LOOK_AGAIN_MS = 10e3; // opening a thread looks again, at most this often
// What you send is a run a moment later: until the conversation says one is going, or this long passes, "idle" is from
// before your message.
const SETTLE_MS = () => POLL_MS() * 4;
const PAGE = 200;
// Runs that ended without an answer that aren't a failure to tell: you stopped it, or there was nothing to answer.
const QUIET_ENDS = new Set(["aborted", "nothing_to_answer", "reset"]);
// What a message of pictures alone says.
const PICTURES = "See the attached pictures.";
const IMAGES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };

// Pi's messages (@earendil-works/pi-ai), as an entry's `model` holds them: the fields read here.
type Block = { type: string; text?: string; id?: string; name?: string; arguments?: unknown };
interface PiMessage {
  role: string;
  content?: string | Block[];
  timestamp?: number;
  model?: string;
  toolCallId?: string;
  isError?: boolean;
}
interface PiEntry {
  id: number;
  kind: string;
  model?: PiMessage[];
}
// The view `conversation.watch` starts with: what's live of the conversation now.
interface PiLive {
  run?: { taskId: number };
  runFailure?: { taskId: number; reason: string; detail?: string };
}

// Where a thread's actor is: the endpoint, namespace and actor name it was made with.
interface Bound {
  url: string;
  namespace: string;
  actor: string;
}

// What's been read of a thread's conversation.
interface Conv {
  digest: DriverDigest;
  root: number | null;
  last: number;
  busy: boolean | null; // whether a run goes, as last read; null until it's read once (a restart)
  ended: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  pulling: Promise<void> | null;
  looked: number;
  asked: number;
  failure: number | null;
}

const textOf = (content: PiMessage["content"]) => (typeof content === "string" ? content : (content || []).map((b) => (b.type === "text" ? b.text || "" : "")).join(""));

// An endpoint as it's pasted: Rivet's own form, https://namespace:token@host, or the address alone. -> the address
// with no credentials in it, and the namespace and token it carried.
export function parseEndpoint(raw: string): { url: string; namespace?: string; token?: string } {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error("The endpoint is an address, such as http://localhost:6420.");
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error("The endpoint is an http or https address.");
  const namespace = decodeURIComponent(u.username) || undefined;
  const token = decodeURIComponent(u.password) || undefined;
  u.username = "";
  u.password = "";
  return { url: u.toString().replace(/\/+$/, ""), namespace, token };
}

export function createRivet(): Runtime {
  let ctx: RuntimeContext = null;
  const log = (line: string) => ctx?.log(line);
  const off = offBy("AGENTBOOK_RIVET");
  const enabled = !off;
  const kept = keptFile(AGENT); // { url, namespace, actor, pool, key: its token }
  // Where each thread's actor was made: the endpoint, namespace and actor name it started with. A thread is over when
  // its actor is gone from there, not when this machine is connected somewhere else now.
  const bound = keptFile(`${AGENT}-threads`) as unknown as { read(): Record<string, Bound>; write(v: Record<string, Bound>): void };
  const convs = new Map<string, Conv>(); // post -> what's been read of its conversation
  let lastError: string | null = null;

  const conv = (id: string): Conv => convs.get(id) || convs.set(id, { digest: blank(), root: null, last: 0, busy: null, ended: false, timer: null, pulling: null, looked: 0, asked: 0, failure: null }).get(id);
  const post = (id: string) => ctx.state.sessions[id];
  const mine = (s: Session | undefined) => runtimeOfProc(s?.proc) === AGENT;
  const connected = () => !!kept.read().url;
  const where = () => {
    try {
      return new URL(kept.read().url).host;
    } catch {
      return "rivet";
    }
  };
  const settling = (c: Conv) => Date.now() - c.asked < SETTLE_MS();
  const here = (): Bound => {
    const c = kept.read();
    return { url: c.url, namespace: c.namespace || NAMESPACE, actor: c.actor || ACTOR };
  };
  const bind = (id: string) => bound.write({ ...bound.read(), [id]: here() });
  // Whether the thread's actor is where this machine is connected now (a thread from before threads were bound is).
  const boundHere = (id: string) => {
    const b = bound.read()[id];
    const h = here();
    return !b || (b.url === h.url && b.namespace === h.namespace && b.actor === h.actor);
  };
  // Rivet's answer for an actor that doesn't exist or was destroyed (404 actor.not_found), where the thread started.
  const gone = (id: string, e: StatusError) => {
    const b = e.body as { group?: string; code?: string } | null;
    return e.status === 404 && b?.group === "actor" && b?.code === "not_found" && boundHere(id);
  };

  // One action of the actor keyed `key`. `create`: get it or create it (a start) on the pool's runners, asleep rather
  // than destroyed after a crash (RivetKit's own client sends the same), else only get it, so a thread whose actor is
  // gone says so instead of starting over empty.
  async function action<T = unknown>(key: string, name: string, args: unknown[], { create = false, timeout = 30e3, use = kept.read() }: { create?: boolean; timeout?: number; use?: Kept } = {}): Promise<T> {
    if (!use.url) throw new Error(`${NAME} isn't connected on this machine: add the endpoint on Add agents.`);
    const q = new URLSearchParams({ "rvt-namespace": use.namespace || NAMESPACE, "rvt-method": create ? "getOrCreate" : "get", "rvt-key": key });
    if (create) {
      q.set("rvt-runner", use.pool || POOL);
      q.set("rvt-crash-policy", "sleep");
    }
    const url = `${use.url}/gateway/${encodeURIComponent(use.actor || ACTOR)}/action/${encodeURIComponent(name)}?${q}`;
    const r = await callApi(NAME, url, { method: "POST", headers: use.key ? { "x-rivet-token": use.key } : {}, body: { args }, timeout });
    return r?.output as T;
  }

  /* ---------- connecting ---------- */

  const announce = () => ctx.emit({ e: "agent", agent: AGENT, name: NAME, kind: AGENT, host: where() });
  // Connect this machine: the endpoint (its namespace and token in it, or apart), tried right here by listing the
  // agent's actors, which reads nothing and makes nothing. Anything but a list is no connection: a wrong token (401),
  // a namespace it doesn't have (404 namespace.not_found), or an address that isn't a Rivet endpoint.
  async function configure({ disconnect, url, key, actor, pool }: SetupValues) {
    const was = kept.read();
    if (disconnect) {
      kept.write({});
      lastError = null;
      return connection();
    }
    const raw = url || was.url;
    if (!raw) throw new Error("Give the endpoint, such as http://localhost:6420.");
    const e = parseEndpoint(raw);
    const use: Kept = { url: e.url, namespace: e.namespace || (url ? undefined : was.namespace), key: key || e.token || (url ? undefined : was.key), actor: actor || was.actor, pool: pool || was.pool };
    if (use.actor && !/^[\w.-]{1,100}$/.test(use.actor)) throw new Error("The actor's name is the one in setup({ use: { … } }): letters, digits, dots, dashes and underscores.");
    if (use.pool && !/^[\w.-]{1,100}$/.test(use.pool)) throw new Error("The pool is the runner's poolName: letters, digits, dots, dashes and underscores.");
    const q = new URLSearchParams({ namespace: use.namespace || NAMESPACE, name: use.actor || ACTOR, limit: "1" });
    const listed = await callApi(NAME, `${use.url}/actors?${q}`, { headers: use.key ? { authorization: `Bearer ${use.key}` } : {}, timeout: 15e3 }).catch((err: StatusError) => {
      if ((err.body as { group?: string } | null)?.group === "namespace") throw Object.assign(new Error(`${NAME} has no namespace ${use.namespace || NAMESPACE} at ${e.url}.`), { status: err.status });
      throw err;
    });
    if (!Array.isArray(listed?.actors)) throw new Error(`${e.url} isn't a Rivet endpoint.`);
    kept.write(Object.fromEntries(Object.entries(use).filter(([, v]) => v)));
    lastError = null;
    announce();
    return connection();
  }
  // What Settings → Agents shows of it: the fields its form (RUNTIMES.rivet.setup) names, and never the token.
  function connection() {
    const c = kept.read();
    return { connected: !!c.url, url: c.url || null, namespace: c.url ? c.namespace || NAMESPACE : null, actor: c.url ? c.actor || ACTOR : null, pool: c.url ? c.pool || POOL : null, token: !!c.key, error: lastError };
  }

  /* ---------- its conversation, read ---------- */

  function setBusy(id: string, busy: boolean) {
    const c = conv(id);
    const s = post(id);
    if (!s) return;
    // Read for the first time since a restart: its thread says what it was doing then, which may have ended meanwhile.
    const was = c.busy ?? (!!s.busy || s.state === "working");
    if (busy === was) return void (c.busy = busy);
    ctx.emit(busy ? { e: "turn.start", thread: id } : { e: "turn.end", thread: id, text: "Waiting for your next message" });
    c.busy = busy;
    ctx.emit({ e: "changed", thread: id, save: !busy });
  }
  function ended(id: string, reason: string) {
    const c = conv(id);
    if (c.ended) return;
    c.ended = true;
    c.busy = false;
    clearTimeout(c.timer);
    const { [id]: _, ...others } = bound.read();
    bound.write(others);
    ctx.emit({ e: "gone", thread: id, reason, ended: new Date().toISOString() });
    ctx.emit({ e: "changed", thread: id, save: true });
  }

  async function rootOf(id: string) {
    const c = conv(id);
    c.root ??= (await action<{ id: number }>(id, "harness.root", [])).id;
    return c.root;
  }

  // What was said since last time, oldest first, a page at a time. After a restart everything comes again: what's on
  // the post already stays as it is. What you wrote comes back as its own entry: what agentbook sent it is an echo,
  // which the core drops, and so is one already on the post from before a restart. Each actor numbers its entries from
  // 1, so a message's id has its thread's in it (before 2026-12-24 it didn't, and one already on the post keeps that).
  async function entries(id: string, root: number) {
    const c = conv(id);
    const had = ctx.state.messages.filter((m) => m.post === id);
    const known = new Set(had.map((m) => m.id));
    const humans = had.filter((m) => m.from === "human").map((m) => String(m.text || "").trim());
    // What agentbook sent: the words you wrote, alone or followed by the files that couldn't go with them.
    const sent = (text: string) => text === PICTURES || humans.some((h) => h && (text === h || text.startsWith(`${h}\n\n`)));
    const cold = ctx.state.cold?.has(id);
    const d = c.digest;
    for (let cursor: unknown = undefined; ; ) {
      const query = { order: "ascending", ...(c.last ? { minEntryId: c.last + 1 } : {}) };
      const page = await action<{ items?: PiEntry[]; next?: unknown }>(id, "conversation.entries", cursor ? [root, query, PAGE, cursor] : [root, query, PAGE]);
      for (const entry of page?.items || []) {
        if (entry.id <= c.last) continue;
        c.last = entry.id;
        const mid = known.has(`rivet-${entry.id}`) ? `rivet-${entry.id}` : `rivet-${id}-${entry.id}`;
        for (const m of entry.model || []) {
          const at = iso(m.timestamp) || new Date().toISOString();
          if (m.role === "user") {
            d.turn++;
            const text = textOf(m.content).trim();
            // Sent from another of the actor's clients.
            if (text && !cold && !known.has(mid) && !sent(text)) ctx.emit({ e: "message", thread: id, mid, from: "human", via: "terminal", text, when: at });
          } else if (m.role === "assistant") {
            if (m.model) d.model = m.model;
            const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content || [];
            for (const b of blocks) if (b.type === "toolCall" && b.id) addTool(d, { id: b.id, at, name: b.name || "tool", args: b.arguments });
            const text = textOf(m.content).trim();
            if (!text) continue;
            addSay(d, { id: mid, at, text });
            if (!cold && !known.has(mid)) ctx.emit({ e: "message", thread: id, mid, from: "agent", via: "dash", text, when: at });
          } else if (m.role === "toolResult" && m.toolCallId) {
            const output = textOf(m.content);
            toolDone(d, m.toolCallId, { at, error: m.isError ? output || "Failed." : null, output });
          }
        }
      }
      cursor = page?.next;
      if (!cursor || !page?.items?.length) break;
    }
  }

  // Whether a run is going, and the newest run that ended without an answer, said once (by its task, so reading it
  // again after a restart doesn't say it twice).
  function note(id: string, live: PiLive) {
    const c = conv(id);
    const f = live.runFailure;
    if (f && f.taskId !== c.failure) {
      c.failure = f.taskId;
      const mid = `rivet-run-${id}-${f.taskId}`;
      if (!QUIET_ENDS.has(f.reason) && !ctx.state.messages.some((m) => m.post === id && (m.id === mid || m.id === `rivet-run-${f.taskId}`))) ctx.emit({ e: "failed", thread: id, mid, why: short(`${f.reason.replace(/_/g, " ")}${f.detail ? `: ${f.detail}` : ""}`, 300) });
    }
    if (live.run) c.asked = 0;
    setBusy(id, !!live.run || settling(c));
  }

  function pull(id: string) {
    const c = conv(id);
    c.pulling ||= (async () => {
      try {
        const root = await rootOf(id);
        const view = await action<{ value?: { docs?: Record<string, PiLive> } }>(id, "conversation.watch", [root]);
        await entries(id, root);
        c.looked = Date.now();
        note(id, view?.value?.docs?.["pi.live"] || {});
      } finally {
        c.pulling = null;
      }
    })();
    return c.pulling;
  }

  // Look again in `ms`, and go on for as long as a run goes.
  function watch(id: string, ms: number) {
    const c = conv(id);
    clearTimeout(c.timer);
    c.timer = setTimeout(async () => {
      c.timer = null;
      let next = null;
      try {
        await pull(id);
        next = c.ended || !c.busy ? null : POLL_MS();
      } catch (e) {
        if (gone(id, e)) return ended(id, `${NAME}'s actor is gone.`);
        lastError = e.status === 401 || e.status === 403 ? e.message : null;
        log(`rivet ${id}: ${e.message}`);
        // Refused, or not there on the endpoint this machine is connected to now (another endpoint, namespace or
        // actor than the thread's): looking again won't find it, until it's opened again.
        if (lastError || e.status === 404) return;
        next = RETRY_MS();
      }
      if (next && !c.ended) watch(id, next);
    }, ms);
    c.timer.unref?.();
  }

  /* ---------- talking to it ---------- */

  // What it's sent: your words and the pictures you attached (Pi takes images, as base64), and a line for each other
  // file, which it can't take from here.
  function content(text: string, files: Attached[]) {
    const { ready, missed } = filesOn(files);
    const images = [];
    for (const f of ready) {
      const mimeType = IMAGES[path.extname(f.name).toLowerCase()];
      if (mimeType) images.push({ type: "image", data: f.bytes.toString("base64"), mimeType });
      else missed.push(f.name);
    }
    const said = [text, ...missed.map((name) => `[${name} couldn't be sent]`)].filter(Boolean).join("\n\n") || PICTURES;
    return { said, input: images.length ? [{ type: "text", text: said }, ...images] : said };
  }

  async function send(id: string, text: string, files: Attached[] = []) {
    const c = conv(id);
    if (c.ended) throw new Error(`${NAME}'s actor is gone.`);
    const { said, input } = content(text, files);
    if (said !== text) ctx.echo(id, said);
    // Mid-run, it's read after the tool calls going now, before the model is called again.
    try {
      await action(id, "conversation.submit", [await rootOf(id), { type: "input", content: input, whenBusy: "steer" }]);
    } catch (e) {
      if (gone(id, e)) ended(id, `${NAME}'s actor is gone.`);
      throw e;
    }
    c.asked = Date.now();
    setBusy(id, true);
    watch(id, Math.min(500, POLL_MS()));
  }

  async function start({ prompt, shown = prompt, files = [], lid }: StartRequest) {
    // The server sends a start again when this process stopped before answering: it's the same actor.
    const again = Object.values(ctx.state.sessions).find((s) => s.launch === lid && mine(s));
    if (again) return { id: again.id };
    if (!connected()) throw new Error(`${NAME} isn't connected on this machine: add the endpoint on Add agents.`);
    // Keyed by its launch: a start sent again after this process stopped part way (the actor made, the prompt not yet
    // submitted, or not yet a thread) gets the same actor, and its requestId the same submission.
    const id = `agentbook-${lid || randomUUID()}`;
    const c = conv(id);
    c.root = (await action<{ id: number }>(id, "harness.root", [], { create: true })).id;
    bind(id);
    const { said, input } = content(prompt, files as Attached[]);
    ctx.echo(id, said);
    // Its launch dedupes it: a start sent again with the same request is the same submission.
    await action(id, "conversation.submit", [c.root, { type: "input", content: input, requestId: lid }]);
    const now = new Date().toISOString();
    // Its thread works in the actor's own files (or its sandbox), with no folder here.
    ctx.emit({ e: "thread", thread: id, agent: AGENT, agent_name: NAME, kind: AGENT, cwd: "", root: "", repo: "", branch: "", host: where(), launch: lid, started: now, updated: now, prompt: short(shown, 2000) });
    ctx.emit({ e: "message", thread: id, from: "human", via: "dash", text: shown, resume: lid });
    ctx.emit({ e: "fact", op: { t: "session.attach", post: id, key: "remote", type: "link", title: NAME, data: { url: kept.read().url, title: "Rivet endpoint", text: `Actor ${kept.read().actor || ACTOR}, key ${id}.` } } });
    c.asked = Date.now();
    setBusy(id, true);
    watch(id, Math.min(500, POLL_MS()));
    return { id };
  }

  // Stops the run: Pi Durable aborts its tasks (and a command its sandbox still runs) and waits until it's idle.
  async function interrupt(id: string) {
    await action(id, "conversation.abort", [await rootOf(id)], { timeout: 60e3 });
    conv(id).asked = 0;
    watch(id, 0);
  }

  return {
    id: AGENT,
    info: RUNTIMES[AGENT],
    // What you write comes back as an entry of its conversation's; what agentbook sent it, the core knows by its words.
    echoes: "text",
    owns: (id) => id === AGENT && ctx?.state.agents[id]?.kind === AGENT,
    connect(c) {
      ctx = c;
      if (!enabled) return;
      if (connected()) announce();
      // A request wakes a sleeping actor, so only the threads that were working are looked at now; an idle one is
      // when it's opened, or sent something.
      for (const s of Object.values(ctx.state.sessions)) {
        if (!mine(s)) continue;
        if (s.state === "working") watch(s.id, 0);
        if (ctx.pending(s.id).length) ctx.deliver(s.id);
      }
    },
    health: () => ({ enabled, connected: connected(), error: lastError }),
    start,
    send: (id, text, files) => send(id, text, files as Attached[]),
    // Pi Durable has nothing to approve with over the wire: an answer goes as words.
    answer: () => false,
    interrupt,
    read: async (id) => {
      const c = conv(id);
      if (connected() && !c.ended && Date.now() - c.looked > LOOK_AGAIN_MS) {
        await pull(id).catch((e) => (gone(id, e) ? ended(id, `${NAME}'s actor is gone.`) : log(`rivet ${id}: ${e.message}`)));
        if (c.busy && !c.timer) watch(id, POLL_MS());
      }
      return c.digest;
    },
    live: (s) => liveOf(convs.get(s.id)?.digest),
    summary: (s) => summaryOf(convs.get(s.id)?.digest, s),
    working: (id) => !!convs.get(id)?.busy,
    blocked: (s) => (s.state === "done" ? `${NAME}'s actor is gone.` : null),
    resumeCommand: () => null,
    // Its agents run where its endpoint is, reached from this machine.
    remote: { machine: () => where(), link: () => ({ connected: connected(), state: connected() ? "connected" : "off", error: lastError }) },
    setup: { configure: (v) => configure(v as SetupValues), connection },
    row: () => remoteRow({ off, error: lastError, connected: connected(), where: "Pi Durable agents, as Rivet Actors.", add: "Add the endpoint below." }),
  };
}
