// Open Relics MCP Apps draft. The three files travel together. No network or live tool access, even
// when the saved app is opened on its original machine. Never persist the private result _meta.
import { MCP_APP_VERSION } from "../../../plugin/shared/mcp-apps.ts";
import type { McpAppView } from "../../../plugin/shared/mcp-apps.ts";

const player = `<!doctype html><meta charset="utf-8"><title>Saved app</title>
<style>html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block}</style>
<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="Saved app"></iframe>
<script>
const frame = document.querySelector("iframe");
const host = window.relic || window.agentbook || {};
const saved = fetch("mcp-app.json").then(r => r.json());
const send = m => frame.contentWindow.postMessage({jsonrpc:"2.0", ...m}, "*");
let initialized = false;
addEventListener("message", async ({source, data:m}) => {
  if (source !== frame.contentWindow || m?.jsonrpc !== "2.0") return;
  const s = await saved, {id, method, params:p} = m;
  const reply = result => send({id,result});
  if (method === "ui/initialize") {
    initialized = true;
    return reply({protocolVersion:s.spec,hostInfo:{name:"Open Relics",version:"1.0"},
      hostCapabilities:{...(host.open && {openLinks:{}}),...(host.ask && {message:{text:{}}})},
      hostContext:{displayMode:"inline",availableDisplayModes:["inline"],theme:matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light",toolInfo:{tool:s.tool}}});
  }
  if (initialized && method === "ui/notifications/initialized") {
    send({method:"ui/notifications/tool-input",params:{arguments:s.arguments}});
    return send({method:"ui/notifications/tool-result",params:s.result});
  }
  if (id == null) return;
  if (method === "tools/call") return reply({isError:true,content:[{type:"text",text:"Saved "+s.at.slice(0,10)+". Live tools are only available in the thread."}]});
  if (method === "ui/message" && host.ask) {
    const text = [].concat(p?.content || []).filter(x => x?.type==="text").map(x => x.text).join("\\n");
    if (text && navigator.userActivation?.isActive) { host.ask(text); return reply({}); }
  }
  if (method === "ui/open-link" && host.open && typeof p?.url === "string" && p.url.startsWith("https://") && navigator.userActivation?.isActive) { host.open(p.url); return reply({}); }
  send({id,error:{code:-32601,message:"Unavailable in saved apps."}});
});
frame.src = "mcp-app.html";
</script>`;

export function keptApp(view: McpAppView, server: string) {
  const { content, structuredContent, isError } = view.result;
  const { name, inputSchema } = view.tool;
  const data = {
    spec: MCP_APP_VERSION, server: { name: server }, at: new Date().toISOString(),
    uri: view.uri, ui: view.ui, tool: { name, inputSchema }, arguments: view.input,
    result: { content, structuredContent, isError },
  };
  return { "index.html": player, "mcp-app.html": view.html, "mcp-app.json": JSON.stringify(data) };
}
