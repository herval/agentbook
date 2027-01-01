// API connectors' calls (design/api-connectors.md): an agent's (ab_api, through agentbook-cli and api/cli.ts), the
// page's (Try, on a connector's card), and agentbook's own (decide). Each goes through the same rules, here: the API
// switched On (or Ask first, with a yes for that very call), the thread's workspace not left out, the connector's
// day limit, a few at a time per connector. The key is opened only here (connectors.apiConn) and the call made by the
// kind's APIS (connectors/openai.ts, gemini.ts, jev.ts). Files it makes are kept as uploads of the connector's
// owner, for agentbook-cli to fetch into the thread's folder; each call is logged (storage/api-calls.ts) for 30
// days. A long one (video) is a job: the server asks the provider after it until it's done, and keeps it a day.

import crypto from "node:crypto";
import { TEXT_MAX, dayLimitOf, leftOut, questionError, switchOf, modelKey } from "../../plugin/shared/apis.ts";
import type { ApiFileIn, ApiFileOut, ApiJob, ApiListed, ApiReply, DecideRequest, Decision } from "../../plugin/shared/apis.ts";
import type { Storage } from "../../plugin/shared/storage.ts";
import { ApiCallTables } from "../storage/api-calls.ts";
import type { ApiCallRow, ApiJobRow } from "../storage/api-calls.ts";
import type { ApiCtx, ApiDef, ApiOut, InFile } from "./connectors/api-kit.ts";
import type { ConnectorConf, ConnectorKind, createConnectors } from "./connectors.ts";
import type { createBlobs } from "../blobs.ts";

// Who's asking: the thread (the page's id for it) and its agent, and the workspaces it works in (their ids and
// names), for a connector that leaves some out. `via`: an agent, the page's Try, or agentbook itself.
export interface ApiAsker {
  post: string | null;
  agent: string | null;
  workspaces: string[];
  via: "agent" | "page" | "agentbook";
}
export interface ApiCallReq {
  api: string;
  input: Record<string, unknown>;
  files?: Record<string, ApiFileIn[]>;
  model?: string | null;
  // The key of the Ask first question that was answered yes, for this call (agentbook-cli checks the answer).
  approved?: string | null;
}
export interface ApisHost {
  connectors: ReturnType<typeof createConnectors>;
  storage: Storage;
  blobs: ReturnType<typeof createBlobs>;
  log: (line: string) => void;
}

const AT_ONCE = 4;
const WAIT_MS = Number(process.env.AGENTBOOK_API_WAIT_MS || 45000);
const JOB_MAX_MS = 60 * 60e3;
const KEEP_CALLS_MS = 30 * 86400e3;
const KEEP_JOBS_MS = 86400e3;
const MODELS_MS = 3600e3;
const err = (status: number, message: string, more: Record<string, unknown> = {}) => Object.assign(new Error(message), { status, ...more });
const today = () => new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
const money = (usd: number) => (usd >= 0.995 ? `$${usd.toFixed(2)}` : usd >= 0.01 ? `$${usd.toFixed(2)}` : usd > 0 ? `$${usd.toFixed(4)}` : "$0");
// What a call sent, in a line, for the log and an Ask first question.
const gist = (input: Record<string, unknown>) => {
  const v = input.prompt ?? input.text ?? input.ask ?? input.about ?? input.texts ?? input;
  return (typeof v === "string" ? v : JSON.stringify(v)).replace(/\s+/g, " ").slice(0, 200);
};

