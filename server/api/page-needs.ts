// What waits for a person and is about a web page (Question.web, TurnShape.web), for agentbook's Chrome extension to
// show on that page (extension/needs.ts): a question, or the reply that left them something to do, of their own private
// threads. And the pages their agents are at work on, where none of that shows for now: an agent's clicks would land on
// what's over the page as its person's do.
import type { LiveLine, Worker } from "../../plugin/shared/api.ts";
import type { PageNeed, PageNeeds } from "../../plugin/shared/chrome.ts";
import { withLead } from "../../plugin/shared/goals.ts";
import { sha256 } from "../../plugin/shared/hash.ts";
import { endedAsking, stateOf } from "../../plugin/shared/store.ts";
import type { Message, Question, Session, TurnShape, WebPage, WorkPage } from "../../plugin/shared/types.ts";
import { sameWebPage, webPageOf } from "../../plugin/shared/web-page.ts";
import type { Req } from "../core/http.ts";
import { keptOff, ownerOf, stepTurn } from "../core/refs.ts";
import { relay } from "../core/state.ts";
import type { Device } from "../relay.ts";
import { booksOf, privateThreadOf } from "./browser.ts";
import { carried } from "./browser-app.ts";
import { titleOf } from "./cli.ts";
import { prefsOf } from "./prefs.ts";

// How many go out at once, the ones that have waited longest first.
const MOST = 20;
// How long a call waits for something else to say: a worker in Chrome that hears nothing for 30 seconds is stopped.
const WAIT_MS = 20e3;
// A machine's changes come many a second while its agents work.
const SETTLE_MS = 300;

// The pages a reply is about: the one its agent says or was on, and those its steps link to.
function pagesOf(shape: TurnShape | undefined): WebPage[] {
  if (!shape || shape.web === null) return [];
  const all = [shape.web, ...(shape.move?.steps || []).map((x) => webPageOf({ url: x.link }))].filter(Boolean);
  return all.filter((p, i) => all.findIndex((x) => sameWebPage(x.url, p.url)) === i);
}
// The pages a thread's agent can press something on this moment, and those its subagents can, which each go on by
// themselves: but for one that waits for an answer.
function workedOn(s: Session, asks: Question[], { live, workers = [] }: { live?: LiveLine | null; workers?: Worker[] }): WorkPage[] {
  const held = asks.filter((q) => q.kind === "permission" || q.hook || q.blocks).map((q) => q.sub?.id);
  const works = (sub?: string) => (sub ? workers.some((w) => w.id === sub && w.state === "running") : s.busy && s.state !== "waiting");
  return (live?.web || []).filter((p) => works(p.sub) && !held.includes(p.sub));
}

