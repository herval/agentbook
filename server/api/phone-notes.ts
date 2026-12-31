// What a person's phones should have up now (../phone-push.ts): what their agents ask and wait on, threads that stopped
// on them, and the bell's lines they haven't seen. What the page's bell shows, less what's only worth a look when
// you're there (a routine that's failing, a thread Auto-archive took away).

import { saidFor, stateOf, warm } from "../../plugin/shared/store.ts";
import { approvals } from "../../plugin/shared/agent-answers.ts";
import { addedKey } from "../../plugin/shared/api.ts";
import { MCP_ALLOW, MCP_DENY, argLines } from "../../plugin/shared/mcp-servers.ts";
import { threadCapsOf } from "../../plugin/shared/runtimes.ts";
import { codeParts, plainWords } from "../../plugin/shared/text.ts";
import type { Question } from "../../plugin/shared/types.ts";
import type { Want } from "../phone-push.ts";
import { accounts, relay, state } from "../core/state.ts";
import { allPosts, keptOff, machinesOf, ownerOf, stepTurn, threadNameOf } from "../core/refs.ts";
import type { PostRef } from "../core/types.ts";
import { titleOf } from "./cli.ts";
import { addedFor } from "./views.ts";

// A turn that ended longer ago than this isn't looked at again for what it asks: its line went out then, or was too
// old to (STALE_MS there). What's up from before is (`up` below).
const RECENT_MS = 15 * 60e3;
const enc = encodeURIComponent;
const threadHash = (id: string) => `/threads/${enc(id)}`;

