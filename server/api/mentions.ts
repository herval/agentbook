// Resolving @thread:<id>, @agent:<id> and @handle mentions, and links to threads, on the server: permission checks,
// inline summaries for mentionNote (plugin/shared/mentions.ts), and referenced-thread discovery for UI rows.

import { AGENT_MENTION, mentionsAfter, PERSON_MENTION, THREAD_MENTION } from "../../plugin/shared/mentions.ts";
import type { NamedAgent, NamedPerson, NamedPreset, NamedThread } from "../../plugin/shared/mentions.ts";
import { bookOf, samePresetName } from "../../plugin/shared/presets.ts";
import type { User } from "../accounts.ts";
import { PING_HEAD } from "../../plugin/shared/guests.ts";
import { isTalkId, talkText, talkTitle } from "../../plugin/shared/talks.ts";
import { conversationOf, sessionDetail } from "../../plugin/shared/store.ts";
import { capsOf, isListed } from "../../plugin/shared/runtimes.ts";
import { accounts, relay, state } from "../core/state.ts";
import type { Viewer } from "../core/http.ts";
import type { AgentRef } from "../core/types.ts";
import type { Device } from "../relay.ts";
import { agentRef, allPosts, isOwner, namedAgentRef, ownerName, ownerOf, pingName, postRef, threadNameOf, agentOfPost } from "../core/refs.ts";
import { contactOf, seesPost, seesWork, seesAgent } from "../core/follows.ts";
import { threadsLinked } from "../core/links.ts";
import { connection } from "./contacts-connection.ts";
import { postLink, titleOf } from "./cli.ts";
import { talkConversation, talkOf, talkPerson, talkRecord, talkSeen } from "./talks.ts";
import { asksOf } from "./answers.ts";
import { keptOutFrom } from "./thread-search.ts";

// Strip trailing agentbook context notes and peer-ping headers so referencing a thread never recursively embeds old
// Named: blocks from its messages.
function stripAgentNote(text: string | null | undefined): string {
  return String(text || "")
    .replace(PING_HEAD, "")
    .split(/\n\n(?:Named|Attached files|From your thread since your last turn):\n/)[0]
    .trim();
}

// The threads a message names with @thread:<id>, or links to, that its sender may see, by matched token id or by the
// link as written, with compact inline context (title, status, latest results and recent messages) for mentionNote.
// Empty when it names none. A link lets the agent read a thread, no more: ab_answer goes by an @ or a name (answers.ts).
export function threadsNamed(req: Viewer, text: string | null | undefined): Record<string, NamedThread> {
  if (!req.user || !text) return {};
  const out: Record<string, NamedThread> = {};
  const refs = [
    ...[...String(text).matchAll(THREAD_MENTION)].map((m) => ({ key: m[2], ref: m[2], link: null })),
    ...threadsLinked(text).map((l) => ({ key: l.url, ref: l.id, link: { answers: false, ...(l.msg ? { msg: l.msg } : {}) } })),
  ];
  for (const { key, ref, link } of refs) {
    if (key in out) continue;
    if (isTalkId(ref)) {
      const tk = talkOf(ref);
      if (!tk || !talkSeen(req, tk)) continue;
      const mine = tk.owner === req.user.id;
      const rec = talkRecord(req, tk);
      const convo = talkConversation(req, tk);
      const person = talkPerson(tk);
      const last = convo
        .filter((msg) => !msg.queued && msg.text)
        .slice(-3)
        .map((msg) => {
          const gp = msg.guest ? postRef(msg.guest) : null;
          return {
            from: msg.from === "human" ? person : threadNameOf(gp, "agent"),
            text: stripAgentNote(msg.text),
          };
        })
        .filter((msg) => msg.text);
      out[key] = {
        id: tk.id,
        talk: true,
        title: talkTitle(tk),
        whose: mine ? undefined : `@${accounts.byId(tk.owner)?.username || tk.by || "someone"}`,
        status: tk.archived ? "archived" : rec.effective,
        link: postLink(tk.id),
        description: stripAgentNote(talkText(tk)) || null,
        last,
        can_read: true,
        ...link,
      };
      continue;
    }
    const p = postRef(ref);
    if (!p || !seesPost(req, p)) continue;
    const mine = isOwner(req, p.D);
    const workOk = seesWork(req, p);
    const d = sessionDetail(p.D.store.state, p.local);
    const showAgent = mine || seesAgent(req, agentOfPost(p));
    const person = ownerOf(p.D)?.display_name || ownerOf(p.D)?.username || "the person";
    const results = workOk ? (p.s.updates || []).filter((u) => !u.changes && u.text).slice(-3).map((u) => u.text) : [];
    const msgs = conversationOf(p.D.store.state, p.local).filter((msg) => !msg.queued && !msg.command && !msg.poll && !msg.goal && msg.text);
    const last = msgs
      .slice(-3)
      .map((msg) => ({
        from: msg.ping ? `${pingName(msg.ping)} -> ${threadNameOf(p, "agent")}` : msg.from === "human" ? person : (p.s.label ? threadNameOf(p) : showAgent ? p.agent?.name : null) || "agent",
        text: stripAgentNote(msg.text),
      }))
      .filter((msg) => msg.text);
    out[key] = {
      id: p.id,
      label: p.s.label || null,
      title: titleOf(p.s),
      agent: showAgent ? p.agent?.name || null : null,
      whose: mine ? undefined : `@${ownerName(p.D)}`,
      status: p.s.archived ? "archived" : d.finished ? "done" : d.effective === "done" ? "idle" : d.effective,
      repo: p.s.repo || null,
      branch: p.s.branch || null,
      link: postLink(p.id),
      description: p.s.text || null,
      results,
      last,
      ...(mine ? asksOf(p, req.user) : {}),
      can_read: true,
      ...link,
    };
  }
  return out;
}

