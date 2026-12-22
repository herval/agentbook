// Only the label travels with a step. The owner opens the view through the machine that saw the call.
export interface McpAppLabel {
  server: string;
  tool: string;
  title: string;
}

// A short-lived Claude Code connection. Neither the handle nor discovered views go into the step log.
export interface McpAppList {
  instance: string;
  apps: { step: string; label: McpAppLabel }[];
}

export interface McpAppCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface McpAppResult {
  content: unknown[];
  structuredContent?: unknown;
  _meta?: unknown;
  isError?: boolean;
}

export interface McpAppView {
  uri: string;
  ui?: Record<string, unknown>;
  html: string;
  tool: { name: string; title?: string; inputSchema: unknown; _meta?: unknown };
  input: Record<string, unknown>;
  result: McpAppResult;
  // Tools this particular view can ask for. The machine checks again on every call.
  tools: string[];
}

export const MCP_APP_VERSION = "2026-01-26";
export const APP_CALL_BYTES = 64 * 1024;
export const APP_MAX_HEIGHT = 780;

// Only explicit public HTTPS origins (and WSS for connections). Renderers never need an agentbook
// origin. Check twice: both the disclosure in the page and the HTTP policy use this same filter.
export interface AppNetwork {
  resourceDomains: string[];
  connectDomains: string[];
  frameDomains: string[];
}

export function appNetwork(value: unknown, host: string): AppNetwork {
  const csp = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const origins = (items: unknown, socket = false) => {
    const allowed = new Set<string>();
    for (const entry of Array.isArray(items) ? items : []) {
      if (typeof entry !== "string" || entry.length > 160 || !/^(?:https|wss):\/\//i.test(entry)) continue;
      let url: URL;
      try { url = new URL(entry); } catch { continue; }
      if (url.protocol !== "https:" && !(socket && url.protocol === "wss:")) continue;
      if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) continue;
      const domain = url.hostname;
      if (!/^(?:\*\.)?(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(domain) || /\.(?:local|localhost|internal|home|lan)$/.test(domain)) continue;
      if (host === domain || (domain.startsWith("*.") && host.endsWith(domain.slice(1)))) continue;
      allowed.add(url.origin);
      if (allowed.size === 12) break;
    }
    return [...allowed];
  };
  return { resourceDomains: origins(csp.resourceDomains), connectDomains: origins(csp.connectDomains, true), frameDomains: origins(csp.frameDomains) };
}
