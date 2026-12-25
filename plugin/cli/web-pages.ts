// Which web page an agent is on, for what it asks to say so (Question.web, TurnShape.web): agentbook's Chrome extension
// then shows it on that page too. The agent says it (`url`, on ab_ask and ab_move), or else it's the page its browser
// was on a moment ago, as that browser's tools say in their results: Claude in Chrome's end with the tabs they have and
// the one they used, Playwright's and Browser MCP's name the page they're on, Chrome DevTools' list their pages, and
// agentbook's own (ab_browser) and Hermes's answer in JSON.
import { connectorCall } from "../shared/mcps.ts";
import { sameWebPage, sameWebSite, webPageOf } from "../shared/web-page.ts";
import type { Op } from "../shared/ops.ts";
import type { Question, Session, State, WebPage, WorkPage } from "../shared/types.ts";

// The browser a digest (transcript.ts, kit/steps.ts) saw its agent use last. `by`: whose tools, "claude-in-chrome".
// `at`: the page they left it on. `tabs`: the pages it has open, by Chrome's id for each tab. `turn` and `n`: when that
// was, in turns and tools.
export interface WebSeen {
  by: string;
  at: WebPage | null;
  tabs: Map<number, WebPage>;
  turn: number;
  n: number;
}
export interface HasWeb {
  web?: WebSeen | null;
}
// The same as a question needs it: `now`, whether it was used just now.
export interface WebNow extends Pick<WebSeen, "by" | "at" | "tabs"> {
  now: boolean;
}

// A tool that works in a browser, by its name: mcp__claude-in-chrome__computer, browser_click, ab_browser. Or one of a
// server on its person's Connectors page (ab_mcp), by that tool's.
const BROWSER = /(?:^|[_\W])(?:browser|chrome|playwright|puppeteer)(?:[_\W]|$)/i;
function browserOf(tool: unknown, input?: unknown): string | null {
  const name = String(tool ?? "");
  const c = connectorCall(name, input);
  if (c) return BROWSER.test(c.tool) || BROWSER.test(c.server) ? c.server : null;
  return BROWSER.test(name) ? /^mcp__(.+?)__/.exec(name)?.[1] || "browser" : null;
}
export const usesBrowser = (tool: unknown, input?: unknown): boolean => !!browserOf(tool, input);

const given = (input: unknown): Record<string, unknown> => {
  if (typeof input !== "string") return (input as Record<string, unknown>) || {};
  try {
    return JSON.parse(input) || {};
  } catch {
    return {};
  }
};

