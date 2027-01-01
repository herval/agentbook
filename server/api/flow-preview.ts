// Never evaluate a draft in the page or on the server. An opaque-origin
// frame boots one module worker, passes only the fixtures, and relays one
// bounded JSON result on a private port. No user text goes into this HTML.
import crypto from "node:crypto";
import type { Res } from "../core/http.ts";

const worker = String.raw`
self.onmessage = async ({ data }) => {
  const { code, reach, sample } = data;
  const send = self.postMessage.bind(self);
  const requests = [], log = [];
  const record = (...parts) => {
    if (log.length < 100) log.push(parts.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ").slice(0, 1024));
  };
  const fixture = (name, args, allowed = true) => {
    if (requests.length >= 50) throw Error("Preview stopped after 50 requests.");
    requests.push({ name, args });
    if (!allowed) throw Error("Access denied for " + name + ".");
    if (!Object.hasOwn(sample.replies || {}, name)) throw Error("Add a sample response for " + name + ".");
    return sample.replies[name];
  };
  const context = {
    now: new Date(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    memo: sample.memo || {}, page: sample.page || {}, last: null, input: sample.input ?? null,
    event: sample.event || null, live: false, filters: {}, ranges: {}, params: {}, log: record,
    sh: async (command, args = []) => fixture("sh " + command, args, reach.commands.includes(command)),
    tool: async (server, tool, args = {}) => fixture(server + "/" + tool, args, reach.tools.includes(server + "/" + tool))
  };
  for (const key of ["log","warn","error","info","debug"]) console[key] = record;
  self.fetch = async (url, options = {}) => {
    const value = fixture("fetch " + (url.url || url), options);
    return new Response(typeof value === "string" ? value : JSON.stringify(value));
  };
  try {
    const url = URL.createObjectURL(new Blob([code], {type:"text/javascript"}));
    const mod = await import(url);
    if (typeof mod.default !== "function") throw Error("Export a default function.");
    const out = await mod.default(context);
    send(JSON.stringify({ok:true, out, memo:context.memo, requests, log}));
  } catch (e) {
    send(JSON.stringify({error:String(e?.message || e), requests, log}));
  }
};`;

export function serveStepPreview(res: Res) {
  const nonce = crypto.randomBytes(24).toString("base64");
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "content-security-policy": `sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}' blob:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
  });
  res.end(`<!doctype html><meta charset="utf-8"><script nonce="${nonce}">
    addEventListener("message", e => {
      if (e.source !== parent || parent === window || !e.ports[0]) return;
      const port = e.ports[0];
      const w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}], {type:"text/javascript"})));
      const end = value => { w.terminate(); port.postMessage(value); port.close(); };
      w.onmessage = ({data}) => end(typeof data === "string" && data.length <= 262144 ? data : '{"error":"Preview exceeds 256 KB."}');
      w.onerror = event => end(JSON.stringify({error:event.message || "Preview failed to start."}));
      w.postMessage(e.data);
    }, { once: true });
  </script>`);
}
