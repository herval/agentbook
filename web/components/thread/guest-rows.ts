// A thread's guests and the threads you start yourself, as
// data: who's in a thread, who its box can bring in, and who what you write goes to. Guests.tsx draws them, talk.ts
// sends to them.
import { elsewhere } from "../../../plugin/shared/fallbacks.ts";
import { create } from "zustand";
import { atNames, DEFAULT_KIND, hiddenAgent, kindCaps, sortAgents, takesWords, threadLabelled, threadName, workspaces } from "../../lib/agents.ts";
import { agentOf, allRows, getApp, threadRecord, threadRow, type AppState } from "../../lib/store.ts";
import type { AgentSeen, Message, Thread } from "../../lib/types.ts";
import type { Preset } from "../../../plugin/shared/types.ts";
import type { SaidMsg } from "./types.ts";
import { guestHostId, guestHref, guestsOn, guestWords, together } from "../post/PostHead.tsx";
import { reEsc } from "../../lib/format.ts";
import { parentOf } from "../../lib/subs.ts";
import { addressedIn, agentById, mentionedIn, mentionsAsTokens, namesIn } from "../../../plugin/shared/mentions.ts";
import { getPresets, presetAsPicked, presetItems, repoWords, settingsWords } from "../bar/presets.tsx";
import type { PresetItem } from "../bar/presets.tsx";
import { placeRequest, presetHomeIn, presetId, samePreset } from "../../../plugin/shared/presets.ts";
import { composeAgents } from "../bar/compose-state.ts";
import { useSides } from "./side-read.ts";

// Who's in a thread, and how each is doing: the core area's (post/PostHead.tsx), as the thread's head shows them.
export { guestHref, guestsOn, guestWords, together };

// A guest of a thread: a thread of its own, and when it was taken out (`removed`).
export type Guest = Thread & { removed?: string | null };
// A row of the @ list in a thread's box: who's in it ("in"), an agent it can bring in ("bring"), or a thread of yours
// that can join it as it is ("join"). `beside`: one that's in it as a tab of its own (besideOf), not in its conversation. `to`: "thread:<id>", "agent:<id>", "preset:<bird>" (an agent with a preset's
// settings) or "join:<id>". `preset`: one of your presets (its `used` time, `full` for one with Full access), first
// among those it can bring in; `bare`: an agent as it is, under them. `byId`: picked, it goes in the box as
// "@agent:<id>", since another of your agents has its name. `name`: a thread's is its whole name (threadName), and `aka`
// what else an @ typed by hand can call it (atNames).
export interface GuestRow {
  kind: "in" | "bring" | "join";
  preset?: boolean;
  used?: string;
  full?: boolean;
  bare?: boolean;
  byId?: boolean;
  beside?: boolean;
  to: string;
  agent: string | null;
  name: string;
  aka?: string[];
  sub: string;
  hay: string;
  // The machine it runs on, a chip by its name: the same agent can be on two of yours.
  machine?: string | null;
  // When a guest thread routes @ into its parent conversation, the parent's display name for popup section headings.
  parent?: string | null;
}

// A guest is a thread of its own: what it says shows in the thread it's a guest in. The agents a thread can bring
// in: those whose runtime takes guests (shared/runtimes.ts): the local runtimes that work in a folder, and
// OpenClaw's, which go by the conversation.
export const guestKind = (kind: string | null | undefined) => !!kindCaps(kind || DEFAULT_KIND)?.guests;
const dataOf = () => getApp().data;
// The machine an agent or a thread runs on: this one when it doesn't say, none for a cloud thread.
const machineOf = (x: { machine?: string | null; cloud?: unknown }) => (x.cloud ? null : x.machine || dataOf()?.machine || null);
// The chrome's small rows don't carry a guest roster: replies are addressed from the fullest record the page has.
export const threadForReply = threadRecord;
// The same to send with. One that's only a row here (a subthread's tab: its thread is neither open nor on the feed) has
// no session, runtime or what it has going: the record its tab read says those, as its box shows them (SubPane.tsx).
export function threadToSend(id: string, s: AppState = getApp()): Thread | undefined {
  const t = threadForReply(id, s);
  const isRow = !!t && (t === s.rows[id] || t === s.more[id]);
  return isRow ? { ...useSides.getState().side[id]?.rec, ...t } : t;
}

// The rows that say they went on from a thread (started_from), those that say they're guests in one (guestHostId), and
// those a subthread of it made (`under`), by that thread, in the rows' order: worked out once per state of the rows, not
// by every card or box that asks.
let kin: { rows: AppState["rows"]; more: AppState["more"]; started: Map<string, Thread[]>; guests: Map<string, Thread[]>; below: Map<string, Thread[]> } | null = null;
export function rowsKin(st: AppState = getApp()) {
  if (kin?.rows === st.rows && kin.more === st.more) return kin;
  const started = new Map<string, Thread[]>();
  const guests = new Map<string, Thread[]>();
  const below = new Map<string, Thread[]>();
  const add = (m: Map<string, Thread[]>, k: string, r: Thread) => (m.get(k) || m.set(k, []).get(k)).push(r);
  for (const r of allRows(st)) {
    if (r.started_from) add(started, r.started_from, r);
    const host = guestHostId(r);
    if (host) add(guests, host, r);
    if (r.under) add(below, r.under, r);
  }
  return (kin = { rows: st.rows, more: st.more, started, guests, below });
}

