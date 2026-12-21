// Runs only in the isolated world of an Agentbook document. The profile
// credential never enters this tab, including when a passkey is required.
import { signWithPasskey } from "../web/lib/passkey-sign.ts";

export interface Challenge {
  kind: string;
  id?: string;
  user?: string;
  extension?: string;
  origin?: string;
}

export type Call = { origin: string } & (
  | { op: "account" }
  | { op: "authorize"; user: string; username: string; id: string; focused?: boolean }
  | { op: "sign"; sign: Challenge; keys: string[] }
);
export interface BookReply {
  status: number;
  data: { error?: string; sign?: Challenge; keys?: string[]; [key: string]: unknown };
}

async function serve(call: Call): Promise<BookReply> {
  const { origin } = call;
  if (origin !== location.origin || location.pathname !== "/") throw new Error("Reopen Agentbook.");
  if (call.op === "sign") {
    if (!["post.start", "post.deliver", "post.answer", "post.stop"].includes(call.sign?.kind)) throw new Error("Unknown signing request.");
    const sig = await signWithPasskey(call.sign, call.keys);
    return { status: 200, data: { sig } };
  }
  const send = async (signed?: object) => {
    const approve = call.op === "authorize";
    const res = await fetch(new URL("/api/browsers/" + call.op, origin), {
      method: approve ? "POST" : "GET", mode: "same-origin", redirect: "error", cache: "no-store",
      headers: approve ? { "content-type": "application/json", "x-agentbook-user": call.user } : {},
      body: approve ? JSON.stringify({ id: call.id, extension: chrome.runtime.id, signed }) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const result = await send();
  if (result.status !== 428 || call.op !== "authorize") return result;
  if (!call.focused) return { status: 428, data: {} };
  const { sign, keys } = result.data;
  if (sign?.kind !== "browser.connect" || sign.user !== call.username || sign.id !== call.id ||
      sign.extension !== chrome.runtime.id || sign.origin !== origin) throw new Error("Account changed. Connect again.");
  return send({ envelope: sign, sig: await signWithPasskey(sign, keys) });
}

const bridge = globalThis as typeof globalThis & { agentbookBridge?: boolean };
if (!bridge.agentbookBridge && location.pathname === "/" && window === top) {
  bridge.agentbookBridge = true;
  chrome.runtime.onMessage.addListener((call: Call, sender, reply) => {
    if (sender.id !== chrome.runtime.id || (sender.url !== chrome.runtime.getURL("panel.html") &&
        (sender.tab || sender.url !== chrome.runtime.getURL("worker.js")))) return;
    if (!["account", "authorize", "sign"].includes(call?.op)) return;
    void serve(call).then(reply, (e) => reply({ status: 400, data: { error: e.message } }));
    return true;
  });
}