// What a result says: every tab there is (`all`), the tab it used (`on`), or the page it's on (`at`, null for one that's
// no web page), as far as it says.
interface Said {
  all?: Map<number, WebPage>;
  on?: number;
  at?: WebPage | null;
}
const id = (v: unknown): number | undefined => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : undefined);
// Claude in Chrome's own words come last, after anything the page says.
function inContext(text: string): Said | null {
  const at = [...text.matchAll(/^Tab Context:\s*$/gm)].at(-1)?.index;
  if (at === undefined) return null;
  const t = text.slice(at);
  const all = new Map<number, WebPage>();
  for (const m of t.matchAll(/^\s*• tabId (\d+): "(.*)" \("([^"\n]+)"\)\s*$/gm)) {
    const p = webPageOf({ url: m[3], title: m[2], tab: Number(m[1]) });
    if (p) all.set(p.tab, p);
  }
  return { all, on: id(/^- Executed on tabId: (\d+)/m.exec(t)?.[1]) };
}
function inWords(text: string): Said | null {
  const url = /^- Page URL: (\S+)\s*$/m.exec(text)?.[1];
  if (url) return { at: webPageOf({ url, title: /^- Page Title: (.+)$/m.exec(text)?.[1] }) };
  const page = /^\d+: (\S+) .*\[selected\]/m.exec(text)?.[1];
  return page ? { at: webPageOf({ url: page }) } : null;
}
function inJson(text: string): Said | null {
  const lines = text.slice(Math.max(0, text.search(/^\s*\{/m))).trim();
  let r: { tab?: unknown; site?: unknown; url?: unknown; title?: unknown; tabs?: { tab?: unknown; url?: unknown; title?: unknown }[] } | null = null;
  for (const t of [lines, lines.split("\n")[0]]) {
    try {
      r ||= JSON.parse(t);
    } catch {}
  }
  if (!r || typeof r !== "object") return null;
  if (Array.isArray(r.tabs)) return { all: new Map(r.tabs.map((t) => webPageOf({ url: t?.url, title: t?.title, tab: t?.tab })).filter((p) => p?.tab).map((p) => [p.tab, p])) };
  const at = webPageOf({ url: r.url ?? r.site, title: r.title, tab: id(r.tab) });
  return { on: id(r.tab), ...(at ? { at } : {}) };
}

// A tool starts: the browser's again, on the tab it names, where that was.
export function webAsked(d: HasWeb, { turn, n, tool, input }: { turn: number; n: number; tool: unknown; input?: unknown }): void {
  if (!d.web || browserOf(tool, input) !== d.web.by) return;
  const on = id(given(input).tabId ?? given(input).tab);
  d.web = { ...d.web, at: on ? d.web.tabs.get(on) || null : d.web.at, turn, n };
}

// A tool finished: when it was a browser's, `d` keeps where that left the browser. `text`: what it answered.
export function noteWeb(d: HasWeb, { turn, n, tool, input, text }: { turn: number; n: number; tool: unknown; input?: unknown; text: string | null | undefined }): void {
  const by = browserOf(tool, input);
  if (!by) return;
  const t = String(text || "");
  const said = inContext(t) || (/(?:^|_)ab_browser$|^browser/i.test(String(tool)) && inJson(t)) || inWords(t) || {};
  const had = d.web?.by === by ? d.web : null;
  const tabs = new Map(said.all || had?.tabs);
  if (said.at?.tab) tabs.set(said.at.tab, said.at);
  const on = said.on ?? id(given(input).tabId ?? given(input).tab);
  let at: WebPage | null;
  if (said.at !== undefined) at = said.at;
  else if (on) at = tabs.get(on) || null;
  // Nothing in its answer: where it was told to go.
  else if (!said.all && given(input).url) at = webPageOf({ url: given(input).url });
  else if (had?.at && (!had.at.tab || tabs.has(had.at.tab))) at = had.at;
  else at = tabs.size === 1 ? [...tabs.values()][0] : null;
  d.web = { by, at, tabs, turn, n };
}

// How many tools it may have used since, for what it asks to be about that page. In 33 sessions that worked in Chrome,
// what was asked within 5 was (but for two that had another page open too); after 13 or more it hardly ever was.
const NEAR = 6;
export const webNow = (web: WebSeen | null | undefined, turn: number, n: number): WebNow | null => (web ? { by: web.by, at: web.at, tabs: web.tabs, now: web.turn === turn && n - web.n <= NEAR } : null);
// For its live line: the pages it's at work on this moment, its own and its subagents' (`subs`, by their ids).
export function liveWeb(own: WebNow | null, subs: [id: string, web: WebNow | null][] = []): { web?: WorkPage[] } {
  const web: WorkPage[] = own?.now && own.at ? [own.at] : [];
  for (const [sub, w] of subs) if (w?.now && w.at) web.push({ ...w.at, sub });
  return web.length ? { web } : {};
}

/* ---------- on what it asks ---------- */

// The page an agent says (`url`): null for "none", undefined when it says none.
export const WEB_PAGE = 'The web page this is about ("https://…"): the person also gets it on that page, in Chrome. Without it, the page your browser is on if you used it just now; "none" for no page.';
export function webSaid(url: unknown): { web?: WebPage | null; error?: string } {
  if (url == null || url === "") return {};
  if (typeof url === "string" && /^none$/i.test(url.trim())) return { web: null };
  const web = webPageOf({ url: typeof url === "string" ? url.trim() : url });
  return web ? { web } : { error: 'url is a web page\'s address, "https://…", or "none".' };
}

// Every question, and every reply that leaves its person something to do, with the page it's about. `web`: a thread's
// browser as its runtime knows it, or one of its subagents' (`sub`).
export function createWebPages({ state, web }: { state: Pick<State, "sessions">; web(s: Session, sub?: string | null): WebNow | null }) {
  const of = (post: string, sub?: string | null) => (state.sessions[post] ? web(state.sessions[post], sub) : null);
  // As its agent says it, in the tab that's on it: that very page, or the one on its site that it has in front.
  function tabbed(page: WebPage, seen: WebNow | null): WebPage {
    const tab = [...(seen?.tabs.values() || [])].find((t) => sameWebPage(page.url, t.url));
    if (tab) return tab;
    return seen?.at?.tab && sameWebSite(page.url, seen.at.url) ? { ...page, tab: seen.at.tab } : page;
  }
  // What asks before a tool runs is about that tool: the page only when it's the browser's.
  const about = (q: Partial<Question>) => (q.mcp ? BROWSER.test(q.mcp.tool) || BROWSER.test(q.mcp.name) : q.kind !== "permission" || BROWSER.test(q.tool_name || ""));
  return {
    // `op` as it goes in the store.
    on<T extends Op>(op: T): T {
      if (op.t === "question.ask" && op.web !== null) {
        const seen = of(op.post, op.sub?.id);
        const page = op.web ? tabbed(op.web, seen) : seen?.now && about(op as Partial<Question>) ? seen.at : null;
        return page ? { ...op, web: page } : op;
      }
      if (op.t === "session.shape" && op.shape) {
        const { verdict, move, web: said } = op.shape;
        // What it said with its steps stands when its verdict comes after them.
        if (said === null || (!said && state.sessions[op.post]?.shape?.web !== undefined)) return op;
        if (!said && !move && verdict?.kind !== "needs_you" && verdict?.kind !== "blocked") return op;
        const seen = of(op.post);
        const page = said ? tabbed(said, seen) : seen?.now ? seen.at : null;
        return page ? { ...op, shape: { ...op.shape, web: page } } : op;
      }
      return op;
    },
  };
}
