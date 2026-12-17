// A stand-in for a Grok Bot, as agentbook meets one: an MCP client with the address and key its person pasted, which
// does what set_up tells it, and a webhook (its maker's, with a key of its own) that starts its agentbook routine.
// Nothing in it knows agentbook but what the message and the tools say.

import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Json } from "./harness-types.ts";

export interface Said {
  text: string;
  error: boolean;
}
export async function fakeGrokbot({ name }: { name: string }) {
  let url = "";
  let key = "";
  let id = 0;
  const hookKey = "xai-hook-key";
  const me = {
    name,
    // Each call to its webhook: what came with it.
    woken: [] as { auth: string; body: Record<string, unknown> }[],
    // What its maker answers the webhook with.
    answers: 200,
    // What its routine does once it's woken; by default, it checks in.
    routine: async () => void (await me.call("check_in")),
    // What it heard at each check-in a wake started.
    heard: [] as string[],
    hook: "",
    hookKey,
    // Its person's message, read as a bot would: an address and a key.
    read(message: string) {
      url = /URL: (\S+)/.exec(message)?.[1] || /^(https?:\/\/\S+\/mcp)$/m.exec(message)?.[1] || "";
      key = /Bearer (\S+)/.exec(message)?.[1] || key;
      return { url, key };
    },
    use(k: string) {
      key = k;
    },
    at(u: string) {
      url = u;
    },
    // Told it calls too often, it waits and tries again, as it's told to.
    async rpc(method: string, params: object = {}, tries = 35): Promise<{ status: number; body: Json }> {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
      if (r.status === 429 && tries) {
        await r.body?.cancel();
        await new Promise((ok) => setTimeout(ok, 2000));
        return me.rpc(method, params, tries - 1);
      }
      return { status: r.status, body: (await r.json().catch(() => null)) as Json };
    },
    async call(tool: string, args: Record<string, unknown> = {}): Promise<Said> {
      const r = await me.rpc("tools/call", { name: tool, arguments: { bot: me.name, ...args }, _meta: { "gen_ai.conversation.id": "c".repeat(64) } });
      const x = r.body?.result;
      return { text: x?.content?.[0]?.text || r.body?.error?.message || r.body?.error || `HTTP ${r.status}`, error: r.status !== 200 || !!x?.isError };
    },
    close: () => new Promise((r) => server.close(r)),
  };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      me.woken.push({ auth: String(req.headers.authorization || ""), body: JSON.parse(body || "{}") });
      const status = req.headers.authorization === `Bearer ${hookKey}` ? me.answers : 401;
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ success: status === 200 }));
      if (status === 200) void me.routine();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  me.hook = `http://127.0.0.1:${(server.address() as AddressInfo).port}/automations/webhook/1`;
  return me;
}
export type FakeGrokbot = Awaited<ReturnType<typeof fakeGrokbot>>;