// A host thread's active roster, combining any hydrated `guests` with the chrome's rows and starting launches so
// guest-thread reply boxes see the full parent conversation even when the host isn't open or on the feed.
function hostWithGuests(hostId: string, self?: Thread | null): Thread | null {
  const base = threadForReply(hostId);
  if (!base || base.mine === false) return null;
  const byId = new Map<string, Thread>();
  for (const g of guestsOn(base)) byId.set(g.id, g);
  for (const r of rowsKin().guests.get(base.id) || []) {
    const prev = byId.get(r.id);
    byId.set(r.id, prev ? { ...prev, ...r, rt: prev.rt ?? r.rt, going: prev.going ?? r.going } : r);
  }
  if (self && guestHostId(self) === base.id && !byId.has(self.id)) byId.set(self.id, self);
  for (const l of dataOf()?.launches || []) {
    if (l.guest_of !== base.id || l.archived || l.error || l.post || byId.has(l.id)) continue;
    byId.set(l.id, { id: l.id, agent: l.agent, effective: "starting" } as Thread);
  }
  return { ...base, guests: [...byId.values()] };
}
// The active parent conversation a guest thread routes @mentions into, or null for a standalone/removed thread.
export function guestParent(s: Thread | null | undefined): Thread | null {
  if (!s || s.mine === false || s.talk) return null;
  const hid = guestHostId(s);
  return hid ? hostWithGuests(hid, s) : null;
}
export function parentTitle(parent: Thread): string {
  if (parent.talk) {
    const t = parent.title || "your thread";
    return t.length > 36 ? `${t.slice(0, 35)}…` : t;
  }
  return threadLabelled(parent) || "the parent thread";
}

// Where an agent brought into thread `s` works, as the server's guestPlace has it: "none" (it has no folders),
// "same" (the thread's folder, on its machine), or "other" (its own machine's checkout, or a folder of the thread's).
export const guestPlace = (s: Thread, a: AgentSeen) => (a.folders === false ? "none" : (s.root || s.cwd) && !s.cloud && agentOf(s.agent).folders !== false && (a.machine || dataOf()?.machine) === (s.machine || dataOf()?.machine) ? "same" : "other");
export const guestPlaceWords = (s: Thread, a: AgentSeen, hostName?: string | null) => {
  const how = guestPlace(s, a);
  return how === "none" ? "A thread of its own, with no folder: it goes by what's said here" : how === "same" ? `A thread of its own, in ${hostName ? `${hostName}'s` : "this thread's"} folder` : "A thread of its own, in a checkout or folder there";
};
// The same, short, for a row that says the rest too: "in this thread's folder", "in a checkout there", "" for none.
const placeWords = (s: Thread, a: AgentSeen, hostName?: string | null) => {
  const how = guestPlace(s, a);
  return how === "none" ? "" : how === "same" ? `in ${hostName ? `${hostName}'s` : "this thread's"} folder` : "in a checkout there";
};
// Where one of your presets brought into a thread works: in its workspace (presetHomeIn), not in the thread's folder.
// Null when it keeps none, its agent has no folders, or the workspace can't be had on its machine: it works where any
// agent brought in does (guestPlace).
export function presetHome(p: Preset) {
  const a = agentOf(p.agent);
  return a.folders === false ? null : presetHomeIn(p, workspaces(), a.machine || dataOf()?.machine);
}
// What bringing preset `p` in asks /api/sessions/:id/guests for, as /api/launch takes it: its model, effort and mode
// (or those picked for it, `how`, "" for its agent's default), its bird, and the folder of its workspace (presetHome)
// with the branch it keeps.
export function presetGuestBody(p: Preset, how: { model?: string; effort?: string; mode?: string } = p) {
  return { agent: p.agent, bird: p.bird, ...(how.model ? { model: how.model } : {}), ...(how.effort ? { effort: how.effort } : {}), ...(how.mode ? { mode: how.mode } : {}), ...placeRequest(presetHome(p)) };
}
const hitter = (words: string[]) => (hay: string) => words.every((x) => new RegExp(`(^|[\\s_,(:/.-])${reEsc(x)}`).test(hay.toLowerCase()));

// What @ lists in a thread's box, for the words typed after it and the box's text before it. Where the message is to who
// it names (addressing): everyone it can be to (guestRows). Further on an @ only mentions one, so nobody to bring in:
// who's in the thread, the box's own agent last (it's the one reading), and nobody where that agent is alone in it.
export function atRows(id: string, words: string[], before: string): GuestRow[] {
  if (addressing(id, before)) return guestRows(id, words, true);
  const own = `thread:${id}`;
  const here = (w: string[]) => guestRows(id, w, true).filter((r) => r.kind === "in");
  if (!here([]).some((r) => r.to !== own)) return [];
  const rows = here(words);
  return [...rows.filter((r) => r.to !== own), ...rows.filter((r) => r.to === own)];
}
// The rows of those in a thread as a tab of its own rather than in its conversation (besideOf), by their threads' names:
// those that need you first. The menu has the first few until you type; a name typed by hand finds any.
const BESIDE = 6;
function besideRows(s: Thread, conversation: string[], menu: boolean): GuestRow[] {
  const needs = (r: Thread) => Number(r.effective === "needs");
  const rows = besideOf(s)
    .filter((r) => !conversation.includes(r.id))
    .sort((a, b) => needs(b) - needs(a))
    .map((r): GuestRow => {
      const what = r.id === overOf(s) ? "parent thread" : r.guest_of ? "guest" : r.side_at ? "side thread" : "task";
      return { kind: "in", beside: true, to: `thread:${r.id}`, agent: r.agent, name: threadName(r), aka: [r.label], sub: `${what}, ${guestWords(r)}`, hay: `${threadName(r)} ${r.title || ""} ${machineOf(r) || ""}`, machine: machineOf(r) };
    });
  return menu ? rows.slice(0, BESIDE) : rows;
}