// Person `uid`'s agent `a` as every page of theirs reads it: "<machine>~<id>", its machine's name and its id there.
// A page names a machine's agents its own way (the first machine to have "claude" gets "claude"; another's is
// "<machine>~claude"), so "claude" on one page is another machine's Claude on the next. null when that doesn't name it
// here (two machines of theirs with one name).
export function agentByMachine(uid: string | null | undefined, a: AgentRef | null): string | null {
  if (!uid || !a || ownerOf(a.D)?.id !== uid) return null;
  const id = `${a.D.name}~${a.local}`;
  const back = namedAgentRef(id, uid);
  return back && back.D === a.D && back.local === a.local ? id : null;
}
// What a person wrote, with each agent of theirs it names (@agent:<id>, by this page's id) named by its machine
// (agentByMachine): what's written on one page is read on others, such as the page of the machine its thread is on,
// where the agent that gets it pings the one it names (guests.ts, namedAgentIn). Anything else stays as written.
export function agentsByMachine(user: User | null | undefined, text: string): string {
  if (!user || !text || !text.includes("@agent:")) return text;
  return text.replace(AGENT_MENTION, (m, pre, id) => {
    const named = agentByMachine(user.id, namedAgentRef(id, user.id));
    return named ? `${pre}@agent:${named}` : m;
  });
}

// The agents a message names with @agent:<id> that its sender may see, by matched token id, with their metadata and
// active threads (excluding any workspace kept out of agent search from `fromPost`) for mentionNote. `ping`: the
// message is to a thread's agent, whose ab_ping brings in one of the sender's own named there that can join a thread
// (guests.ts's pingIn), which its line then says, by the id every page of theirs reads. `self`: the agent the note
// is for (by default `fromPost`'s), which a ping can't bring in: it's told the one it names is itself.
export function agentsNamed(req: Viewer, text: string | null | undefined, fromPost?: string | null, { ping = false, self }: { ping?: boolean; self?: { D: Device; local: string } | null } = {}): Record<string, NamedAgent> {
  if (!req.user || !text || !text.includes("@agent:")) return {};
  const out: Record<string, NamedAgent> = {};
  let kept: Set<string> | null = null;
  const from = fromPost ? postRef(fromPost) : null;
  const me = self !== undefined ? self : from ? { D: from.D, local: from.s.agent } : null;
  for (const m of String(text).matchAll(AGENT_MENTION)) {
    const ref = m[2];
    if (ref in out) continue;
    const a = namedAgentRef(ref, req.user.id);
    if (!a) continue;
    const mine = isOwner(req, a.D);
    if (!seesAgent(req, a)) continue;
    const itself = !!me && me.D === a.D && me.local === a.local;
    if (!kept) kept = keptOutFrom(fromPost);
    const threads = [...allPosts()]
      .filter((p) => relay.idOf(p.D, p.s.agent) === a.id && !p.s.archived && !p.s.hidden && !kept.has(p.id) && seesPost(req, p))
      .sort((x, y) => String(y.s.updated || y.s.started || "").localeCompare(String(x.s.updated || x.s.started || "")))
      .slice(0, 3)
      .map((p) => {
        const d = sessionDetail(p.D.store.state, p.local);
        return {
          id: p.id,
          label: p.s.label || null,
          title: titleOf(p.s),
          status: d.finished ? "done" : d.effective === "done" ? "idle" : d.effective,
        };
      });
    const host = a.a.host || relay.infoOf(a.D)[`agent:${a.local}`]?.host || null;
    out[ref] = {
      id: a.id,
      name: a.a.name,
      kind: a.a.kind || null,
      machine: mine ? a.D.name : null,
      host: mine ? host : null,
      whose: mine ? undefined : `@${ownerName(a.D)}`,
      bio: a.a.bio || null,
      online: mine ? relay.online(a.D) : undefined,
      threads,
      ...(itself ? { self: true, to: agentByMachine(req.user.id, a) || a.id } : ping && mine && capsOf(a.a.kind).guests ? { joins: true, to: agentByMachine(req.user.id, a) || a.id } : {}),
    };
  }
  return out;
}

