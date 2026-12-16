// What's kept in ChatGPT (its pages and its sites), read for Import on the Artifacts page (design/chatgpt-imports.md).
//
// ChatGPT has no way in for another app, but Codex has one: its app server hands a client the tools of the person's own
// ChatGPT connectors (the `codex_apps` server), signed in as they are in Codex. So this runs a `codex app-server` of its
// own, over its stdio, apart from the daemon agentbook's threads run in; starts a thread that's kept nowhere and never
// given a turn, so no model is asked and nothing shows in Codex; and calls those tools in it.
//
// - Only what reads. The same connectors can write, share and delete, so this calls the tools in READS and no other, and
//   each only while Codex says it's read-only.
// - Only when its person opens Import or picks something there, on one of their own pages (server/api/chatgpt.ts): an
//   agent has no way to ask for it.
// - It goes a minute after the last call.
//
// A site's code isn't handed over by any tool that only reads. It's where it was made, though: in a folder on this
// machine, when it was made in Codex here (siteFolder).

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { agentEnvironment } from "./agent-context.ts";
import { cleanEnv } from "../lib/common.ts";
import { ARTIFACT_INDEX } from "../shared/artifacts.ts";
import { GPT_PAGES_MAX, gptPageOf } from "../shared/chatgpt.ts";
import type { GptItem, GptList } from "../shared/chatgpt.ts";
import { docOfPage, refsOf } from "./chatgpt-page.ts";
import type { GptBlock, PageOut, Ref } from "./chatgpt-page.ts";
import { createRpc } from "./runtimes/kit/rpc.ts";
import type { Rpc } from "./runtimes/kit/rpc.ts";
import { onPath } from "./runtimes/kit/spawn.ts";

type Obj = Record<string, any>;
const READS = ["chatgpt_space.list_pages", "chatgpt_space.list_spaces", "chatgpt_space.read_page", "chatgpt_space.read_page_reference", "chatgpt_space.list_page_comments", "sites.list_sites"] as const;
type Read = (typeof READS)[number];
const IDLE_MS = Number(process.env.AGENTBOOK_CHATGPT_IDLE_MS || 60e3);
const CALL_MS = 60e3;
const PAGES_LISTED = 500;
const REFS_MAX = 200; // the files one page brings
const AT_ONCE = 4;