export function pageNeedsOf(req: Req): PageNeeds {
  const uid = req.user.id;
  const books = new Set(booksOf(req));
  // On agentbook's own page, what waits is there already.
  const elsewhere = (p: WebPage) => !books.has(new URL(p.url).origin);
  const found: (Omit<PageNeed, "agent"> & { D: Device; s: Session })[] = [];
  const working: WebPage[] = [];
  for (const D of relay.devices.values()) {
    if (ownerOf(D)?.id !== uid) continue;
    const { state } = D.store;
    const info = relay.infoOf(D);
    const online = relay.online(D);
    const asked = new Map<string, Question[]>();
    for (const q of state.questions) if (!q.answered && q.post) asked.set(q.post, [...(asked.get(q.post) || []), q]);
    // What was said in each thread from its first reply about a page on.
    const said = new Map<string, Message[]>();
    for (const m of state.messages) {
      if (m.queued) continue;
      const since = said.get(m.post);
      if (since) since.push(m);
      else if (m.shape?.web || m.shape?.move) said.set(m.post, [m]);
    }
    for (const s of Object.values(state.sessions)) {
      const now = online ? info[`post:${s.id}`] : null;
      const asks = asked.get(s.id) || [];
      if (now) working.push(...workedOn(s, asks, now));
      if (s.archived || relay.shadowed(D, s.id)) continue;
      const id = relay.idOf(D, s.id);
      const own: { key: string; at: string; pages: WebPage[]; what: Pick<PageNeed, "question" | "reply"> }[] = [];
      // The OK for a routine is signed where the routine is.
      for (const q of asks) if (q.web && !q.routine) own.push({ key: `q:${relay.idOf(D, q.id)}`, at: q.asked, pages: [q.web], what: { question: q } });
      const past = said.get(s.id) || state.cold?.summary(s.id)?.last_messages;
      // Its last reply, when that asks for something. Not of a run that takes no messages (Hermes's and OpenClaw's
      // scheduled jobs).
      const end = !asks.length && !now?.rt?.blocked && !state.questions.some((q) => q.post === s.id && withLead(q)) && endedAsking(past);
      const reply = end && past.findLast((m) => m.from === "agent" && m.at === end.at);
      const pages = reply ? pagesOf(reply.shape) : [];
      if (pages.length) {
        const going = s.state !== "done" && !s.asleep ? now?.going?.length || 0 : 0;
        const { asking } = stateOf(s, 0, going, past, s.busy ? [] : Object.values(state.launches).filter((l) => l.post === s.id), stepTurn(D, s));
        if (asking?.at === end.at) own.push({ key: `t:${id}:${reply.at}`, at: reply.at, pages, what: { reply } });
      }
      const shown = own.map((x) => ({ ...x, pages: x.pages.filter(elsewhere) })).filter((x) => x.pages.length);
      if (!shown.length || keptOff(uid, id) || !privateThreadOf(uid, id)) continue;
      for (const { what, ...x } of shown) found.push({ D, s, ...x, thread: { id, title: titleOf(s), label: s.label }, ...relay.qualify(D, what) });
    }
  }
  const needs = found.sort((a, b) => a.at.localeCompare(b.at)).slice(0, MOST).map(({ D, s, ...need }): PageNeed => {
    const a = { ...D.store.state.agents[s.agent], ...relay.infoOf(D)[`agent:${s.agent}`] };
    return { ...need, agent: { id: relay.idOf(D, s.agent), name: a.name, kind: a.kind, avatar: carried(a.avatar), avatar_default: carried(a.avatar_default) } };
  });
  const theme = prefsOf(uid).theme;
  // Which page an agent is on matters only beside something that waits.
  const rev = sha256(JSON.stringify([needs, theme, needs.length ? working : !!working.length])).slice(0, 16);
  return { needs, working, theme, rev };
}

// The calls waiting for something else, by person.
const waiting = new Map<string, Set<() => void>>();
const soon = new Map<string, NodeJS.Timeout>();
// Something of a machine's changed (main.ts): its person's waiting calls look again.
export function needsHeard(D: Device): void {
  const uid = ownerOf(D)?.id;
  if (!uid || !waiting.get(uid)?.size || soon.has(uid)) return;
  soon.set(uid, setTimeout(() => {
    soon.delete(uid);
    for (const look of waiting.get(uid) || []) look();
  }, SETTLE_MS).unref());
}
// What waits now, or, when the caller has that (`known`), once something else does. `over`: the caller has gone.
export function nextPageNeeds(req: Req, known: string | undefined, over: (end: () => void) => void): Promise<PageNeeds> {
  const now = pageNeedsOf(req);
  if (!known || now.rev !== known) return Promise.resolve(now);
  return new Promise((resolve) => {
    const uid = req.user.id;
    const mine = waiting.get(uid) || new Set();
    waiting.set(uid, mine.add(look));
    const timer = setTimeout(() => done(now), WAIT_MS).unref();
    function done(r: PageNeeds) {
      clearTimeout(timer);
      mine.delete(look);
      if (!mine.size && waiting.get(uid) === mine) waiting.delete(uid);
      resolve(r);
    }
    function look() {
      const next = pageNeedsOf(req);
      if (next.rev !== known) done(next);
    }
    over(() => done(now));
  });
}