// The rows @ lists in a thread's box: who's in it, then your agents it can bring in. A guest thread routes @ into
// its parent conversation so you can address peers or bring agents into that shared room directly from the guest's box.
export function guestRows(id: string, words: string[], menu = false): GuestRow[] {
  const s = threadForReply(id);
  if (s?.talk) return s.mine === false ? [] : talkRows(s, words, menu);
  if (!s || s.mine === false) return [];
  const hid = guestHostId(s);
  const parent = hid ? hostWithGuests(hid, s) : null;
  if (hid && !parent) return [];
  const hit = hitter(words);
  if (parent?.talk) {
    const where = parentTitle(parent);
    const rows = talkRows(parent, words, menu).map((r) => ({
      ...r,
      parent: where,
      ...(r.to === `thread:${s.id}` ? { sub: "this thread" } : {}),
    }));
    const apart = besideRows(s, guestsOn(parent).map((g) => g.id), menu && !words.length).map((r) => ({ ...r, parent: where })).filter((r) => hit(r.hay));
    return [...rows.filter((r) => r.kind === "in"), ...apart, ...rows.filter((r) => r.kind !== "in" && !apart.some((x) => sameThread(x, r)))];
  }
  const host = parent || s;
  const where = parent ? parentTitle(parent) : null;
  const inIt: GuestRow[] = together(host).map((x) => {
    const isHost = "host" in x && x.host;
    const machine = machineOf(isHost ? host : (x as Thread));
    const sub = x.id === s.id ? (parent ? "this thread" : "this thread's agent") : isHost ? "parent thread" : `guest, ${guestWords(x as Thread)}`;
    return { kind: "in", to: `thread:${x.id}`, agent: x.agent, name: x.name, aka: x.aka, sub, hay: `${x.name} ${machine || ""}`, machine, ...(where ? { parent: where } : {}) };
  });
  const apart = besideRows(s, together(host).map((x) => x.id), menu && !words.length).map((r) => (where ? { ...r, parent: where } : r));
  const yours = sortAgents((dataOf()?.agents || []).filter((a) => a.mine !== false && !hiddenAgent(a) && guestKind(a.kind)));
  const shared = (a: AgentSeen) => yours.some((x) => x.id !== a.id && x.name === a.name);
  const isNew = (a: AgentSeen) => a.id === host.agent || guestsOn(host).some((g) => g.agent === a.id);
  const agentRow = (a: AgentSeen): GuestRow => ({ kind: "bring", to: `agent:${a.id}`, agent: a.id, name: isNew(a) ? `${a.name} (new)` : a.name, ...(shared(a) && !isNew(a) ? { byId: true } : {}), sub: guestPlaceWords(host, a, where), hay: `${a.name} ${machineOf(a) || ""}`, machine: machineOf(a), ...(where ? { parent: where } : {}) });
  const bring = yours.filter((a) => a.id === host.agent || !guestsOn(host).some((g) => g.agent === a.id)).map(agentRow);
  const joins = joinRows(host, words, menu).filter((r) => !apart.some((x) => sameThread(x, r))).map((r) => (where ? { ...r, parent: where } : r));
  return [...inIt, ...apart, ...(menu ? presetRows(host, yours, bring, where, words.length > 0) : [...presetRows(host, yours, [], where), ...bring]), ...joins].filter((r) => hit(r.hay));
}
const sameThread = (a: GuestRow, b: GuestRow) => a.to.slice(a.to.indexOf(":") + 1) === b.to.slice(b.to.indexOf(":") + 1);
// A preset you saved, as a row to bring in: its agent and machine, where it works (its workspace, as the composer's
// bookmark says it, else the place `host` has for it; null for a thread of yours), then how it runs.
function savedRow(x: PresetItem, host: Thread | null, where: string | null): GuestRow {
  const a = agentOf(x.agent);
  const p = presetAsPicked(x.preset);
  const [who, ...how] = settingsWords(p);
  const home = presetHome(x.preset);
  return { kind: "bring", to: `preset:${x.key}`, agent: a.id, name: x.name, sub: [who, presetPlace(x.preset, host, where), ...how].filter(Boolean).join(" · "), hay: `${x.name} ${a.name} ${machineOf(a) || ""} ${home?.ws.name || ""} preset`, machine: null, preset: true, used: x.used, full: p.mode === "full", ...(where ? { parent: where } : {}) };
}
// Where a preset brought into a thread works, as its row says it: its workspace, on its branch where there's one to be on
// (presetHome), else the place `host` has for it (null for a thread of yours, which has none).
const presetPlace = (p: Preset, host: Thread | null, where: string | null) => {
  const home = presetHome(p);
  return home ? repoWords({ ...p, branch: home.branch }) : host ? placeWords(host, agentOf(p.agent), where) : "";
};
// The presets a thread's box can start a subthread from, last used first, and where each works: in its conversation, as
// @ brings them in.
export function presetPicks(s: Thread): { list: Preset[]; there: (p: Preset) => string } {
  const host = guestParent(s) || s;
  return {
    list: presetItems(getPresets(), talkAgents(), false).flatMap((x) => (x.preset ? [x.preset] : [])),
    there: (p) => presetPlace(p, host.talk ? null : host, host === s ? null : parentTitle(host)),
  };
}
// What the @ list can bring in, with presets (bar/presets.tsx): your presets, last used first, each a thread of its own
// with its settings (an agent that starts the same way every time by its own name), then the agents (`bring`) none of
// them uses, or with a name being typed (`typed`), each agent as it is, which nothing else in the list brings in.
function presetRows(host: Thread, yours: AgentSeen[], bring: GuestRow[], where: string | null, typed = false): GuestRow[] {
  const presets = getPresets();
  const items = presetItems(presets, yours, false);
  if (!items.length) return bring;
  const rows: GuestRow[] = items.map((x) => {
    const a = agentOf(x.agent);
    if (x.kind === "agent") return { ...(bring.find((r) => r.agent === a.id) || { kind: "bring", to: `agent:${a.id}`, agent: a.id, name: a.name, hay: `${a.name} ${machineOf(a) || ""}`, ...(where ? { parent: where } : {}) }), sub: settingsWords({ agent: a.id }).join(" · "), machine: null, preset: true, used: x.used };
    return savedRow(x, host, where);
  });
  const taken = new Set([...(typed ? [] : presets.list.map((p) => p.agent)), ...items.filter((x) => !typed || x.kind === "agent").map((x) => x.agent)]);
  return [...rows, ...bring.filter((r) => !taken.has(r.agent)).map((r) => ({ ...r, bare: true }))];
}
// The agent of yours a handover (ab_draft kind "handover") goes to, as its `to` names it: by its id (as its machine
// found it when the agent drafted it), agent:<id>, or its name when only one of yours has it. Null for none: it can't
// join a thread, it's deactivated, or nothing of yours is called that.
export function handoverAgent(to: string | string[] | null | undefined, agents: AgentSeen[] = dataOf()?.agents || []): AgentSeen | null {
  const want = String(Array.isArray(to) ? to[0] || "" : to || "").trim().replace(/^@/, "").replace(/^agent:/, "");
  if (!want) return null;
  const yours = agents.filter((a) => a.mine !== false && !hiddenAgent(a) && guestKind(a.kind));
  const byName = yours.filter((a) => a.name.toLowerCase() === want.toLowerCase());
  return yours.find((a) => a.id === want) || (byName.length === 1 ? byName[0] : null);
}
// Your threads that are running, for a box's @ (`s`: the thread it's in, null in the composer): one joins as it is,
// with its session, its folder and what it knows. The menu caps results so running threads don't bury context mentions;
// a name typed by hand still resolves any running thread.
export function joinRows(s: Thread | null, words: string[], menu = false): GuestRow[] {
  const taken = new Set(guestsOn(s).map((g) => g.id));
  const hit = hitter(words);
  const running: GuestRow[] = allRows()
    .filter((r) => r.id !== s?.id && r.mine !== false && !r.talk && !r.archived && !r.hidden && !r.cloud && !r.guest_of && !taken.has(r.id) && r.state !== "done" && r.label && guestKind(agentOf(r.agent).kind) && !hiddenAgent(agentOf(r.agent)))
    .sort((a, b) => (b.updated || b.started || "").localeCompare(a.updated || a.started || ""))
    .map((r) => ({ kind: "join", to: `join:${r.id}`, agent: r.agent, name: threadName(r), aka: [r.label], sub: `${r.title ? `${r.title.length > 60 ? `${r.title.slice(0, 59)}…` : r.title} · ` : ""}${guestWords(r)}`, hay: `${threadName(r)} ${r.title || ""} ${machineOf(r) || ""}`, machine: machineOf(r) }));
  const matched = words.length ? running.filter((r) => hit(r.hay)) : running;
  return menu ? matched.slice(0, words.length ? 6 : 5) : matched;
}
export const targetName = (t: string) => (t.startsWith("join:") ? threadLabelled(threadRow(t.slice(5))) || "a thread" : t.startsWith("preset:") ? t.slice(7) : agentOf(t.slice(t.indexOf(":") + 1)).name);
// Whether an @ starts a thread for an agent: one of yours, or a preset's.
export const startsOne = (t: string) => t.startsWith("agent:") || t.startsWith("preset:");
// The agent an @ brings in: "agent:<id>" its own, "preset:<bird>" the preset's. Null for one that brings none in.
export const targetAgent = (t: string): string | null => (t.startsWith("agent:") ? t.slice(6) : t.startsWith("preset:") ? getPresets().list.find((p) => p.bird === t.slice(7))?.agent || null : null);
// What an @ can call the rows: each one's name, and what else its thread goes by.
const rowNames = (rows: GuestRow[]) => rows.flatMap((r) => [r.name, ...(r.aka || [])]);
const isCalled = (r: GuestRow, name: string) => r.name.toLowerCase() === name || !!r.aka?.some((x) => x.toLowerCase() === name);
// The rows of a thread's box (`id`) a name (lower-cased) is: who's in its conversation by that name, else the one agent
// of yours by it to bring in (not each machine's Claude: the one that works in this thread's folder, else the first),
// and the running threads by it.
function rowsNamed(id: string, rows: GuestRow[], name: string): GuestRow[] {
  const matches = rows.filter((r) => isCalled(r, name));
  const here = matches.filter((r) => r.kind === "in");
  if (here.length) return here;
  const bring = matches.filter((r) => r.kind === "bring");
  const s = bring.length > 1 ? threadForReply(id) : null;
  const placeHost = (s && guestParent(s)) || s;
  const one = (placeHost && bring.find((r) => guestPlace(placeHost, agentOf(r.agent)) === "same")) || bring[0];
  return matches.filter((r) => r.kind !== "bring" || r === one);
}
// The rows of a thread's box an "@agent:<id>" at its start is: that agent in its conversation (this thread's own agent
// first), else that agent to bring in. None for one it can't bring in, which is only context.
function rowsById(id: string, rows: GuestRow[], agentId: string): GuestRow[] {
  const a = agentById(dataOf()?.agents, agentId);
  if (!a) return [];
  const here = rows.filter((r) => r.kind === "in" && r.agent === a.id);
  const one = here.find((r) => r.to === `thread:${id}`) || here[0] || rows.find((r) => r.to === `agent:${a.id}`);
  return one ? [one] : [];
}
const byIdIn = (id: string, rows: GuestRow[]) => (agentId: string) => rowsById(id, rows, agentId).length > 0;
// Who a thread's box is to: the @names and "@agent:<id>"s its message starts with (addressedIn), with `host` when its own agent is one.
// An @ further on only mentions an agent (boxMentions), and doesn't bring it in. With none, replyTargets uses the picker.
export function boxTargets(id: string, text: string): { to: string[]; host: boolean } {
  // No @, nobody named: every reply box asks on each render (three times), and the rows are every running thread you
  // have, filtered and sorted, which made the feed's 20 boxes most of what a live update cost.
  if (!text?.includes("@")) return { to: [], host: false };
  const rows = guestRows(id, []);
  const to: string[] = [];
  for (const name of addressedIn(text, rowNames(rows), byIdIn(id, rows)).names) for (const r of name.startsWith("agent:") ? rowsById(id, rows, name.slice(6)) : rowsNamed(id, rows, name)) if (!to.includes(r.to)) to.push(r.to);
  return { to: to.filter((t) => t !== `thread:${id}`), host: to.includes(`thread:${id}`) };
}
// Whether an @ typed after `before` (the box's text up to it) is who the message is to, rather than a mention: it is
// when only @names come before it. The @ list offers to bring agents in only there.
export function addressing(id: string, before: string): boolean {
  if (!before.includes("@")) return !before.trim();
  const rows = guestRows(id, []);
  return addressedIn(before, rowNames(rows), byIdIn(id, rows)).start >= before.length;
}
// The agents and running threads a thread's box mentions after the ones it's to: not in its conversation, so naming them
// brings nothing in. Whoever gets the message is told who they are (asMentions), and can bring one in with ab_ping.
export function boxMentions(id: string, text: string): GuestRow[] {
  if (!text?.includes("@") || text.startsWith("/")) return [];
  const rows = guestRows(id, []);
  const out: GuestRow[] = [];
  for (const name of mentionedIn(text, rowNames(rows), byIdIn(id, rows))) {
    const r = rowsNamed(id, rows, name)[0];
    if (r && r.kind !== "in" && !out.includes(r)) out.push(r);
  }
  return out;
}
// What a thread's box sends: each agent it mentions (boxMentions) as @agent:<id>, and each running thread as
// @thread:<id>, which tell the agent that gets it who and what they are, and how ab_ping reaches them. Who's in its
// conversation stays by the name it has there, which ab_ping takes, and a preset by its own: the server says what it is.
// One beside the conversation (besideOf) goes as @thread:<id> too, and so does everyone when the message is to one that
// is: it isn't in the conversation those names are from.
export function asMentions(id: string, text: string): string {
  if (!text?.includes("@") || text.startsWith("/")) return text;
  const rows = guestRows(id, []);
  const s = threadForReply(id);
  const apart = new Set(rows.filter((r) => r.beside).map((r) => r.to));
  const away = !!s && !s.talk && !!replyTargets(s, text)?.to.some((t) => apart.has(t));
  return mentionsAsTokens(text, rowNames(rows), (name) => {
    const r = rowsNamed(id, rows, name)[0];
    if (r?.kind === "in" && (r.beside || away)) return `@${r.to}`;
    return !r || r.kind === "in" || r.to.startsWith("preset:") ? null : r.kind === "join" ? `@thread:${r.to.slice(5)}` : r.agent ? `@agent:${r.agent}` : null;
  }, byIdIn(id, rows));
}