// What went wrong, as its person reads it.
export class Why extends Error {}
const why = (e: unknown) => (e instanceof Why ? e.message : `ChatGPT didn't answer: ${String((e as Error)?.message || e).split("\n")[0].replace(/^tool call failed for `[^`]*`:\s*/, "").slice(0, 160)}`);

interface Open {
  child: ChildProcess;
  rpc: Rpc;
  thread: string;
  tools: Map<string, boolean>; // each tool's name -> whether it only reads
}

export interface PageRead extends PageOut {
  id: string;
  parent: string | null;
  title: string;
  emoji?: string;
  url: string;
}

export function createChatGpt({ machine, folders, log }: { machine: string; folders: () => string[]; log: (s: string) => void }) {
  const bin = () => process.env.AGENTBOOK_CODEX_BIN || "codex";
  const here = () => process.env.AGENTBOOK_CODEX !== "0" && onPath(bin());
  let opening: Promise<Open> | null = null;
  let idle: NodeJS.Timeout | null = null;
  let busy = 0;

  function close() {
    const was = opening;
    opening = null;
    if (idle) clearTimeout(idle);
    idle = null;
    was?.then((o) => o.child.kill(), () => {});
  }
  function open(): Promise<Open> {
    opening ||= (async () => {
      const child = spawn(bin(), ["app-server"], { cwd: os.tmpdir(), env: agentEnvironment(cleanEnv({})), stdio: ["pipe", "pipe", "ignore"] });
      const rpc = createRpc({ name: "Codex", lite: true, send: (json) => void child.stdin.write(`${json}\n`) });
      child.stdin.on("error", () => {});
      readline.createInterface({ input: child.stdout }).on("line", (l) => rpc.line(l));
      const gone = (e?: Error) => {
        rpc.fail(new Error(e?.message || "Codex stopped"));
        if (opening === mine) opening = null;
      };
      child.on("error", gone);
      child.on("exit", () => gone());
      try {
        await rpc.call("initialize", { clientInfo: { name: "agentbook", title: "agentbook", version: "2.0" } }, CALL_MS);
        rpc.notify("initialized", {});
        const account = (await rpc.call<{ account?: { type?: string } | null }>("account/read", {}, CALL_MS))?.account;
        if (account?.type !== "chatgpt") throw new Why(`Codex on ${machine} isn't signed in with ChatGPT. Run codex login there, and pick ChatGPT.`);
        const t = await rpc.call<{ thread: { id: string } }>("thread/start", { ephemeral: true, sandbox: "read-only", approvalPolicy: "never", cwd: os.tmpdir() }, CALL_MS);
        // Its connectors' tools, as Codex has them now.
        const tools = new Map<string, boolean>();
        let cursor: string | null = null;
        do {
          const r = await rpc.call<{ data?: Obj[]; nextCursor?: string | null }>("mcpServerStatus/list", { threadId: t.thread.id, detail: "toolsAndAuthOnly", ...(cursor ? { cursor } : {}) }, CALL_MS);
          for (const [name, x] of Object.entries((r?.data || []).find((s) => s.name === "codex_apps")?.tools || {})) tools.set((x as Obj)?.name || name, (x as Obj)?.annotations?.readOnlyHint === true);
          cursor = r?.nextCursor || null;
        } while (cursor);
        return { child, rpc, thread: t.thread.id, tools };
      } catch (e) {
        child.kill();
        throw e;
      }
    })();
    const mine = opening;
    mine.catch(() => opening === mine && (opening = null));
    return mine;
  }
  // `f` with the connection kept open meanwhile, and for a while after.
  async function during<T>(f: () => Promise<T>): Promise<T> {
    if (!here()) throw new Why(`Codex isn't on ${machine}.`);
    busy++;
    if (idle) clearTimeout(idle);
    try {
      return await f();
    } finally {
      if (!--busy) (idle = setTimeout(close, IDLE_MS)).unref();
    }
  }

  // One read. A first call can fail where the next works (the connector's own session ran out): it's tried twice.
  async function read(tool: Read, args: Obj = {}): Promise<{ data: Obj; content: Obj[] }> {
    for (let tries = 1; ; tries++) {
      try {
        const o = await open();
        if (!READS.includes(tool) || !o.tools.has(tool)) throw new Why(`ChatGPT's ${tool.startsWith("sites.") ? "sites" : "pages"} aren't among the connectors Codex has on ${machine}.`);
        if (!o.tools.get(tool)) throw new Why(`Codex no longer marks ${tool} as read-only, so agentbook didn't call the tool.`);
        const r = await o.rpc.call<{ isError?: boolean; structuredContent?: Obj; content?: Obj[] }>("mcpServer/tool/call", { threadId: o.thread, server: "codex_apps", tool, arguments: args }, CALL_MS);
        const data = r?.structuredContent || {};
        const said = data.error?.message || (r?.isError ? (r.content || []).map((c) => c.text || "").join(" ") || "no reason given" : "");
        if (said) throw new Error(said);
        return { data, content: r?.content || [] };
      } catch (e) {
        if (e instanceof Why || tries > 1) throw e;
        await new Promise((ok) => setTimeout(ok, 400));
      }
    }
  }
  // Every row of a list, up to `max`.
  async function all(tool: Read, args: Obj, max: number, next = "next_cursor"): Promise<Obj[]> {
    const out: Obj[] = [];
    for (let cursor: string | null = null, n = 0; n < 40; n++) {
      const { data } = await read(tool, { ...args, ...(cursor ? { cursor } : {}) });
      out.push(...(Array.isArray(data.items) ? data.items : []));
      cursor = data[next] || null;
      if (!cursor || out.length >= max) break;
    }
    return out.slice(0, max);
  }
  // `f` on each, a few at a time, in order.
  async function each<T, R>(list: T[], f: (x: T) => Promise<R>): Promise<R[]> {
    const out: R[] = [];
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, list.length) }, async () => {
      for (let at; (at = i++) < list.length; ) out[at] = await f(list[at]);
    }));
    return out;
  }

  /* ---------- what there is ---------- */

  const SLIDES = "granola_presentation";
  const OTHERS: Record<string, string> = { granola_presentation: "Slides", granola_workbook: "Sheets", granola_whiteboard: "Whiteboards" };
  const emojiOf = (symbol: Obj | null | undefined) => (symbol?.kind === "emoji" && typeof symbol.value === "string" ? symbol.value.slice(0, 16) : undefined);
  async function list(): Promise<GptList> {
    if (!here()) return { why: `Codex isn't on ${machine}.`, items: [] };
    return during(async () => {
      const others: Record<string, number> = {};
      const items: GptItem[] = [];
      const seen = new Set<string>();
      const add = (pages: Obj[], space?: string) => {
        for (const p of pages) {
          if (!p?.page_id || seen.has(p.page_id) || p.deleted_at || p.access?.can_read === false) continue;
          seen.add(p.page_id);
          const slides = p.document_type === SLIDES;
          const other = p.document_type && !slides && p.document_type !== "page" && p.document_type !== "granola_document" ? OTHERS[p.document_type] || "Other kinds" : "";
          if (other) others[other] = (others[other] || 0) + 1;
          else items.push({ id: p.page_id, kind: slides ? "slides" : "page", title: String(p.title || "").trim() || "Untitled", ...(emojiOf(p.symbol) ? { emoji: emojiOf(p.symbol) } : {}), url: p.url || `https://chatgpt.com/space/${p.page_id}`, updated: p.updated_at || null, ...(space ? { space } : {}) });
        }
      };
      const wrong: unknown[] = [];
      const maybe = async <T>(p: Promise<T>, none: T): Promise<T> => p.catch((e) => (wrong.push(e), none));
      const [own, spaces, sites] = await Promise.all([
        maybe(all("chatgpt_space.list_pages", { limit: 100 }, PAGES_LISTED), []),
        // Not everyone has Spaces: then there are the pages of one's own.
        all("chatgpt_space.list_spaces", { limit: 50 }, 50).catch(() => [] as Obj[]),
        maybe(all("sites.list_sites", { limit: 50, include_editable: true }, 200, "cursor"), []),
      ]);
      add(own);
      for (const [i, pages] of (await each(spaces, (s) => all("chatgpt_space.list_pages", { limit: 100, space_id: s.id || s.space_id }, PAGES_LISTED).catch(() => []))).entries()) add(pages, String(spaces[i].name || "").trim() || undefined);
      if (wrong.length === 2) return { why: why(wrong[0]), items: [] };
      for (const w of wrong) log(`chatgpt: ${why(w)}`);
      const live = sites.filter((s) => s?.id && s.status !== "deleting");
      const at = await foldersOf(live);
      for (const s of live) items.push({ id: s.id, kind: "site", title: String(s.title || s.slug || "").trim() || "Untitled", url: s.current_live_url || null, updated: s.updated_at || null, ...(at.get(s.id) ? { folder: at.get(s.id)!.folder, ready: !!at.get(s.id)!.built } : {}) });
      items.sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || "")));
      return { items, ...(Object.keys(others).length ? { others } : {}) };
    }).catch((e) => ({ why: why(e), items: [] }));
  }

  /* ---------- a page ---------- */

  async function ref(page: string, reference: string): Promise<Ref> {
    try {
      let text = "";
      let cursor: string | null = null;
      for (let n = 0; n < 12; n++) {
        const { data, content } = await read("chatgpt_space.read_page_reference", { page_id: page, reference, ...(cursor ? { cursor, max_text_bytes: 1048576 } : {}) });
        const type = String(data.mime_type || "");
        const pic = content.find((c) => c.type === "image" && typeof c.data === "string");
        if (pic) return { buf: Buffer.from(pic.data, "base64"), type: pic.mimeType || type };
        if (typeof data.text !== "string") return { why: "ChatGPT didn't send the file" };
        if (data.text_representation === "extracted") return { buf: Buffer.from(data.text), type, extracted: true };
        text += data.text;
        cursor = data.next_cursor || null;
        if (!cursor) return { buf: Buffer.from(text), type };
      }
      return { why: "the file is too big" };
    } catch (e) {
      return { why: why(e) };
    }
  }
  // The page `id` names (or a link to it), and the pages inside it, as docs.
  async function page(asked: string): Promise<{ docs: PageRead[]; notes: string[] }> {
    const id = gptPageOf(asked) || asked;
    if (!/^page_[0-9a-f]{16,64}$/i.test(id)) throw new Why("That isn't the link of a ChatGPT page.");
    return during(async () => {
      const notes: string[] = [];
      const note = (s: string) => void (notes.includes(s) || notes.push(s));
      // It, then what's inside it, a level at a time: their titles are known before any is made, so one can link to another.
      const coming = new Map<string, string>();
      const inside = new Map<string, string[]>();
      const parents = new Map<string, string>();
      const left: string[] = [];
      coming.set(id, "");
      for (let level = [id], deep = 0; level.length && deep < 5; deep++) {
        const next: string[] = [];
        for (const [i, kids] of (await each(level, (p) => all("chatgpt_space.list_pages", { limit: 100, parent_page_id: p }, 100).catch(() => [] as Obj[]))).entries()) {
          for (const k of kids) {
            if (!k?.page_id || coming.has(k.page_id) || k.deleted_at || (k.parent?.page_id && k.parent.page_id !== level[i])) continue;
            const title = String(k.title || "").trim() || "Untitled";
            if ((k.document_type && OTHERS[k.document_type]) || coming.size >= GPT_PAGES_MAX) {
              left.push(title);
              continue;
            }
            coming.set(k.page_id, title);
            parents.set(k.page_id, level[i]);
            inside.set(level[i], [...(inside.get(level[i]) || []), k.page_id]);
            next.push(k.page_id);
          }
        }
        level = next;
      }
      if (left.length) note(`Left in ChatGPT: ${left.slice(0, 5).map((x) => `"${x}"`).join(", ")}${left.length > 5 ? ` and ${left.length - 5} more` : ""}. ${coming.size >= GPT_PAGES_MAX ? `One import brings up to ${GPT_PAGES_MAX} pages.` : "A page comes without the slides, sheets and whiteboards inside."}`);
      const docs = await each([...coming.keys()], async (pid): Promise<PageRead | null> => {
        const got = await read("chatgpt_space.read_page", { page_id: pid }).catch((e) => {
          // One too big for a read as it's edited comes in the other view.
          if (/selection_required|too large|oversized/i.test(String(e?.message))) return read("chatgpt_space.read_page", { page_id: pid, view: "full" });
          throw e;
        }).catch((e) => {
          if (pid === id) throw e;
          note(`Couldn't read "${coming.get(pid)}", a page inside.`);
          return null;
        });
        if (!got) return null;
        const meta: Obj = got.data.metadata || {};
        const content: Obj = got.data.content || {};
        if (meta.document_type === SLIDES) throw new Why("That link is a slide deck. Download the deck as PowerPoint in ChatGPT, then import the file.");
        if (OTHERS[meta.document_type]) throw new Why(`No import for ${OTHERS[meta.document_type].toLowerCase()} yet.`);
        const blocks = (Array.isArray(content.blocks) ? content.blocks : []) as GptBlock[];
        const title = String(content.title || meta.title || "").trim() || "Untitled";
        const named = refsOf(blocks);
        if (named.length > REFS_MAX) note(`The first ${REFS_MAX} files came, of ${named.length}.`);
        const [files, said] = await Promise.all([
          each(named.slice(0, REFS_MAX), (r) => ref(pid, r)),
          read("chatgpt_space.list_page_comments", { page_id: pid, limit: 100 }).then((r) => r.data, () => (note("No comments came: ChatGPT didn't send them."), {} as Obj)),
        ]);
        if (said.truncated) note("The first 100 comments came.");
        const url = `https://chatgpt.com/space/${pid}`;
        const doc = docOfPage({ id: pid, title, url, blocks, refs: new Map(named.slice(0, REFS_MAX).map((r, i) => [r, files[i]])), threads: Array.isArray(said.threads) ? said.threads : [], coming, inside: inside.get(pid) || [] });
        for (const n of doc.notes) note(n);
        return { ...doc, id: pid, parent: parents.get(pid) || null, title, ...(emojiOf(content.symbol || meta.symbol) ? { emoji: emojiOf(content.symbol || meta.symbol) } : {}), url };
      });
      return { docs: docs.filter((d): d is PageRead => !!d), notes };
    });
  }

  /* ---------- a site's code ---------- */

  // The folder a site's code is in: `built`, what's made of it, when that's all there is to it (no server of its own).
  const hosting = (dir: string): { id: string; built: string | null } | null => {
    try {
      const h = JSON.parse(fs.readFileSync(path.join(dir, ".openai", "hosting.json"), "utf8"));
      if (typeof h?.project_id !== "string") return null;
      const out = typeof h.static?.directory === "string" ? path.resolve(dir, h.static.directory) : null;
      return { id: h.project_id, built: out && out.startsWith(dir + path.sep) && fs.existsSync(path.join(out, ARTIFACT_INDEX)) ? out : null };
    } catch {
      return null;
    }
  };
  // Where the code of each is, when it's here: the folder of the Codex thread that last changed it, the folders of the
  // threads agentbook knows, and the ones right inside those and beside them. Never every folder of the person's home:
  // what's in Documents or Downloads is asked for by macOS, and is none of this one's business.
  async function foldersOf(sites: Obj[]): Promise<Map<string, { folder: string; built: string | null }>> {
    const out = new Map<string, { folder: string; built: string | null }>();
    const want = new Set(sites.map((s) => String(s.id)));
    if (!want.size) return out;
    const dirs = new Set<string>();
    const threads = [...new Set(sites.map((s) => s.latest_edit_context?.codex_thread_id).filter((x) => typeof x === "string"))];
    for (const cwd of await each(threads, async (threadId) => (await (await open()).rpc.call<{ thread?: { cwd?: string } }>("thread/read", { threadId, includeTurns: false }, 15e3).catch(() => null))?.thread?.cwd)) if (cwd) dirs.add(cwd);
    const home = os.homedir();
    const known = folders();
    for (const d of known) dirs.add(d);
    for (const d of known) if (path.dirname(d) !== home && path.dirname(path.dirname(d)) !== path.dirname(d)) dirs.add(path.dirname(d));
    const look = (dir: string) => {
      const h = hosting(dir);
      if (h && want.has(h.id) && !(out.get(h.id)?.built && !h.built)) out.set(h.id, { folder: dir, built: h.built });
    };
    for (const dir of [...dirs].slice(0, 600)) {
      look(dir);
      if (dir === home || home.startsWith(dir + path.sep)) continue;
      if (out.size === want.size && [...out.values()].every((x) => x.built)) break;
      for (const under of [dir, path.join(dir, "sites")]) {
        let inner: fs.Dirent[] = [];
        try {
          inner = fs.readdirSync(under, { withFileTypes: true });
        } catch {}
        if (inner.length < 300) for (const e of inner) if (e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules") look(path.join(under, e.name));
      }
    }
    return out;
  }
  // A site that's only files: the folder they're in, and what it's called.
  async function site(id: string): Promise<{ title: string; about: string; url: string | null; folder: string }> {
    return during(async () => {
      const every = await all("sites.list_sites", { limit: 50, include_editable: true }, 200, "cursor");
      const s = every.find((x) => x?.id === id);
      if (!s) throw new Why("That site isn't in your ChatGPT any more.");
      // Looked for with the others, as the list did: one may be beside another's code.
      const at = (await foldersOf(every)).get(id);
      if (!at) throw new Why(`The code of "${s.title}" isn't on ${machine}.`);
      if (!at.built) throw new Why(`"${s.title}" has to be built first: ask an agent to import the site.`);
      return { title: String(s.title || s.slug || "Untitled"), about: String(s.description || ""), url: s.current_live_url || null, folder: at.built };
    });
  }

  return { list, page, site, why, close };
}
