// A live MCP App belongs to the owner of the tool connection. Never accept a server, HTML or
// a resource URI from the browser. The runtime resolves everything from the original call.
import { APP_CALL_BYTES, appNetwork } from "../../plugin/shared/mcp-apps.ts";
import type { McpAppCall } from "../../plugin/shared/mcp-apps.ts";
import { postOr404 } from "../core/follows.ts";
import { fail, readBody, route } from "../core/http.ts";
import { steer } from "../core/commands.ts";
import { relay } from "../core/state.ts";
import { NO_RTC_JS, ONLY_HERE } from "../frame-out.ts";

route("POST", "/api/sessions/:id/mcp-app", async (req, res, { params }) => {
  const p = postOr404(req, res, params.id, "own");
  if (!p) return;
  const { step, call, find, instance } = await readBody<{ step?: string; call?: McpAppCall; find?: boolean; instance?: string }>(req);
  if (find !== undefined && typeof find !== "boolean") return fail(res, 400, "Invalid app request.");
  if (find ? step !== undefined || call !== undefined || instance !== undefined : typeof step !== "string" || !step || step.length > 300)
    return fail(res, 400, "Choose an app in the thread.");
  if (instance !== undefined && (typeof instance !== "string" || !instance || instance.length > 80)) return fail(res, 400, "Invalid app connection.");
  if (call !== undefined && (!call || typeof call.name !== "string" || !call.name || !call.arguments || typeof call.arguments !== "object" || Array.isArray(call.arguments) || Buffer.byteLength(JSON.stringify(call)) > APP_CALL_BYTES))
    return fail(res, 400, "Invalid app request.");
  if (!relay.online(p.D)) return fail(res, 503, p.D.name + " is offline.");
  res.setHeader("cache-control", "no-store");
  const args = find === true ? { find: true } : { step, ...(call ? { call } : {}), ...(instance ? { instance } : {}) };
  await steer(req, res, p.D, "post.mcp_app", { post: p.local, ...args }, { wait: 95e3 });
});

// The trusted proxy and its untrusted child each have a different opaque origin. No same-origin
// permission, including when agentbook runs locally. The parent only exchanges messages with the
// proxy. Never accept a sandbox instruction from the child or forward traffic from another window.
const proxy = `<!doctype html><meta charset="utf-8"><style>
html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block}
</style><script>
const frame = document.createElement("iframe");
frame.sandbox = "allow-scripts";
frame.referrerPolicy = "no-referrer";
frame.title = "MCP app";
addEventListener("message", ({source, data}) => {
  if (!data || data.jsonrpc !== "2.0") return;
  const setup = String(data.method || "").startsWith("ui/notifications/sandbox-");
  if (source === parent) {
    if (!setup) return frame.contentWindow?.postMessage(data, "*");
    if (frame.isConnected || data.method !== "ui/notifications/sandbox-resource-ready") return;
    const html = data.params.html.replace(/^\\s*<!doctype html>/i, "");
    frame.srcdoc = '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><script>' + ${JSON.stringify(NO_RTC_JS)} + '<\\/script>' + html;
    document.body.append(frame);
  } else if (source && source === frame.contentWindow && !setup) parent.postMessage(data, "*");
});
if (parent !== window) parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/sandbox-proxy-ready", params: {} }, "*");
</script><body>`;

route("GET", "/api/mcp-apps/sandbox", (req, res, { query }) => {
  const granted = appNetwork({
    resourceDomains: query.getAll("resourceDomains"),
    connectDomains: query.getAll("connectDomains"),
    frameDomains: query.getAll("frameDomains"),
  }, String(req.headers.host || "").split(":")[0].toLowerCase());
  const resources = granted.resourceDomains.join(" ");
  // Limit connections outside CSP too (preconnect, WebRTC and navigation). No redirect grants.
  const sites = [...new Set(Object.values(granted).flat())];
  const network = sites.map((origin) => JSON.stringify(origin + "/*")).join(" ");
  const csp = [
    "sandbox allow-scripts", "default-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'",
    "script-src 'unsafe-inline' " + resources, "style-src 'unsafe-inline' " + resources, "img-src data: blob: " + resources,
    "media-src data: blob: " + resources, "font-src data: " + resources,
    "connect-src " + (granted.connectDomains.join(" ") || "'none'"),
    "frame-src " + (granted.frameDomains.join(" ") || "'none'"),
  ];
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": csp.join("; "),
    "cache-control": "no-store",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=()",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    ...(network ? { "connection-allowlist": "(" + network + ")" } : ONLY_HERE),
  });
  res.end(proxy);
});
