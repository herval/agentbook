// What a bot reads of its person's agentbook (botserver/tools.ts's list and read): the pages, docs, groups and threads it
// may see, as text. The server says which (askFor in server/api/cli.ts, asked as this bot), as for any agent; this only
// asks, and puts the answer in words that name a bot's own tools.

import type { BotHost } from "./bot.ts";
import { no } from "./store.ts";

// What a read gives at most, and where the next one goes on.
const PART = 40000;
export const part = (text: string, from: unknown): string => {
  const at = Math.max(0, Math.floor(Number(from) || 0));
  const next = at + PART;
  return `${text.slice(at, next)}${next < text.length ? `\n\n(There's more: read again with from ${next}.)` : ""}`;
};
// Why agentbook said no, without the names of tools a bot doesn't have.
export const whyNot = (r: { error?: string; status?: number }): string => (r.status && r.status < 500 ? String(r.error).replace(/\s*\bab_\w+[^.]*\./g, "") : "agentbook's page can't be reached just now. Try again at your next check-in.");

type Row = Record<string, unknown>;
const rows = (x: unknown): Row[] => (Array.isArray(x) ? (x as Row[]) : []);
const said = (c: Row) => rows(c.messages).map((m) => `  ${m.who}: ${m.text}`);
const day = (x: unknown) => String(x || "").slice(0, 10);

export type Ask = (route: string, body: Row) => Promise<Row & { error?: string; status?: number }>;
// Asked as this bot: the server goes by what it's on.
export const askAs = (host: BotHost, agent: string): Ask => (route, body) => host.server("POST", route, { ...body, post: null, agent });

export async function listed(ask: Ask): Promise<string> {
  const [pages, docs, groups] = await Promise.all([ask("/pages/list", {}), ask("/notes/list", {}), ask("/group/list", { named: true })]);
  const bad = [pages, docs, groups].find((r) => r.error);
  if (bad) return no(whyNot(bad));
  const may = (x: Row) => (x.can_comment === false ? "read only" : "you can comment");
  const block = (name: string, list: string[]) => (list.length ? `${name}:\n${list.map((l) => `- ${l}`).join("\n")}` : "");
  const all = [
    block("Groups", rows(groups.groups).map((g) => `"${g.name}" (group "${g.id}")`)),
    block("Pages", rows(pages.pages).map((p) => `"${p.title}" (page "${p.id}"), ${may(p)}, changed ${day(p.updated)}`)),
    block("Docs", rows(docs.notes).map((n) => `"${n.title}" (doc "${n.id}"), ${may(n)}, changed ${day(n.updated)}`)),
  ].filter(Boolean);
  return all.length ? all.join("\n\n") : "You're on no group, page or doc yet, and none is public. Your person puts you on one by naming you with @ in a comment there, or in a message to you.";
}

export interface Wants {
  page: string;
  doc: string;
  group: string;
  thread: string;
  file: string;
  from: unknown;
}
export async function readAs(ask: Ask, w: Wants): Promise<string> {
  const ok = async (route: string, body: Row) => {
    const r = await ask(route, body);
    return r.error ? no(whyNot(r)) : r;
  };
  if (w.doc) {
    const n = await ok("/notes/read", { note: w.doc });
    const comments = rows(n.comments).map((c) => [`- comment "${c.id}", ${c.spot ? `at the line: ${c.spot}` : c.quote ? `on "${c.quote}"` : "on the whole doc"}:`, ...said(c), ...rows(c.suggestions).map((s) => `  (suggested: "${s.find}" -> "${s.replace}", ${s.state})`)].join("\n"));
    return part(
      [
        `"${n.title}" (doc "${n.id}"), ${n.person}'s. ${n.can_comment === false ? "You can read it, not comment on it." : "You can comment on it, and suggest edits."} ${n.url}`,
        n.instructions ? `How its people want it kept:\n${n.instructions}` : "",
        String(n.text || ""),
        comments.length ? `Open comments:\n${comments.join("\n")}` : "No open comments.",
      ]
        .filter(Boolean)
        .join("\n\n"),
      w.from,
    );
  }
  if (w.page) {
    const p = await ok("/pages/read", { page: w.page, ...(w.file ? { file: w.file } : {}), ...(w.from ? { offset: Number(w.from) || 0 } : {}) });
    const { id, title, url, can_comment, comments, text, versions, kept_by, can_edit: _, cells: __, role: ___, next_offset, offset, total, ...rest } = p;
    const sheets = rows(p.sheets).map((s) => String(s.name));
    // A sheet of a Sheet, by its name: its cells.
    const cells = w.file && sheets.includes(w.file) ? await ok("/artifacts/sheet", { page: w.page, sheet: w.file }) : null;
    const head = [
      `"${title}" (page "${id}"), kept by ${(kept_by as string[] | undefined)?.join(", ") || "nobody"}. ${can_comment === false ? "You can read it, not comment on it." : "You can comment on it."} ${url}`,
      rows(versions).length ? `Latest: ${rows(versions).slice(0, 3).map((v) => `${day(v.at)}, ${v.summary || "changed"}`).join("; ")}` : "",
      rows(comments).length ? `Open comments:\n${rows(comments).map((c) => [`- comment "${c.id}", on ${c.title ? `"${c.title}" (${c.on})` : c.on}:`, ...said(c)].join("\n")).join("\n")}` : "",
      sheets.length ? `Its sheets: ${sheets.join(", ")}. Read one with file, its name.` : "",
    ].filter(Boolean);
    if (cells) return part([...head, JSON.stringify(cells, null, 1)].join("\n\n"), w.from);
    // An app's file comes a part at a time from the server.
    if (typeof text === "string") return [...head, `Its files: ${rows(p.files).map((f) => f.path).join(", ")}`, `${p.file}${offset ? ` from ${offset}` : ""}:\n${text}`, next_offset ? `(There's more: read again with from ${next_offset}, of ${total}.)` : ""].filter(Boolean).join("\n\n");
    return part([...head, JSON.stringify(rest, null, 1)].join("\n\n"), w.from);
  }
  if (w.group) return part(String((await ok("/group/read", { gid: w.group, ...(w.thread ? { thread: w.thread } : {}), ...(w.file ? { file: w.file } : {}) })).text || ""), w.from);
  return part(String((await ok("/thread/read", { thread: w.thread })).text || ""), w.from);
}
