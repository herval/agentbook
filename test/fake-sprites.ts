// A stand-in Fly.io Sprites API, for the Sprites tests: what agentbook's connector asks of it
// (server/integrations/connectors/sprites.ts), answered as api.sprites.dev/openapi.json?version=2026-12-01 says and as
// the real one did on 2026-12-15: a bearer token and a version header, JSON back, and a list of events, one a line,
// for start, stop and exec (a 200 even when the last one is an error). Tests never reach Fly.io.
//
// startSprites({ token, sprites }) -> { url, token, calls, sprites, files, started, set(opts), close() }
// - set({ log: { [name]: text } }): what reading .agentbook-build.log answers on one (none: it isn't there).
// - set({ noLimits }): an organization still on Sprites 1: no spend limits. set({ busyStart }): that many starts
//   answer 429 first.

import http from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeSprite {
  name: string;
  status: string;
  organization?: string;
  labels?: string[];
  config?: Record<string, unknown>;
  spend_limit?: { amount_cents: number; month_spend_cents: number | null; reached: boolean } | null;
  stop_reason?: { reason: string } | null;
  held?: number; // the last hold's ms
}
export interface SpritesCall {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  status?: string; // the Sprite's, as it was asked
}
export async function startSprites({ token = "fm2_test-token", sprites = [] }: { token?: string; sprites?: FakeSprite[] } = {}) {
  const calls: SpritesCall[] = [];
  const all = new Map<string, FakeSprite>(sprites.map((s) => [s.name, { ...s }]));
  const files = new Map<string, string>(); // "<name> <path>" -> content
  const started: { name: string; path: string; script: string }[] = [];
  let logs: Record<string, string> = {};
  let noLimits = false;
  let busyStart = 0;
  const server = http.createServer((req, res) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(body));
      };
      const events = (...list: unknown[]) => {
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        res.end(list.map((e) => `${JSON.stringify(e)}\n`).join(""));
      };
      const u = new URL(req.url, "http://x");
      const body = text ? JSON.parse(text) : null;
      const [, , name, verb] = u.pathname.split("/");
      const s = name ? all.get(name) : null;
      calls.push({ method: req.method, path: u.pathname, body, status: s?.status });
      if (req.headers.authorization !== `Bearer ${token}`) return json(401, { error: "authentication failed" });
      if (req.headers["sprites-api-version"] !== "2026-12-01") return json(409, { error: "this endpoint needs the 2026-12-01 version" });
      if (u.pathname === "/sprites" && req.method === "GET") {
        // A page at a time, two to a page, so paging is asked for.
        const list = [...all.values()];
        const from = Number(u.searchParams.get("continuation_token") || 0);
        const page = list.slice(from, from + 2);
        const more = from + 2 < list.length;
        return json(200, { org: "oscars-machines", sprites: page, has_more: more, next_continuation_token: more ? String(from + 2) : null });
      }
      if (u.pathname === "/sprites" && req.method === "POST") {
        if (all.has(body.name)) return json(409, { error: `A sprite named '${body.name}' already exists. Please choose a different name.`, code: "already_exists" });
        all.set(body.name, { name: body.name, status: body.start === false ? "cold" : "running", organization: "oscars-machines", labels: body.labels, config: body.config, spend_limit: null });
        return json(201, all.get(body.name));
      }
      if (!s) return json(404, { error: "sprite not found", code: "not_found" });
      if (!verb && req.method === "GET") return json(200, s);
      if (!verb && req.method === "DELETE") {
        all.delete(name);
        return json(200, {});
      }
      if (!verb && req.method === "PUT") {
        if (noLimits) return json(403, { error: "spend limits are not available here" });
        const cents = body.spend_limit.amount_cents;
        const spent = s.spend_limit?.month_spend_cents ?? null;
        s.spend_limit = { amount_cents: cents, month_spend_cents: spent, reached: spent != null && spent >= cents };
        if (!s.spend_limit.reached) s.stop_reason = null;
        return json(200, s);
      }
      const limited = () => events({ type: "error", error: { code: "sprite_spend_limit_reached", message: "This Sprite reached its spend limit.", details: {}, request_id: null } });
      switch (verb) {
        case "start":
          if (busyStart > 0) {
            busyStart--;
            return json(429, { error: { code: "rate_limited", message: "Too many requests", details: {}, request_id: null } }, { "retry-after": "1" });
          }
          if (s.spend_limit?.reached) return limited();
          s.status = "running";
          return events({ type: "sprite_status", status: "resuming" }, { type: "sprite_resumed", status: "running" });
        case "keep-awake":
          s.held = body.duration_ms;
          s.status = "running";
          return json(200, { auto_idle: true, idle_timeout_ms: 30000, keep_awake_until_ms: Date.now() + body.duration_ms, max_keep_awake_ms: 3600000 });
        case "exec": {
          if (s.spend_limit?.reached) return limited();
          s.status = "running";
          const command = String(body.command).replace(/^cd; /, "");
          const said = (stdout: string, exit_status = 0) => events({ type: "exec_status", accepted: "exec" }, { type: "exec", exit_status, stdout, stderr: "", truncated: false });
          let m: RegExpExecArray | null;
          if ((m = /^umask 077 && echo (\S+) \| base64 -d > (\S+) && \{ setsid nohup bash (\S+) .*& echo started; \}$/.exec(command))) {
            const script = Buffer.from(m[1], "base64").toString("utf8");
            files.set(`${name} ${m[2]}`, script);
            started.push({ name, path: m[3], script });
            return said("started\n");
          }
          if ((m = /^cat (\S+) 2>\/dev\/null \|\| \{ echo __agentbook_none__; \}$/.exec(command))) return said((m[1] === ".agentbook-build.log" ? logs[name] : files.get(`${name} ${m[1]}`)) ?? "__agentbook_none__\n");
          return said("", 127);
        }
        default:
          return json(404, { error: "not found", code: "not_found" });
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    token,
    calls,
    sprites: all,
    files,
    started,
    set(o: { log?: Record<string, string>; noLimits?: boolean; busyStart?: number }) {
      if (o.log) logs = { ...logs, ...o.log };
      if (o.noLimits !== undefined) noLimits = o.noLimits;
      if (o.busyStart !== undefined) busyStart = o.busyStart;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
