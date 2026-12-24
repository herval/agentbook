// What a step names, in parts, for its row to show by name (StepName.tsx): the word its title starts with, the file's
// name and folder, the page's title and host, or the MCP server's name and its tool's. Pure, so test/step-names.ts
// checks it.
import type { Step } from "../../lib/types.ts";

// The word the step's title starts with, when it's one that goes with what it names (transcript.ts describeTool).
const VERB = /^(Read|Edit|Write|Open) /;
const HOME = /^\/(?:Users|home)\/[^/]+(?=\/)/;
export const hostOf = (u: string) => {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return "";
  }
};

// A file's name and its folder: the folder in its thread's as the title has it, or, for one elsewhere (or one the title
// had to cut), from its path, home as ~ and only its last three folders.
function fileParts(st: Step, rest: string) {
  const p = st.path || "";
  const name = p.split("/").pop() || rest;
  let dir: string;
  if (!rest.includes("…") && !/^[/~]/.test(rest) && rest.endsWith(name)) dir = rest.slice(0, -name.length).replace(/\/$/, "");
  else {
    const parts = p.replace(HOME, "~").split("/").slice(0, -1);
    dir = parts.length > 4 ? `…/${parts.slice(-3).join("/")}` : parts.join("/");
  }
  return { name, dir };
}

export interface Named {
  verb: string;
  name: string;
  dir: string;
  page: boolean;
  server?: boolean;
}
// A call to an MCP server on Connectors: "Gmail search_threads", or "Ask to use Gmail send_message" of one that waits for
// your yes (transcript.ts seenTitle, askedTitle).
const ASKS = "Ask to use ";
function serverParts(st: Step): Named | null {
  const title = st.title || "";
  const verb = title.startsWith(ASKS) ? ASKS.trim() : "";
  const rest = verb ? title.slice(ASKS.length) : title;
  return rest.startsWith(`${st.server} `) ? { verb, name: st.server, dir: rest.slice(st.server.length + 1), page: false, server: true } : null;
}
// What a step names, in parts, or null for one that names nothing (or a title in other words).
export function namedOf(st: Step, title?: string | null): Named | null {
  if (st.kind === "tool" && st.server) return serverParts(st);
  if (st.kind !== "tool" || !(st.path || st.url)) return null;
  const m = VERB.exec(st.title || "");
  if (!m) return null;
  const rest = (st.title || "").slice(m[0].length);
  if (st.path) return { verb: m[1], ...fileParts(st, rest), page: false };
  const host = /^https?:\/\//i.test(st.url) ? hostOf(st.url) : ""; // a web page, nothing else a link could run
  if (!host) return null;
  const t = st.page || title;
  if (t) return { verb: m[1], name: t, dir: host, page: true };
  const where = st.url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
  return { verb: m[1], name: where.length > 70 ? `${where.slice(0, 69)}…` : where, dir: "", page: true };
}