// The presets of `user`'s a message names ("@abastra"), once each, for mentionNote: not those it's addressed to, which
// join on their own, unless `addressed` (a thread's first message goes to the agent it starts). `not`: the preset the
// note is for. "@abastra 5" is a thread's name, not its preset's, and "@Codex and @abastra" is addressed to both, so the
// person's threads and agents are read as names too.
export function presetsNamed(user: User | null | undefined, text: string | null | undefined, { addressed = false, not }: { addressed?: boolean; not?: string | null } = {}): NamedPreset[] {
  const list = user && text?.includes("@") ? bookOf(state.prefs?.[user.id]).list : [];
  if (!list.length || !mentionsAfter(text, list.map((p) => p.bird), true).length) return [];
  const others = new Set<string>();
  for (const D of relay.devices.values()) if (ownerOf(D)?.id === user.id) for (const a of Object.values(D.store.state.agents)) if (isListed(a)) others.add(a.name || "");
  for (const p of allPosts()) if (p.s.label && ownerOf(p.D)?.id === user.id) others.add(p.s.label).add(threadNameOf(p));
  const out: NamedPreset[] = [];
  for (const { name, at } of mentionsAfter(text, [...list.map((p) => p.bird), ...others], addressed)) {
    const p = list.find((x) => samePresetName(x.bird, name));
    const a = p && agentRef(p.agent);
    if (!a || out.some((x) => x.name === p.bird) || (not && samePresetName(p.bird, not))) continue;
    out.push({ name: p.bird, at, agent: a.a.name, machine: a.D.name, model: p.model, effort: p.effort, workspace: (p.ws && state.workspaces[p.ws]?.name) || null });
  }
  return out;
}

// The people a message's sender names by @handle, by lowercase username: their contacts only, as what they publish
// names nobody else (../publish.ts). Who they are, never what they've shared: their things are kept from agents.
export function peopleNamed(user: User | null | undefined, text: string | null | undefined): Record<string, NamedPerson> {
  if (!user || !text || !text.includes("@")) return {};
  const out: Record<string, NamedPerson> = {};
  for (const m of String(text).matchAll(PERSON_MENTION)) {
    const h = m[2].toLowerCase();
    if (h in out) continue;
    const u = accounts.byUsername(h);
    if (!u || u.id === user.id || !contactOf(user.id, u.id)) continue;
    out[h] = { username: u.username, name: u.display_name || null, bio: u.bio || null, elsewhere: !!connection.remote(u.id) };
  }
  return out;
}

// Every thread id named with @thread:<id> across `texts`, resolved through folded session ids.
export function mentionedThreadIds(texts: (string | null | undefined)[]): Set<string> {
  const ids = new Set<string>();
  for (const text of texts) {
    if (!text || !text.includes("@thread:")) continue;
    for (const m of String(text).matchAll(THREAD_MENTION)) {
      const ref = m[2];
      ids.add(isTalkId(ref) ? ref : postRef(ref)?.id || ref);
    }
  }
  return ids;
}
