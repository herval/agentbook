// Injected only in the configured Agentbook tab's isolated world. No page
// events, DOM mailbox, exported globals or access to cookies from the panel.
import { signWithPasskey } from "../web/lib/passkey-sign.ts";

export interface Call {
  origin: string;
  user?: string;
  path: string;
  body?: object;
  focused?: boolean;
}
export interface BookReply {
  status: number;
  data: { error?: string; [key: string]: unknown };
}

async function serve({ origin, user, path, body, focused }: Call): Promise<BookReply> {
  const method = body ? "POST" : "GET";
  const valid = method === "GET" ? /^\/api\/(browser|q\/thread\/[^/]+)$/ : /^\/api\/(launch|sessions\/[^/]+\/(messages|stop)|questions\/[^/]+\/answer|browser\/[^/]+)$/;
  if (origin !== location.origin || location.pathname !== "/" || !valid.test(new URL(path, origin).pathname) || (path !== "/api/browser" && !user)) throw new Error("Reconnect Agentbook.");
  const send = (payload?: object) => fetch(new URL(path, origin), {
    method, mode: "same-origin", redirect: "error", cache: "no-store",
    headers: { "content-type": "application/json", ...(user ? { "x-agentbook-user": user } : {}) },
    body: payload && JSON.stringify(payload),
  });
  let res = await send(body);
  let data = await res.json();
  if (res.status === 428 && data.sign && body) {
    // Ask on the Agentbook origin where the passkey was registered. The
    // signature and challenge stay here, even when this tab is in back.
    if (!focused) return { status: 428, data: {} };
    let sig;
    try {
      sig = await signWithPasskey(data.sign, data.keys);
    } catch (e) {
      return { status: 400, data: { error: e.message } };
    }
    res = await send({ ...body, signed: { envelope: data.sign, sig } });
    data = await res.json();
  }
  return { status: res.status, data };
}

// Only the bundled panel and the worker that owns an explicitly approved
// run may call the bridge. Never accept a call from an injected page script.
const viewer = (sender?: chrome.runtime.MessageSender) =>
  sender?.id === chrome.runtime.id && (sender.url === chrome.runtime.getURL("panel.html") ||
    (!sender.tab && sender.url === chrome.runtime.getURL("worker.js")));

const bridge = globalThis as typeof globalThis & { agentbookBridge?: boolean };
if (!bridge.agentbookBridge && location.pathname === "/" && window === top) {
  bridge.agentbookBridge = true;
  chrome.runtime.onMessage.addListener((call: Call, sender, reply) => {
    if (!viewer(sender)) return;
    void serve(call).then(reply, (e) => reply({ status: 0, data: { error: e.message } }));
    return true;
  });
  // The panel is another viewer of one thread, with a separate stream. Never
  // replace what the full page is watching. No listener on window or the DOM.
  chrome.runtime.onConnect.addListener((port) => {
    if (!viewer(port.sender) || port.name !== location.origin) return port.disconnect();
    const url = new URL("/api/live/ws", location.origin);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    socket.onmessage = ({ data }) => {
      const frame = JSON.parse(data);
      if (["hello", "put", "del", "messages", "live"].includes(frame.event)) port.postMessage(frame);
    };
    socket.onclose = () => port.disconnect();
    port.onDisconnect.addListener(() => {
      socket.onmessage = socket.onclose = null;
      socket.close();
    });
  });
}