// The composer keeps an explicit recipient per thread. Unlike a handover, this changes only where its messages
// go. A removed guest remains an invalid selection until you choose again: never silently send its draft to the host.
// `fresh`: an agent or a model picked that nobody in the conversation is or runs on, so what you write starts a
// subthread on it (NewSub). Picking who it goes to drops that.
export const useReplyTo = create<{ to: Record<string, string>; fresh: Record<string, NewSub> }>(() => ({ to: {}, fresh: {} }));
export const setReplyTo = (id: string, recipient: string) => useReplyTo.setState((s) => ({ to: { ...s.to, [id]: recipient }, fresh: without(s.fresh, id) }));
// Back to the thread's own agent, with nothing picked.
export const clearReplyTo = (id: string) => useReplyTo.setState((s) => ({ to: without(s.to, id), fresh: without(s.fresh, id) }));
export const setFresh = (id: string, sub: NewSub | null) => useReplyTo.setState((s) => ({ fresh: sub ? { ...s.fresh, [id]: sub } : without(s.fresh, id) }));
function without<T>(all: Record<string, T>, id: string): Record<string, T> {
  const { [id]: _gone, ...rest } = all;
  return rest;
}
// A subthread to start from a thread's box. `from`: the thread whose conversation it goes on from (a side thread), on
// the same agent; null for another agent, which joins the conversation in a thread of its own (a guest). `preset`: the
// one of your presets it's from, as it was when picked (presetOf: as it is now), whose workspace it works in. `model`,
// `effort`, `mode`: what it runs on; "" for what `from` runs on, or the agent's default. `by`: the menu it was picked in;
// one picked as another model is dropped once the thread's own model is picked again.
export interface NewSub {
  agent: string;
  preset?: Preset;
  from: string | null;
  by: "agent" | "model";
  model: string;
  effort: string;
  mode: string;
}
// A subthread from one of your presets, as it has it.
export function presetSub(p: Preset): NewSub {
  const { model = "", effort = "", mode = "" } = presetAsPicked(p);
  return { agent: p.agent, preset: p, from: null, by: "agent", model, effort, mode };
}
// The preset it's from as you have it now, whatever its name since. One taken out and put back (Undo) has another id, and
// the same settings. Null for none, or one that's gone: what it set stays picked.
export function presetOf(sub: NewSub | null): Preset | null {
  const was = sub?.preset;
  if (!was) return null;
  const { list } = getPresets();
  return list.find((p) => presetId(p) === presetId(was)) || list.find((p) => samePreset(p, was)) || null;
}
// What it goes by until it has a thread: its preset's name, else its agent's.
export const subName = (sub: NewSub) => presetOf(sub)?.bird || agentOf(sub.agent).name;
// The thread that took this one over (plugin/shared/fallbacks.ts): what you write goes there until you switch back.
const tookIt = (s: Thread): string | null => (elsewhere(s.fallback) && guestsOn(s).some((g) => g.id === s.fallback.post && g.label) ? s.fallback.post : null);
export const replyPeople = (s: Thread) => together(s).filter((x) => (x.id === s.id ? !tookIt(s) && (takesWords(s) || s.mine === false) : s.mine !== false));
// An agent brought in whose thread isn't there yet: nothing can be written to it until it is.
export const guestStarting = (s: Thread) => guestsOn(s).find((g) => g.effective === "starting" && !g.label) || null;
// Who's in a thread's conversation, for its box's agent menu: who a reply can go to (replyPeople), for a guest's the
// others in the conversation it's in, then the threads it started, the latest first.
export interface CallPerson {
  id: string;
  agent?: string | null;
  label?: string | null;
  name: string;
  effective?: string;
}
export function callPeople(s: Thread, st: AppState = getApp()): CallPerson[] {
  if (s.mine === false) return [];
  const own: CallPerson[] = replyPeople(s);
  const parent = guestParent(s);
  const peers: CallPerson[] = parent ? together(parent).filter((x) => x.id !== s.id) : [];
  const out = [...own, ...peers];
  for (const r of startedOf(s, st)) if (!out.some((x) => x.id === r.id)) out.push({ id: r.id, agent: r.agent, label: r.label, name: threadName(r), effective: r.effective });
  return out;
}
// The threads a thread started (side threads, tasks), or its subthreads did, that can be written to, the latest first: its
// page's, as their rows have them now, and those that started since. A subthread has none: they're its parent's.
function startedOf(s: Thread, st: AppState): Thread[] {
  const read = st.open?.detail?.id === s.id ? st.open.detail.startedThreads || [] : [];
  const rows = new Map<string, Thread>(read.map((r) => [r.id, { ...r, ...threadRow(r.id, st) }]));
  for (const r of rowsKin(st).started.get(s.id) || []) if (!r.under) rows.set(r.id, r);
  for (const r of rowsKin(st).below.get(s.id) || []) rows.set(r.id, r);
  return [...rows.values()].filter((r) => r.mine !== false && r.label && !r.archived && !r.hidden && !r.cloud).sort((a, b) => (b.updated || b.started || "").localeCompare(a.updated || a.started || ""));
}
// The thread a thread is under (parentOf), as its row says it: its page's record doesn't say the topmost.
const overOf = (s: Thread, st: AppState = getApp()) => parentOf(threadRow(s.id, st) || s);
// Who else is in a thread the way its tabs have them (SubTabs.tsx), beside its conversation: the threads it started, and,
// for a subthread, the thread it's under, that one's guests and the others under it.
function besideOf(s: Thread, st: AppState = getApp()): Thread[] {
  const out = startedOf(s, st);
  const up = overOf(s, st);
  const from = up ? threadForReply(up, st) : null;
  if (from && from.mine !== false && !from.talk && from.label && !from.archived && !from.hidden && !from.cloud) {
    const guests = [...guestsOn(from).map((g) => ({ ...g, ...threadRow(g.id, st) })), ...(rowsKin(st).guests.get(from.id) || [])];
    out.push(from, ...guests.filter((g) => g.label && !g.archived), ...startedOf(from, st));
  }
  return [...new Map(out.filter((r) => r.id !== s.id).map((r) => [r.id, r])).values()];
}
// What the agent menu reads of the page (callPeople, and the agents a subthread can start with), item by item, so it
// draws again only when one of them changes.
export const callReads = (s: Thread, st: AppState = getApp()): unknown[] => [...replyReads(s, "", st), ...startedOf(s, st).map((r) => threadRow(r.id, st)), st.data?.agents, st.auth.presets];
export const replyPerson = (s: Thread, picked = useReplyTo.getState().to) => {
  const over = tookIt(s);
  const takes = takesWords(s) && !over;
  const own = picked[s.id] === s.id && !takes ? null : picked[s.id];
  const id = own || over || (takes ? s.id : guestsOn(s).filter((g) => g.label && takesWords(g)).at(-1)?.id);
  if (!id) return null;
  return replyPeople(s).find((x) => x.id === id) || (id === s.id ? null : callPeople(s).find((x) => x.id === id)) || null;
};
// What the box of a thread that takes no messages starts with nothing picked: a subthread with the thread's own agent,
// which gets the conversation so far. Null while somebody in the thread takes them, and where that agent can't start one.
function nextSub(s: Thread): NewSub | null {
  if (takesWords(s) || s.off || s.talk || s.mine === false || guestParent(s) || guestStarting(s) || replyPerson(s)) return null;
  if (!guestKind(agentOf(s.agent).kind) || !composeAgents().some((a) => a.id === s.agent)) return null;
  return { agent: s.agent, from: null, by: "agent", model: "", effort: "", mode: "" };
}
// The subthread a box is set to start, while the thread it goes on from is still in the conversation.
export const freshOf = (s: Thread): NewSub | null => {
  const sub = useReplyTo.getState().fresh[s.id];
  return sub && (!sub.from || sub.from === s.id || callPeople(s).some((x) => x.id === sub.from)) ? sub : nextSub(s);
};
export const hasReplyPicker = (s: Thread) => replyPeople(s).length > (takesWords(s) && !tookIt(s) ? 1 : 0) || !!useReplyTo.getState().to[s.id];
// @mentions remain explicit addresses, and can name several agents or bring a new one in. Slash command arguments
// aren't addresses: commands belong to the selected recipient, even when their arguments contain an @name.
export const replyMentions = (id: string, text: string) => text.startsWith("/") ? { to: [], host: false } : boxTargets(id, text);
export function replyTargets(s: Thread, text: string): { to: string[]; host: boolean } | null {
  const named = replyMentions(s.id, text);
  if (named.to.length || named.host) return named;
  const recipient = replyPerson(s);
  return !recipient ? null : recipient.id === s.id ? { to: [], host: true } : { to: [`thread:${recipient.id}`], host: false };
}
// What a thread's reply box reads of the page for `text` (ReplyBox's helpers: who's in it, who it goes to, how each
// is doing, their agents), as a list compared item by item: the box draws again when one of them changes, not on every
// update of the rows as every box on the feed did. With an @ in it, all the rows: a name is matched against every
// thread you have running.
export function replyReads(s: Thread, text: string, st: AppState = getApp()): unknown[] {
  if (text?.includes("@") && !text.startsWith("/")) return [st.rows, st.more, st.feed, st.open, st.data?.agents, st.data?.launches, st.auth.presets];
  const on = guestsOn(s);
  const out: unknown[] = [threadForReply(s.id, st), ...on.map((g) => threadForReply(g.id, st))];
  const agents = new Set([s.agent, ...on.map((g) => g.agent)]);
  const hid = s.mine === false || s.talk ? null : guestHostId(s);
  if (hid) {
    const host = threadForReply(hid, st);
    const theirs = rowsKin(st).guests.get(hid) || [];
    out.push(host, st.data?.launches, ...theirs, ...guestsOn(host).map((g) => threadForReply(g.id, st)));
    for (const x of [host, ...theirs, ...guestsOn(host)]) if (x) agents.add(x.agent);
  }
  // The one picked that isn't a guest (a side thread), and what was read of it.
  const to = useReplyTo.getState().to[s.id];
  if (to && to !== s.id) out.push(threadForReply(to, st), useSides.getState().side[to]?.rec);
  // The preset picked, for the name it has now.
  if (useReplyTo.getState().fresh[s.id]?.preset) out.push(st.auth.presets);
  for (const id of agents) {
    const a = agentOf(id, st.data);
    out.push(a.name, a.kind, a.inactive, a.hidden, a.offline);
  }
  return out;
}
// The actual receivers, for their queue state and command support; a new agent has no thread yet.
export function replyThreads(s: Thread, text: string): Thread[] {
  const targets = replyTargets(s, text);
  const parent = guestParent(s);
  const roster = parent ? guestsOn(parent) : guestsOn(s);
  return !targets ? [] : [
    ...(targets.host ? [s] : []),
    ...targets.to.filter((t) => t.startsWith("thread:")).map((t) => {
      const id = t.slice(7);
      const g = roster.find((g) => g.id === id);
      const row = threadForReply(id);
      // A thread it started is only a row here: its record says how it runs.
      return g ? { ...row, ...g } : row && { ...useSides.getState().side[id]?.rec, ...row };
    }).filter(Boolean),
  ];
}

