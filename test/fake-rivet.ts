// A stand-in for a Rivet endpoint that runs a pi() actor (@rivet-dev/pi), in the test's own process: the control
// plane's actor list, which only checks the token, and the gateway's actions (POST /gateway/{name}/action/{action}),
// with the few of pi()'s actions agentbook calls. Each key is an actor with one conversation, its root (id 1), whose
// entries hold Pi's messages, and with a numbering of its own from 1, as each actor's storage has. What its agent does is the test's: `say`, `call` and `result` add entries, and `end`
// ends the run, with a failure or none. A submission starts a run. Every request is in `calls`. What it answers when
// something isn't there is what Rivet's docs say (https://rivet.dev/docs/api/error-codes/): 404 with namespace.not_found
// or actor.not_found. `failNext` makes the next call of an action fail, as a request that broke on the way.

import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Json } from "./harness-types.ts";

export const TOKEN = "sk_fake0rivet0token0for0the0tests0123";
export const NAMESPACE = "acme";
export const ACTOR = "coder";
// The pool its runner registers (Hive's is "hive-pi"): RivetKit places a new actor with rvt-runner=<pool>.
export const POOL = "coders";
const ROOT = 1;

interface Entry {
  id: number;
  conversationId: number;
  kind: string;
  model: Json[];
}
// An actor, as the fake keeps it: its entries, its live state (`run` while one goes), what was submitted to it.
export interface FakeActor {
  key: string;
  seq: number; // the last entry, task or submission id it gave
  entries: Entry[];
  live: { run?: { taskId: number; inputs: number[]; turns: number }; runFailure?: { taskId: number; inputs: number[]; reason: string; detail?: string } };
  submitted: Json[];
}

export async function fakeRivet({ token = TOKEN, namespace = NAMESPACE, actor = ACTOR, pool = POOL }: { token?: string | null; namespace?: string; actor?: string; pool?: string } = {}) {
  const calls: { method: string; path: string; query: Record<string, string>; body: Json; token: string | undefined; auth: string | undefined }[] = [];
  const actors = new Map<string, FakeActor>();
  const failing = new Set<string>();
  const readBody = (req: http.IncomingMessage) =>
    new Promise<string>((resolve) => {
      let s = "";
      req.on("data", (d) => (s += d));
      req.on("end", () => resolve(s));
    });
  const append = (a: FakeActor, kind: string, message: Json) => {
    const e = { id: ++a.seq, conversationId: ROOT, kind, model: [{ ...message, timestamp: Date.now() }] };
    a.entries.push(e);
    return e;
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const text = await readBody(req);
    const body: Json = text ? JSON.parse(text) : null;
    calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, token: req.headers["x-rivet-token"] as string, auth: req.headers.authorization });
    const send = (status: number, json: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(json));
    };
    // The control plane: GET /actors?namespace=…&name=…, with its token as a bearer.
    if (url.pathname === "/actors") {
      if (token && req.headers.authorization !== `Bearer ${token}`) return send(401, { group: "auth", code: "unauthorized", message: "Invalid token" });
      if (url.searchParams.get("namespace") !== namespace) return send(404, { group: "namespace", code: "not_found", message: "The namespace does not exist." });
      return send(200, { actors: [], pagination: { cursor: null } });
    }
    const m = url.pathname.match(/^\/gateway\/([^/]+)\/action\/([^/]+)$/);
    if (!m || req.method !== "POST") return send(404, { group: "guard", code: "not_found", message: "Not found" });
    if (token && req.headers["x-rivet-token"] !== token) return send(401, { group: "auth", code: "unauthorized", message: "Invalid token" });
    const [, name, action] = m.map(decodeURIComponent);
    const q = url.searchParams;
    if (q.get("rvt-namespace") !== namespace) return send(404, { group: "namespace", code: "not_found", message: "The namespace does not exist." });
    if (name !== actor) return send(404, { group: "actor", code: "not_found", message: "The actor does not exist or was destroyed." });
    const key = q.get("rvt-key");
    let a = actors.get(key);
    if (!a) {
      if (q.get("rvt-method") !== "getOrCreate") return send(404, { group: "actor", code: "not_found", message: "The actor does not exist or was destroyed." });
      if (!q.get("rvt-runner")) return send(400, { group: "guard", code: "query_invalid_params", message: "getOrCreate needs rvt-runner" });
      if (q.get("rvt-runner") !== pool) return send(400, { group: "actor", code: "no_runners_available", message: `No runners in pool ${q.get("rvt-runner")}` });
      actors.set(key, (a = { key, seq: 0, entries: [], live: {}, submitted: [] }));
    }
    if (failing.delete(action)) return send(500, { group: "core", code: "internal_error", message: "An internal error occurred" });
    const args = (body?.args || []) as Json[];
    const out = (output: unknown) => send(200, { output: output ?? null });
    if (action === "harness.root") return out({ id: ROOT });
    if (args[0] !== ROOT) return send(400, { group: "actor", code: "user_error", message: `Conversation ${args[0]} does not exist.` });
    if (action === "conversation.submit") {
      const draft = args[1];
      a.submitted.push(draft);
      const content = draft.content;
      const placed = append(a, "pi.user", { role: "user", content });
      const id = ++a.seq;
      if (a.live.run) a.live.run.inputs.push(id);
      else a.live = { run: { taskId: ++a.seq, inputs: [id], turns: 0 } };
      return out({ type: "input", id, conversationId: ROOT, status: "placed", entry: placed.id, ...(draft.requestId ? { requestId: draft.requestId } : {}) });
    }
    if (action === "conversation.watch") return out({ value: { conversation: { id: ROOT }, entries: a.entries.slice(-50), docs: { "pi.live": a.live } } });
    if (action === "conversation.entries") {
      const [, query, limit, cursor] = args;
      const from = cursor?.after != null ? cursor.after + 1 : query?.minEntryId ?? 0;
      const all = a.entries.filter((e) => e.id >= from);
      const items = all.slice(0, limit);
      return out({ items, ...(all.length > items.length ? { next: { after: items.at(-1).id } } : {}) });
    }
    if (action === "conversation.abort") {
      if (a.live.run) a.live = { runFailure: { taskId: a.live.run.taskId, inputs: a.live.run.inputs, reason: "aborted" } };
      return out(null);
    }
    send(400, { group: "actor", code: "action_not_found", message: `No action ${action}` });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const of = (key: string) => actors.get(key);
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    actors,
    failNext: (action: string) => failing.add(action),
    // What its model says: text, or a tool call (Pi's toolCall block), and what a tool gave back.
    say: (key: string, text: string) => append(of(key), "pi.assistant", { role: "assistant", content: [{ type: "text", text }], model: "claude-opus-5-5", stopReason: "stop" }),
    call: (key: string, id: string, name: string, args: Json) => append(of(key), "pi.assistant", { role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }], model: "claude-opus-5-5", stopReason: "toolUse" }),
    result: (key: string, id: string, name: string, output: string, isError = false) => append(of(key), "pi.tool-result", { role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text: output }], isError }),
    // The run ends: answered, or without an answer for `reason`.
    end: (key: string, reason?: string, detail?: string) => {
      const a = of(key);
      const run = a.live.run;
      a.live = reason && run ? { runFailure: { taskId: run.taskId, inputs: run.inputs, reason, ...(detail ? { detail } : {}) } } : {};
    },
    close: () => {
      server.closeAllConnections?.();
      server.close();
    },
  };
}