// How much a notification shows of what a question is about.
const SHOWN = 300;
// A call to an MCP server (ab_mcp) as a notification says it: what it would send, by name.
const callOf = (q: Pick<Question, "mcp">) => argLines(q.mcp?.args).map((a) => `${a.name}: ${a.says}`).join("\n");
// What a question's notification offers: what its card does (choicesOf, web/components/post/Ask.tsx), when it's a tap.
// Not a routine's OK, which Face ID signs each time, nor a change to your Vault, whose card says which key it is: those
// are for the app. A call to an MCP server is allowed from here
// only when all it would send is shown; Always allow, which is for every call after it, is on its card.
export function optionsOf(q: Pick<Question, "kind" | "options" | "routine"> & Partial<Pick<Question, "mcp" | "vault">>): { value: string; label: string; bad?: boolean }[] {
  if (q.routine || q.vault) return [];
  if (q.mcp) return callOf(q).length <= SHOWN && !q.mcp.more ? [{ value: MCP_ALLOW, label: MCP_ALLOW }, { value: MCP_DENY, label: MCP_DENY, bad: true }] : [];
  if (q.kind === "permission") return [{ value: "allow", label: "Allow" }, { value: "deny", label: "Deny", bad: true }];
  // (Its yes and its no: what goes on for longer than this once is on its card.)
  if (q.kind === "approve") return [approvals(q)[0], approvals(q).at(-1)].map((x, i) => ({ value: x, label: coded(x), ...(i ? { bad: true } : {}) }));
  if (q.kind === "choice") return (q.options || []).slice(0, 4).map((o) => ({ value: o.label, label: coded(o.label) }));
  return [];
}
// What it says of it, and its title, whose words stay as they are but for the marks of code (Coded, web's Plain.tsx).
const aboutOf = (q: Question) => (q.mcp ? callOf(q) : q.fields ? q.fields.map((f) => f.label).join(", ") : q.preview || (q.kind === "permission" ? q.detail : plainWords(q.detail)));
const coded = (s: string) => codeParts(s).join("");
const cut = (s: unknown, n: number) => {
  const t = String(s || "").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

// `up`: what's up for them already, by key, so a thread that asked hours ago and still does stays up. `recentMs`: how
// long ago a turn may have ended and still be looked at (the Mac app's menu looks further back: GET /api/phones/waiting).
export function wantsOf(uid: string, up: Set<string> = new Set(), recentMs = RECENT_MS): { wants: Want[]; badge: number } {
  const user = accounts.byId(uid);
  if (!user) return { wants: [], badge: 0 };
  const wants: Want[] = [];
  const needy = new Set<string>();
  const about = new Set([...up].filter((k) => k.startsWith("needs:")).map((k) => k.slice(6, k.lastIndexOf(":", k.lastIndexOf("T")))));
  const asked = new Map<string, Question[]>(); // "<machine>|<thread there>" -> its open questions
  for (const D of relay.devices.values()) {
    if (ownerOf(D)?.id !== uid) continue;
    for (const q of D.store.state.questions) if (!q.answered && q.post) asked.set(`${D.id}|${q.post}`, [...(asked.get(`${D.id}|${q.post}`) || []), q]);
  }
  const thread = (p: PostRef) => ({ thread: p.id, title: cut(titleOf(p.s), 120), subtitle: threadNameOf(p), hash: threadHash(p.id) });
  const since = Date.now() - recentMs;
  const theirs = machinesOf(uid);
  for (const p of allPosts((s, D) => !s.archived && theirs.has(D))) {
    if (keptOff(uid, p.id)) continue;
    const open = asked.get(`${p.D.id}|${p.local}`) || [];
    for (const q of open) {
      needy.add(p.id);
      const options = optionsOf(q);
      wants.push({ kind: "question", key: `question:${q.id}`, ...thread(p), body: [cut(coded(q.title), 300), cut(aboutOf(q), SHOWN)].filter(Boolean).join("\n"), ...(options.length ? { question: { id: relay.idOf(p.D, q.id), options } } : {}), at: q.asked });
    }
    if (open.length) continue;
    const ended = p.s.failed?.at || p.s.turn_ended;
    if (!ended || (Date.parse(ended) < since && !about.has(p.id))) continue;
    warm(p.D.store.state, p.local);
    const { effective, asking } = stateOf(p.s, 0, 0, saidFor(p.D.store.state, p.local), [], stepTurn(p.D, p.s));
    if (effective !== "needs" || !asking) continue;
    needy.add(p.id);
    wants.push({ kind: "needs", key: `needs:${p.id}:${asking.at}`, ...thread(p), body: cut(asking.line, 400) || "Needs you", reply: !!threadCapsOf(p.s).replies, at: asking.at });
  }
  const gone = state.bell_dismissed?.[uid] || {};
  let asks = 0;
  for (const x of addedFor({ user })) {
    const key = addedKey(x);
    if (x.kind === "archived" || (gone[key] && gone[key] >= x.at)) continue;
    if (x.needs) asks++;
    if (x.seen) continue;
    wants.push({ kind: "news", key: `news:${key}:${x.at}`, title: cut(x.title, 120), body: cut(x.text || SAYS[x.kind]?.(nameOf(x.by)) || "", 400), ...(x.kind === "news" ? { thread: x.id, reply: x.news === "turn" || x.news === "goal" } : {}), hash: hashOf(x), at: x.at });
  }
  return { wants, badge: needy.size + asks };
}
const nameOf = (username: string | null | undefined) => (username && accounts.byUsername(username)?.display_name) || username || "Someone";
// What someone else did, for a line with no words of its own.
const SAYS: Record<string, (who: string) => string> = {
  task: (who) => `${who} put you on this task.`,
  group: (who) => `${who} added you to this group.`,
  page: (who) => `${who} shared this page with you.`,
  thread: (who) => `${who} put you on this thread.`,
  "contact-ask": (who) => `${who} wants to be your contact.`,
  contact: (who) => `${who} is your contact now.`,
  mention: (who) => `${who} named you.`,
  comment: (who) => `${who} wrote on your thread.`,
  space: (who) => `${who} invited you.`,
};
// Where a tap on a line goes: the place the line itself has, on the page (a contact's thread, a post), or its kind's.
const HASH: Record<string, (id: string) => string> = { task: (id) => `/tasks/${enc(id)}`, day: (id) => `/tasks/${enc(id)}`, group: (id) => `/groups/${enc(id)}`, page: (id) => `/pages/${enc(id)}`, thread: threadHash, news: threadHash, contact: (id) => `/people/${enc(id)}`, "contact-ask": (id) => `/people/${enc(id)}` };
const hashOf = (x: { kind: string; id: string; link?: string | null }) => (x.link?.startsWith("#") ? x.link.slice(1) : HASH[x.kind]?.(x.id) || "/");
