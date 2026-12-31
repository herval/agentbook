// The turn a Hermes session is in, cut, whoever started it. ACP's cancel ends only one that its own client asked for, and a
// goal's rounds are Hermes's own: they run in the gateway every client of a Hermes home shares, and go on there while
// agentbook restarts. So agentbook joins that gateway, as any local client may: `hermes gateway attach` says where it
// is, with a ticket that's good once, for half a minute, and is never logged.
//
// An interrupt says nothing of the session's goal: one that was told to wait still waits.

import { execFile } from "node:child_process";
import { createRpc } from "../kit/rpc.ts";
import { WebSocketClient } from "../kit/ws.ts";

const PROTOCOL = "hermes-gateway-v1";
const WAIT_MS = 10e3;

interface Attached {
  url?: string;
  protocol?: string;
  protocols?: string[];
  // Why there's no gateway to join.
  message?: string;
}
interface HermesCommand {
  bin: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}

const attach = (h: HermesCommand) =>
  new Promise<Attached>((resolve, reject) => {
    execFile(h.bin, ["gateway", "attach", "--json", ...h.args], { env: h.env, timeout: WAIT_MS }, (e, stdout, stderr) => {
      let said: Attached = {};
      try {
        said = JSON.parse(stdout);
      } catch {}
      if (said.url && said.protocol === PROTOCOL) resolve(said);
      else reject(new Error(said.message || stderr.trim().split("\n").at(-1) || e?.message || "Hermes's gateway speaks another protocol."));
    });
  });

// Whether there was a turn to cut.
export async function cutTurn(h: HermesCommand, session: string): Promise<boolean> {
  const at = await attach(h);
  const ws = new WebSocketClient(at.url, { headers: { "Sec-WebSocket-Protocol": (at.protocols || []).join(", ") }, handshakeMs: WAIT_MS });
  // (What it asks its clients isn't this one's to answer.)
  const rpc = createRpc({ name: "Hermes's gateway", send: (json) => ws.send(json), onMessage: () => true });
  try {
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onmessage = (e) => rpc.line(String(e.data));
      ws.onerror = (e) => reject(new Error(e.message));
      ws.onclose = () => {
        const gone = new Error("Hermes's gateway hung up.");
        reject(gone);
        rpc.fail(gone);
      };
    });
    for (let tries = 3; ; tries--) {
      const now = await rpc.call<{ running?: boolean; execution_generation?: number }>("session.resume", { session_id: session, omit_messages: true }, WAIT_MS);
      if (!now?.running) return false;
      try {
        await rpc.call("session.interrupt", { session_id: session, execution_generation: now.execution_generation }, WAIT_MS);
        return true;
      } catch (e) {
        // That turn was over by then, and another may be on.
        if (tries <= 1 || !/stale_generation/.test(e.message)) throw e;
      }
    }
  } finally {
    ws.close();
  }
}