export function createApis({ connectors, storage, blobs, log }: ApisHost) {
  const tables = storage.use(ApiCallTables);
  const busy = new Map<string, number>();
  const waiting = new Map<string, (() => void)[]>();
  const models = new Map<string, { at: number; list: string[] }>();
  const jobWaits = new Map<string, Set<() => void>>();
  const timers = new Set<ReturnType<typeof setTimeout>>();

  // An API by its full name ("openai.image", "openai-2.image"): its connector (by id, else the first of that kind
  // with it switched on), ready to call.
  function resolve(uid: string, full: string) {
    const dot = String(full || "").lastIndexOf(".");
    if (dot <= 0) throw err(400, `api is "<connector>.<api>", like "openai.image": ab_api list says which there are.`);
    const ref = full.slice(0, dot);
    const id = full.slice(dot + 1);
    const all = connectors.apiConnectors(uid);
    const c = all.find((x) => x.id === ref) || all.find((x) => x.kind === ref && x.usable && switchOf(x.settings, id) !== "off") || all.find((x) => x.kind === ref);
    if (!c) throw err(404, `No ${ref} connector. One is set up on the Connectors page, with a key, and its APIs switched on there.`);
    const { c: conn, kind, conf } = connectors.apiConn(uid, c.id);
    const def = kind.APIS[id];
    if (!def) throw err(404, `${conn.name} has no API "${id}". It has ${Object.keys(kind.APIS).join(", ")}.`);
    return { conn, kind, conf, def, id, name: `${conn.id}.${id}` };
  }
  const modelOf = (conf: ConnectorConf, id: string, def: ApiDef, asked?: string | null) => (asked && typeof asked === "string" ? asked.slice(0, 100) : conf.settings?.[modelKey(id)] || def.model);
  const spentToday = (uid: string, connector: string) => tables.spent(uid, connector, today());
  const isLeftOut = (settings: Record<string, string>, who: ApiAsker) => {
    const out = leftOut(settings).map((x) => x.toLowerCase());
    return who.workspaces.find((w) => out.includes(w.toLowerCase())) || null;
  };

  // The files an agent gave, checked against what the API takes: by field, each within its size, of a type it reads.
  function filesIn(def: ApiDef, given: Record<string, ApiFileIn[]> = {}): Record<string, InFile[]> {
    const out: Record<string, InFile[]> = {};
    for (const [field, list] of Object.entries(given || {})) {
      const spec = def.files?.[field];
      if (!spec) throw err(400, `${field} doesn't take a file here.`);
      const items = (Array.isArray(list) ? list : [list]).slice(0, spec.many ? 16 : 1);
      out[field] = items.map((f) => {
        const data = Buffer.from(String(f?.data || ""), "base64");
        const type = String(f?.type || "");
        if (!spec.types.test(type)) throw err(400, `${f?.name || field} is ${type || "of no type agentbook knows"}, and ${field} takes ${String(spec.types).replace(/^\/\^?\(?|\)?\$?\/$/g, "")}.`);
        if (data.length > spec.max) throw err(413, `${f?.name || field} is over ${Math.round(spec.max / 1e6)} MB, the most ${field} takes.`);
        return { name: String(f?.name || field).slice(0, 200), type, data };
      });
    }
    return out;
  }
  // A few calls at a time per connector; the rest wait their turn.
  async function turn<T>(id: string, fn: () => Promise<T>): Promise<T> {
    while ((busy.get(id) || 0) >= AT_ONCE) await new Promise<void>((r) => (waiting.get(id) || waiting.set(id, []).get(id)).push(r));
    busy.set(id, (busy.get(id) || 0) + 1);
    try {
      return await fn();
    } finally {
      busy.set(id, busy.get(id) - 1);
      waiting.get(id)?.shift()?.();
    }
  }
  // What a call made, kept: its files as uploads of the connector's owner, text or JSON too long to answer with as a
  // file too.
  function kept(uid: string, out: ApiOut): Pick<ApiReply, "text" | "json" | "files" | "notes"> {
    const files: ApiFileOut[] = [];
    const notes = [...(out.notes || [])];
    const keep = (name: string, type: string, data: Buffer) => {
      const u = blobs.upload(data, { name, owner: uid, type });
      files.push({ id: u.id, name: u.name, size: u.size, sha: u.sha, type });
    };
    for (const f of out.files || []) keep(f.name, f.type, f.data);
    let text = out.text;
    let json = out.json;
    if (text != null && text.length > TEXT_MAX) {
      keep("answer.txt", "text/plain", Buffer.from(text));
      notes.push(`The answer is ${text.length.toLocaleString("en")} characters: the first ${TEXT_MAX.toLocaleString("en")} are here, and all of it is in answer.txt.`);
      text = text.slice(0, TEXT_MAX);
    }
    if (json !== undefined) {
      const s = JSON.stringify(json);
      if (s.length > TEXT_MAX) {
        keep("answer.json", "application/json", Buffer.from(s));
        notes.push(`The JSON is ${s.length.toLocaleString("en")} characters, so it's in answer.json.`);
        json = undefined;
      }
    }
    return { ...(text != null ? { text } : {}), ...(json !== undefined ? { json } : {}), ...(files.length ? { files } : {}), ...(notes.length ? { notes } : {}) };
  }
  function logCall(row: Partial<ApiCallRow> & Pick<ApiCallRow, "owner" | "connector" | "api" | "model" | "outcome">): string {
    const id = `ac${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`;
    tables.add({ id, at: new Date().toISOString(), post: null, agent: null, via: "agent", prompt: "", result: null, tokens_in: 0, tokens_out: 0, seconds: 0, usd: 0, ms: 0, error: null, ...row });
    return id;
  }
  // The key a yes to Ask first carries: what the call would send, hashed, so it's for that call only.
  const askKey = (name: string, model: string, input: Record<string, unknown>, files: Record<string, InFile[]>) =>
    `api:${crypto
      .createHash("sha256")
      .update(`${name}\0${model}\0${JSON.stringify(input)}\0${Object.entries(files).map(([k, l]) => `${k}:${l.map((f) => crypto.createHash("sha256").update(f.data).digest("hex")).join(",")}`).join(";")}`)
      .digest("hex")
      .slice(0, 24)}`;

  async function call(uid: string, who: ApiAsker, req: ApiCallReq): Promise<ApiReply> {
    const { conn, conf, def, id, name, kind } = resolve(uid, req.api);
    const input = req.input && typeof req.input === "object" && !Array.isArray(req.input) ? req.input : {};
    const model = modelOf(conf, id, def, req.model);
    const base = { owner: uid, connector: conn.id, api: id, model, post: who.post, agent: who.agent, via: who.via, prompt: gist(input) };
    const sw = switchOf(conn.settings, id);
    if (sw === "off") throw err(403, `${conn.name}'s ${def.name} API is off. Its owner switches it on on the Connectors page.`);
    if (who.via !== "page") {
      const out = isLeftOut(conn.settings, who);
      if (out) throw err(403, `${conn.name} leaves the workspace ${out} out: its threads can't use it.`);
    }
    if (id === "decide") {
      const qs = (input as unknown as DecideRequest).questions;
      if (!qs || typeof qs !== "object" || !Object.keys(qs).length || Object.keys(qs).length > 20) throw err(400, "questions: 1 to 20 questions, by a name of yours.");
      for (const [k, q] of Object.entries(qs)) {
        const why = questionError(k, q);
        if (why) throw err(400, why);
      }
    }
    const files = filesIn(def, req.files);
    // A day's spending: what's spent, and about what this would cost, against the limit.
    const limit = dayLimitOf(conn.settings);
    const spent = spentToday(uid, conn.id);
    const est = def.estimate(input, model);
    if (spent + est > limit) {
      logCall({ ...base, outcome: "refused", error: "day limit" });
      throw err(429, `${conn.name} has spent ${money(spent)} of its ${money(limit)} day limit today, and this would cost about ${money(est)}. Its owner can raise the limit on the Connectors page; otherwise it's tomorrow.`, { limit: true });
    }
    // Ask first: for agents' calls, a yes on Needs you for this very call; agentbook's own can't ask, so they don't
    // run; the page's are its owner's own.
    if (sw === "ask" && who.via !== "page") {
      if (who.via === "agentbook") throw err(409, `${conn.name}'s ${def.name} API is set to Ask first, so agentbook doesn't use it on its own.`);
      const key = askKey(name, model, input, files);
      if (req.approved !== key) {
        logCall({ ...base, outcome: "asked" });
        const fileList = Object.values(files)
          .flat()
          .map((f) => `${f.name} (${Math.round(f.data.length / 1024)} KB)`);
        return {
          api: name,
          model,
          ask: {
            title: `Call ${conn.name}'s ${def.name} API?`,
            detail: `About ${money(est)}, with ${model}. ${money(spent)} of ${money(limit)} spent today.${fileList.length ? ` It sends ${fileList.join(", ")}.` : ""}`,
            preview: JSON.stringify(input, null, 1).slice(0, 1500),
            key,
            usd: est,
          },
        };
      }
    }
    const started = Date.now();
    let out: ApiOut;
    try {
      out = await turn(conn.id, () => def.run(conf, input, { model, files }));
    } catch (e) {
      logCall({ ...base, outcome: "error", error: String(e.message).slice(0, 500), ms: Date.now() - started });
      throw err(e.status || 502, e.message);
    }
    const ms = Date.now() - started;
    const usd = Math.max(0, out.usd || 0);
    const callId = logCall({ ...base, model: out.model || model, outcome: out.job ? "job" : "ok", tokens_in: out.tokens?.in || 0, tokens_out: out.tokens?.out || 0, seconds: out.seconds || 0, usd, ms });
    if (out.job) {
      const job = startJob(uid, who, { connector: conn.id, api: id, name, model: out.model || model, call: callId, provider: out.job.id, every_ms: out.job.every_ms });
      const done = await waitJob(job.id, WAIT_MS);
      return { call: callId, api: name, model: out.model || model, usd, ms: Date.now() - started, spent_today: spent + usd, day_limit: limit, job: done || jobOf(job.id) };
    }
    const reply = kept(uid, out);
    noteResult(callId, reply);
    return { call: callId, api: name, model: out.model || model, ...reply, usd, ms, spent_today: spent + usd, day_limit: limit };
  }
  // What came back, in the log: its files and how much text.
  const noteResult = (callId: string, r: Pick<ApiReply, "text" | "json" | "files">) =>
    tables.setResult(callId, JSON.stringify({ ...(r.files?.length ? { files: r.files.map((f) => ({ id: f.id, name: f.name, size: f.size })) } : {}), ...(r.text != null ? { chars: r.text.length } : {}), ...(r.json !== undefined ? { json: true } : {}) }));

  /* ---------- long jobs ---------- */

  const jobOf = (id: string): ApiJob | null => {
    const j = tables.job(id);
    if (!j) return null;
    let reply: ApiReply | null = null;
    try {
      reply = j.reply ? JSON.parse(j.reply) : null;
    } catch {}
    return { id: j.id, api: `${j.connector}.${j.api}`, state: j.state as ApiJob["state"], started: j.started, ended: j.ended, progress: j.progress, error: j.error, reply };
  };
  function startJob(uid: string, who: ApiAsker, j: { connector: string; api: string; name: string; model: string; call: string; provider: string; every_ms: number }): ApiJob {
    const id = `aj${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`;
    tables.putJob({ id, owner: uid, connector: j.connector, api: j.api, model: j.model, post: who.post, agent: who.agent, call: j.call, provider: j.provider, state: "running", started: new Date().toISOString(), ended: null, progress: null, error: null, reply: null, every_ms: j.every_ms });
    schedule(id, j.every_ms);
    return jobOf(id);
  }
  function schedule(id: string, ms: number) {
    const t = setTimeout(() => {
      timers.delete(t);
      pollJob(id);
    }, Math.max(200, ms));
    t.unref?.();
    timers.add(t);
  }
  function endJob(j: ApiJobRow, patch: Partial<ApiJobRow>) {
    tables.putJob({ ...j, ...patch, ended: new Date().toISOString() });
    for (const w of jobWaits.get(j.id) || []) w();
    jobWaits.delete(j.id);
  }
  async function pollJob(id: string) {
    const j = tables.job(id);
    if (!j || j.state !== "running") return;
    if (Date.now() - Date.parse(j.started) > JOB_MAX_MS) return endJob(j, { state: "failed", error: "It took over an hour, so agentbook stopped asking after it." });
    let r: { conf: ConnectorConf; def: ApiDef; kind: ConnectorKind };
    try {
      const x = connectors.apiConn(j.owner, j.connector);
      r = { conf: x.conf, def: x.kind.APIS[j.api], kind: x.kind };
      if (!r.def?.poll) throw new Error(`${x.c.name}'s ${j.api} has no jobs.`);
    } catch (e) {
      return endJob(j, { state: "failed", error: e.message });
    }
    const ctx: ApiCtx = { model: j.model, files: {} };
    try {
      const p = await r.def.poll(r.conf, j.provider, ctx);
      if (!p.done) {
        if (p.progress != null) tables.putJob({ ...j, progress: p.progress });
        return schedule(id, j.every_ms);
      }
      if (p.error || !p.out) return endJob(j, { state: "failed", error: p.error || "It ended with nothing." });
      const reply: ApiReply = { call: j.call, api: `${j.connector}.${j.api}`, model: j.model, ...kept(j.owner, p.out) };
      if (p.out.usd) tables.setUsd(j.call, (tables.get(j.call)?.usd || 0) + p.out.usd);
      noteResult(j.call, reply);
      endJob(j, { state: "done", reply: JSON.stringify(reply), progress: 100 });
    } catch (e) {
      // Asking after it failed (the provider's down a moment): asked again later, unless the provider turned it down.
      if (e.status && e.status < 500 && e.status !== 429) return endJob(j, { state: "failed", error: e.message });
      log(`api job ${id}: ${e.message}`);
      schedule(id, j.every_ms * 2);
    }
  }
  // Wait up to `ms` for a job to end: it, ended, or null.
  async function waitJob(id: string, ms: number): Promise<ApiJob | null> {
    const now = jobOf(id);
    if (!now || now.state !== "running") return now;
    if (ms <= 0) return null;
    await new Promise<void>((resolve) => {
      const set = jobWaits.get(id) || jobWaits.set(id, new Set()).get(id);
      const done = () => {
        clearTimeout(t);
        set.delete(done);
        resolve();
      };
      const t = setTimeout(done, ms);
      t.unref?.();
      set.add(done);
    });
    const after = jobOf(id);
    return after && after.state !== "running" ? after : null;
  }
  // Jobs that were running when the server stopped: asked after again.
  for (const j of tables.running()) schedule(j.id, 1000);
  const prune = () => tables.prune(new Date(Date.now() - KEEP_CALLS_MS).toISOString(), new Date(Date.now() - KEEP_JOBS_MS).toISOString());
  prune();
  const pruner = setInterval(prune, 3600e3);
  pruner.unref?.();

  /* ---------- models ---------- */

  // The models a connector's key can use for an API, as its provider lists them (kept an hour); [] until known.
  async function modelsFor(uid: string, connector: string, api: string, fresh = false): Promise<string[]> {
    const { conf, kind, def } = resolve(uid, `${connector}.${api}`);
    let got = models.get(connector);
    if ((!got || fresh || Date.now() - got.at > MODELS_MS) && kind.models) {
      try {
        got = { at: Date.now(), list: await kind.models(conf.key) };
        models.set(connector, got);
      } catch (e) {
        log(`api models ${connector}: ${e.message}`);
      }
    }
    return (got?.list || []).filter((m) => !def.models || def.models.test(m));
  }

  return {
    call,
    // The APIs an agent can call: on or Ask first, on its person's connectors that don't leave its workspace out.
    list(uid: string, who: ApiAsker): { apis: ApiListed[]; off: string[] } {
      const apis: ApiListed[] = [];
      const off: string[] = [];
      for (const c of connectors.apiConnectors(uid)) {
        if (!c.usable) {
          off.push(`${c.name} (${c.off ? "turned off" : c.error || "no key"})`);
          continue;
        }
        if (isLeftOut(c.settings, who)) continue;
        const { kind } = connectors.apiConn(uid, c.id);
        for (const [id, def] of Object.entries(kind.APIS)) {
          const sw = switchOf(c.settings, id);
          if (sw === "off") continue;
          const known = models.get(c.id)?.list.filter((m) => !def.models || def.models.test(m));
          apis.push({ api: `${c.id}.${id}`, connector: c.name, name: def.name, about: def.about, gives: def.gives, switch: sw, model: c.settings?.[modelKey(id)] || def.model, ...(known?.length ? { models: known } : {}), input: def.input, ...(def.files ? { files: Object.keys(def.files) } : {}), ...(def.long ? { long: true } : {}), price: def.price });
        }
        if (!models.has(c.id)) {
          const first = Object.keys(kind.APIS)[0];
          modelsFor(uid, c.id, first).catch(() => {});
        }
      }
      return { apis, off };
    },
    job(uid: string, id: string): ApiJob | null {
      const j = tables.job(String(id || ""));
      return j && j.owner === uid ? jobOf(j.id) : null;
    },
    waitJob: async (uid: string, id: string, ms: number) => {
      const j = tables.job(String(id || ""));
      if (!j || j.owner !== uid) return null;
      return (await waitJob(j.id, ms)) || jobOf(j.id);
    },
    deciders(uid: string, workspaces: string[]) {
      return connectors.apiConnectors(uid).filter((c) => c.usable && switchOf(c.settings, "decide") === "on" &&
        !isLeftOut(c.settings, { via: "agentbook", agent: null, post: null, workspaces }) && connectors.apiConn(uid, c.id).kind.APIS.decide)
        .map(({ id, name }) => ({ id, name }));
    },
    // agentbook's own question (watchers, the loop judge): asked of a decide API that's On, `prefer`'s first (a
    // connector's id), then Jev's, then any other. Throws when none is.
    async decide(uid: string, req: DecideRequest, { prefer = null, post = null, only, workspaces = [] }: { prefer?: string | null; post?: string | null; only?: string; workspaces?: string[] } = {}): Promise<Decision & { usd: number; connector: string }> {
      const on = connectors.apiConnectors(uid).filter((c) => c.usable && switchOf(c.settings, "decide") === "on" && (only == null || c.id === only));
      if (only != null && !on.length) throw err(409, "The selected Decide connector is unavailable.");
      on.sort((a, b) => (b.id === prefer ? 1 : 0) - (a.id === prefer ? 1 : 0) || (b.kind === "jev" ? 1 : 0) - (a.kind === "jev" ? 1 : 0));
      if (!on.length) throw err(409, "No connector has its Decide API on. Switch one on on the Connectors page (Jev, OpenAI or Gemini).");
      const c = on[0];
      const r = await call(uid, { post, agent: null, workspaces, via: "agentbook" }, { api: `${c.id}.decide`, input: req as unknown as Record<string, unknown> });
      return { ...(r.json as Decision), usd: r.usd || 0, connector: c.id };
    },
    modelsFor,
    // A person's calls today, by connector and API, and each connector's spending against its limit.
    today(uid: string) {
      const by = tables.since(uid, today());
      return connectors.apiConnectors(uid).map((c) => ({ id: c.id, spent: tables.spent(uid, c.id, today()), limit: dayLimitOf(c.settings), apis: Object.fromEntries(by.filter((r) => r.connector === c.id).map((r) => [r.api, { n: r.n, usd: r.usd }])) }));
    },
    // A person's connector's last calls, for its card.
    log: (uid: string, connector: string, limit = 50) => tables.list(uid, connector, limit).map((r) => ({ ...r, result: r.result ? JSON.parse(r.result) : null })),
    drop: (uid: string, connector: string) => {
      tables.drop(uid, connector);
      models.delete(connector);
    },
    stop() {
      clearInterval(pruner);
      for (const t of timers) clearTimeout(t);
      timers.clear();
    },
  };
}
