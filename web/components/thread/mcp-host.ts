// MCP Apps host (2026-01-26). The only entry point from the sandbox is this frame's WindowProxy.
// The frame gets a response to a tool call only after approval in agentbook's own chrome.
import { APP_CALL_BYTES, APP_MAX_HEIGHT, MCP_APP_VERSION, appNetwork } from "../../../plugin/shared/mcp-apps.ts";
import type { McpAppCall, McpAppView } from "../../../plugin/shared/mcp-apps.ts";
import { openWeb } from "../../lib/links.ts";
import { effectiveTheme, onThemeChange } from "../../lib/theme.ts";

type Action = { call: McpAppCall } | { text: string } | { link: string };
export type AppAction = Action & { answer: (allow: boolean) => void };
interface Host {
  confirm: (action: AppAction | null) => void;
  call: (call: McpAppCall) => Promise<unknown>;
  draft: (text: string) => void;
  fail: (message: string) => void;
}

export function hostApp(frame: HTMLIFrameElement, view: McpAppView, online: boolean, host: Host) {
  const csp = appNetwork(online ? view.ui?.csp : null, location.hostname);
  let stage: "proxy" | "start" | "init" | "live" | "closed" = "proxy";
  let pending = false;
  const send = (msg: object) => {
    if (stage !== "closed") frame.contentWindow?.postMessage({ jsonrpc: "2.0", ...msg }, "*");
  };
  const context = () => ({
    theme: effectiveTheme(), displayMode: "inline", availableDisplayModes: ["inline"], locale: navigator.language,
    platform: "web", containerDimensions: { width: frame.clientWidth, maxHeight: APP_MAX_HEIGHT },
  });
  const timer = setTimeout(() => host.fail("The app didn't start."), 15000);
  function receive(e: MessageEvent) {
    if (stage === "closed" || !e.source || e.source !== frame.contentWindow || e.origin !== "null") return;
    const msg = e.data;
    if (msg?.jsonrpc !== "2.0" || typeof msg.method !== "string") return;
    const { id, method } = msg;
    const p = msg.params || {};
    const reply = (result: unknown) => send({ id, result });
    const error = (code: number, message: string) => send({ id, error: { code, message } });
    if (stage === "proxy" && method === "ui/notifications/sandbox-proxy-ready") {
      stage = "start";
      return send({ method: "ui/notifications/sandbox-resource-ready", params: { html: view.html } });
    }
    if (stage === "init" && method === "ui/notifications/initialized") {
      stage = "live";
      clearTimeout(timer);
      send({ method: "ui/notifications/tool-input", params: { arguments: view.input } });
      send({ method: "ui/notifications/tool-result", params: view.result });
      return;
    }
    if (stage === "live" && method === "ui/notifications/size-changed" && Number.isFinite(p.height)) {
      frame.style.height = Math.min(APP_MAX_HEIGHT, Math.max(80, Math.ceil(p.height))) + "px";
      return;
    }
    if (typeof id !== "string" && !Number.isSafeInteger(id)) return;
    if (method === "ping") return reply({});
    if (stage === "start" && method === "ui/initialize") {
      stage = "init";
      return reply({
        protocolVersion: MCP_APP_VERSION,
        hostInfo: { name: "agentbook", version: "1.0" },
        hostCapabilities: { ...(view.tools.length ? { serverTools: {} } : {}), message: { text: {} }, openLinks: {}, sandbox: { csp, permissions: {} } },
        hostContext: { ...context(), toolInfo: { tool: view.tool } },
      });
    }
    if (stage !== "live") return error(-32600, "The app hasn't initialized.");
    if (method === "ui/request-display-mode") return reply({ mode: "inline" });
    if (pending) return error(-32000, "Another request is pending.");
    let action: Action;
    if (method === "tools/call") {
      if (!view.tools.includes(p.name)) return error(-32602, "Tool unavailable to this app.");
      // Only JSON values reach the confirmation and the machine. Reject cyclic or oversized data.
      try {
        const args = p.arguments === undefined ? {} : p.arguments;
        if (!args || typeof args !== "object" || Array.isArray(args)) throw Error();
        const json = JSON.stringify({ name: p.name, arguments: args });
        if (new TextEncoder().encode(json).length > APP_CALL_BYTES) throw Error();
        action = { call: JSON.parse(json) };
      } catch {
        return error(-32602, "Invalid tool arguments.");
      }
    } else if (method === "ui/message") {
      const blocks = Array.isArray(p.content) ? p.content : [p.content];
      if (blocks.some((x) => x?.type !== "text" || typeof x.text !== "string")) return error(-32602, "Expected text.");
      const text = blocks.map((x) => x.text).join("\n").trim();
      if (!text || text.length > 12000) return error(-32602, "Invalid draft.");
      action = { text };
    } else if (method === "ui/open-link") {
      const url = typeof p.url === "string" && p.url.length <= 2000 && URL.canParse(p.url) && new URL(p.url);
      if (!url || url.protocol !== "https:" || url.username || url.password) return error(-32602, "Expected an HTTPS link.");
      action = { link: url.href };
    } else return error(-32601, "Unsupported method.");
    pending = true;
    let answered = false;
    host.confirm({ ...action, answer: async (allow) => {
      if (answered || stage !== "live") return;
      answered = true;
      host.confirm(null);
      try {
        if (!allow) return error(-32000, "Declined.");
        if ("call" in action) return reply(await host.call(action.call));
        if ("text" in action) host.draft(action.text);
        else openWeb(action.link);
        reply({});
      } catch (e) {
        error(-32000, e.message);
      } finally {
        pending = false;
      }
    } });
  }
  const update = () => {
    if (stage === "live") send({ method: "ui/notifications/host-context-changed", params: context() });
  };
  let width = frame.clientWidth;
  const observer = new ResizeObserver(() => {
    if (width === frame.clientWidth) return;
    width = frame.clientWidth;
    update();
  });
  observer.observe(frame);
  const off = onThemeChange(update);
  window.addEventListener("message", receive);
  const url = new URL("/api/mcp-apps/sandbox", location.origin);
  for (const [key, domains] of Object.entries(csp)) for (const domain of domains) url.searchParams.append(key, domain);
  frame.src = url.href;
  return () => {
    if (stage === "live") send({ id: "close", method: "ui/resource-teardown", params: {} });
    stage = "closed";
    clearTimeout(timer);
    off();
    observer.disconnect();
    window.removeEventListener("message", receive);
  };
}
