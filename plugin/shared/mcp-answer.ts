// What an MCP server's tool answered, as an agent is handed it: by agentbook-server for the servers at an address
// (server/integrations/mcp.ts), by agentbook-cli for the ones that are programs (plugin/cli/mcp-local.ts).

import type { McpAnswer } from "./mcp-client.ts";
import type { McpFileOut, McpReply } from "./mcp-servers.ts";

const FILES_MAX = 20 * 1048576; // of an answer's pictures and files, in all
const TEXT_MOST = 4 * 1048576; // characters of an answer, in all
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/svg+xml": "svg", "audio/mpeg": "mp3", "audio/wav": "wav", "text/plain": "txt", "text/markdown": "md", "text/csv": "csv", "text/html": "html", "application/json": "json", "application/pdf": "pdf", "application/octet-stream": "bin" };
const extOf = (type: string) => EXT[type] || type.split("/")[1]?.replace(/^x-|\+.*$/g, "").replace(/[^\w]/g, "").slice(0, 8) || "bin";

// An answer's pieces: its words together, and its pictures, sounds and files, up to what an answer may carry.
export function answerPieces(tool: string, out: McpAnswer): Pick<McpReply, "text" | "json" | "files" | "notes"> {
  const said: string[] = [];
  const files: McpFileOut[] = [];
  const notes: string[] = [];
  let bytes = 0;
  const keep = (name: string, type: string, data: string) => {
    bytes += (data.length * 3) / 4;
    if (bytes > FILES_MAX) return void notes.push(`${name} is left out: with it, the answer is over ${FILES_MAX / 1048576} MB of files.`);
    files.push({ name, type, data });
  };
  for (const p of out.content) {
    const type = String(p.mimeType || p.resource?.mimeType || "application/octet-stream").slice(0, 100);
    if (p.type === "text" && typeof p.text === "string") said.push(p.text);
    else if ((p.type === "image" || p.type === "audio") && typeof p.data === "string") keep(`${tool}${files.length ? `-${files.length + 1}` : ""}.${extOf(type)}`, type, p.data);
    else if (p.type === "resource_link" && p.uri) said.push(`${p.title || p.name || "Link"}: ${p.uri}${p.description ? ` (${p.description})` : ""}`);
    else if (p.type === "resource" && typeof p.resource?.text === "string") said.push(`${p.resource.uri ? `${p.resource.uri}:\n` : ""}${p.resource.text}`);
    else if (p.type === "resource" && typeof p.resource?.blob === "string") keep(String(p.resource.uri || "").split(/[?#]/)[0].split("/").pop().slice(0, 100) || `${tool}.${extOf(type)}`, type, p.resource.blob);
  }
  let text = said.join("\n\n");
  if (text.length > TEXT_MOST) {
    notes.push(`The answer is ${text.length.toLocaleString("en")} characters, and only the first ${TEXT_MOST.toLocaleString("en")} came.`);
    text = text.slice(0, TEXT_MOST);
  }
  return { ...(text ? { text } : out.structured != null ? { json: out.structured } : {}), ...(files.length ? { files } : {}), ...(notes.length ? { notes } : {}) };
}