/* ---------- threads you start yourself ---------- */

// The agents a thread of yours can bring in: yours that can be a guest, on any machine of yours.
export const talkAgents = () => sortAgents((dataOf()?.agents || []).filter((a) => a.mine !== false && !hiddenAgent(a) && guestKind(a.kind)));
// What @ lists in a box of yours (`s`, the thread; null in the composer): who's in it, then who it can bring in, your
// presets first.
export function talkRows(s: Thread | null, words: string[], menu = false): GuestRow[] {
  const hit = hitter(words);
  const on = s ? guestsOn(s) : [];
  const inIt: GuestRow[] = on.map((g) => {
    const name = threadName(g);
    return { kind: "in", to: `thread:${g.id}`, agent: g.agent, name, aka: atNames(g, on), sub: guestWords(g), hay: `${name} ${machineOf(g) || ""}`, machine: machineOf(g) };
  });
  const bring: GuestRow[] = talkAgents()
    .filter((a) => !on.some((g) => g.agent === a.id))
    .map((a) => ({ kind: "bring", to: `agent:${a.id}`, agent: a.id, name: a.name, sub: a.folders === false ? "A thread of its own, with no folder: it goes by what's said here" : "A thread of its own", hay: `${a.name} ${machineOf(a) || ""}`, machine: machineOf(a) }));
  const presets = presetItems(getPresets(), talkAgents(), false).filter((x) => x.preset).map((x) => savedRow(x, null, null));
  return [...inIt, ...presets, ...bring, ...joinRows(s, words, menu)].filter((r) => hit(r.hay));
}
export function talkNamed(text: string, s: Thread | null): string[] {
  // No @, nobody named (and no rows to build: boxTargets says why).
  if (!text?.includes("@")) return [];
  const rows = talkRows(s, []);
  const ws = s?.workspace ? workspaces().find((w) => w.id === s.workspace) : null;
  const to: string[] = [];
  for (const name of namesIn(text, rowNames(rows))) {
    const matches = rows.filter((r) => isCalled(r, name));
    const here = matches.filter((r) => r.kind === "in");
    // A name already in this conversation doesn't also bring in a namesake from another machine. One that isn't brings
    // in one agent, not each machine's Claude: an online one in the talk's workspace, else the first online or listed.
    const bring = matches.filter((r) => r.kind === "bring");
    const one =
      (ws && bring.find((r) => !agentOf(r.agent).offline && ws.checkouts.some((c) => c.machine === r.machine))) ||
      bring.find((r) => !agentOf(r.agent).offline) ||
      (ws && bring.find((r) => ws.checkouts.some((c) => c.machine === r.machine))) ||
      bring[0];
    for (const r of here.length ? here : matches.filter((r) => r.kind !== "bring" || r === one)) if (!to.includes(r.to)) to.push(r.to);
  }
  return to;
}
// Who a thread of yours's reply goes to, once you took one off its To row (by thread).
export const useTalkTo = create<{ to: Record<string, string[]> }>(() => ({ to: {} }));
export const setTalkTo = (id: string, to: string[] | null) =>
  useTalkTo.setState((st) => {
    const next = { ...st.to };
    if (to) next[id] = to;
    else delete next[id];
    return { to: next };
  });
// Who its reply goes to unless you change it: the guest that spoke last.
export function talkToNow(s: Thread, msgs: Message[], picked: Record<string, string[]> = useTalkTo.getState().to): string[] {
  if (picked[s.id]) return picked[s.id];
  const on = new Set(guestsOn(s).map((g) => g.id));
  const last = [...(msgs as SaidMsg[])].reverse().find((m) => m.guest && m.from === "agent" && on.has(m.guest));
  return last ? [`thread:${last.guest}`] : [];
}
// One it goes to: its agent, and its thread's label when it's a guest, as threadName reads them.
export const talkTarget = (s: Thread, t: string) => {
  const id = t.slice(t.indexOf(":") + 1);
  const g = t.startsWith("thread:") ? guestsOn(s).find((x) => x.id === id) : null;
  return { agent: g ? g.agent : id, label: g?.label || null };
};
// The messages the page has of a thread: its own page's, else its card's latest.
export const msgsOf = (s: Thread): Message[] => {
  const o = getApp().open;
  return o?.detail?.id === s.id ? o.detail.messages || [] : s.last_messages || [];
};
