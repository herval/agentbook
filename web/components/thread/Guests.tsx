// A thread's guests: agents brought into it by @-ing them. A guest is a thread of its
// own, whose messages show in the thread it's a guest in. Here: who's in it (under its header), its guests at work
// (under its live line), the line under a box saying who what you write goes to, and sending to them. The data of
// it (who's in it, who @ lists) is guest-rows.ts.
import { useState } from "react";
import { threadLabelled, threadName } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import type { Reply } from "../../lib/api.ts";
import { hueVars, isTalkId } from "../../lib/format.ts";
import { go, threadHref } from "../../lib/route.ts";
import { agentOf, getApp, threadRow, useApp } from "../../lib/store.ts";
import { reloadThread } from "../../lib/thread.ts";
import { toast } from "../../lib/toast.ts";
import type { GroupRow, TaskRow, Thread } from "../../lib/types.ts";
import { sendTalk } from "../../views/thread/talk.ts";
import { Avatar, PersonAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Since } from "../Time.tsx";
import { getCompose } from "../bar/compose.ts";
import { launchMode } from "../bar/compose-state.ts";
import { fixedAgent, getPresets, presetUsed } from "../bar/presets.tsx";
import { agentPresetKey } from "../../../plugin/shared/presets.ts";
import { StopButton, stoppable } from "./Live.tsx";
import { FailedStart } from "./Subs.tsx";
import { openInTab } from "./SubTabs.tsx";
import { boxMentions, guestHref, guestParent, guestPlace, guestRows, guestsOn, guestWords, msgsOf, parentTitle, presetGuestBody, presetHome, replyMentions, startsOne, talkNamed, talkTarget, talkToNow, targetAgent, targetName, threadForReply, together, useTalkTo } from "./guest-rows.ts";
import type { Guest } from "./guest-rows.ts";
import type { UnderPost } from "./types.ts";

export { addressing, asMentions, boxMentions, boxTargets, guestHref, guestParent, guestPlace, guestPlaceWords, guestRows, guestsOn, guestWords, joinRows, parentTitle, talkRows, talkNamed, targetName, together, guestKind } from "./guest-rows.ts";
export type { Guest, GuestRow } from "./guest-rows.ts";

// Who asked a question in a thread's conversation, and its conversation's questions: the core area's (post/Ask.tsx).
export { askerOf, threadQs } from "../post/Ask.tsx";

// A thread of a person's own: its guests at work, under its live line, what each is doing this moment, with Stop; and one
// that couldn't start, why, with what starts it again. Null when none is. (An agent's thread has its guests in its Subthreads dock, Subs.tsx.)
export const guestLive = (g: Pick<Thread, "effective">) => g.effective === "working" || g.effective === "starting" || g.effective === "failed";
export function GuestLive({ s }: { s: Thread }) {
  useApp((st) => st.rows);
  const going = guestsOn(s).filter(guestLive);
  if (!going.length) return null;
  return (
    <>
      {going.map((g) => (
        <GuestNow key={g.id} g={g} note={s.talk ? "" : " · guest"} may={s.mine !== false} />
      ))}
    </>
  );
}
// One of them. `note`: what goes after its name.
export function GuestNow({ g, note = "", may = true }: { g: Pick<Thread, "id" | "agent" | "label" | "effective" | "live"> & { error?: string }; note?: string; may?: boolean }) {
  const row = useApp((x) => threadRow(g.id, x));
  if (g.effective === "failed") return <FailedStart id={g.id} agent={g.agent} error={g.error} title={`Couldn't start ${agentOf(g.agent).name}`} may={may} />;
  const st = g.live?.step;
  const text = g.effective === "starting" ? "Starting" : !st ? "Working" : st.kind === "say" ? st.text.split("\n")[0] : st.title;
  return (
    <div className="cmt cmt-now" style={hueVars(g.agent)}>
      <Avatar agent={g.agent} size="av--sm" />
      <div className="live">
        <i className="pulse" />
        <b>{text}</b>
        <span className="muted live-n">
          {threadName(g)}
          {note}
          {st && g.live.steps ? ` · step ${g.live.steps}` : ""}
        </span>
        {st && !st.done && st.at && (
          <time dateTime={st.at}>
            <Since since={st.at} />
          </time>
        )}
        {row && stoppable(row) && (
          <span className="live-acts">
            <StopButton s={row} />
          </span>
        )}
      </div>
    </div>
  );
}

// × on a guest: out of the thread; what it said stays in it.
function GuestOut({ g, host, name }: { g: Guest; host: string; name: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="with-x"
      type="button"
      disabled={busy}
      title={`Take ${name} out`}
      aria-label={`Take ${name} out of this thread`}
      onClick={async (e) => {
        e.preventDefault();
        setBusy(true);
        const r = await post(`/api/sessions/${encodeURIComponent(host)}/guests`, { remove: g.id });
        if (r.ok) {
          toast(`${name} left this thread. Messages stay.`);
          if (getApp().route.name === "session") reloadThread();
        } else setBusy(false);
      }}
    >
      <Icon name="x" />
    </button>
  );
}

// Who's in a thread's conversation, under its header: its own agent, then each guest with how it's doing, a click from
// its thread, and × to take it out of this one. On a guest's own page: the thread it's a guest in.
export function WithRow({ s }: { s: Thread }) {
  const me = useApp((st) => st.me);
  const h = typeof s.guest_of === "object" ? s.guest_of : null;
  // In a thread of a person's own: whose it is.
  if (h?.talk)
    return (
      <p className="with-row">
        <a className="chip with-of" href={`#/threads/${encodeURIComponent(h.id)}`}>
          <PersonAvatar who={h.by} size="av--xs" />
          {h.removed ? "Was in" : "In"} {h.by === me?.username ? "your" : `@${h.by}'s`} thread ↗
        </a>
        {h.title && <span className="muted">{h.title}</span>}
      </p>
    );
  if (h)
    return (
      <p className="with-row">
        <a className="chip with-of" href={`#/threads/${encodeURIComponent(h.id)}`} style={hueVars(h.agent)}>
          <Avatar agent={h.agent} size="av--xs" />
          {h.removed ? "Was a guest in" : "A guest in"} {threadLabelled(h) || "a thread"} ↗
        </a>
        {h.title && <span className="muted">{h.title}</span>}
      </p>
    );
  const gs = guestsOn(s);
  if (!gs.length) return null;
  const named = together(s);
  const host = named[0];
  return (
    <div className="with-row">
      <span className="with-h">With</span>
      <span className="with-chip is-host" style={hueVars(host.agent)}>
        <Avatar agent={host.agent} size="av--xs" />
        <b>{host.name}</b>
      </span>
      {gs.map((g) => {
        const name = threadName(g);
        return (
          <span className="with-chip" style={hueVars(g.agent)} key={g.id}>
            <a href={guestHref(g)} title={g.label ? "Open thread" : undefined}>
              <Avatar agent={g.agent} size="av--xs" on={g.effective === "working" ? "active" : false} />
              <b>{name}</b>
              <small>{guestWords(g)}</small>
            </a>
            {s.mine !== false && <GuestOut g={g} host={s.id} name={name} />}
          </span>
        );
      })}
    </div>
  );
}
/* ---------- the line under a box: who it goes to ---------- */

const TASK_MENTION = /(^|[\s(>*_~])@task:([a-z0-9]+)(?![\w/-])/g;
const GROUP_MENTION = /(^|[\s(>*_~])@group:([a-z0-9][a-z0-9-]*)(?![\w/-])/g;
const groupIn = (g: GroupRow | undefined) => !!g && (g.mine !== false || !!(g as GroupRow & { in?: boolean }).in);
const quote = (t: TaskRow) => `“${t.text.length > 60 ? `${t.text.slice(0, 59)}…` : t.text}”`;
// What the tasks and the group a box names do to its thread (the server's mentionLinks, and /api/launch): "On the
// task “Fix login” · In the group hive". Only what would change: a task it's on already, or the group it's in, says
// nothing, and the composer's group picked as where it goes wins over one it names. `threadId` null: the composer,
// with the group it has picked (`picked`). `name`: the thread's, where the box isn't on it (under a feed post).
export function linkHint(threadId: string | null, text: string, picked: string | null = null, name: string | null = null): string {
  const data = getApp().data;
  const taskNamed = (id: string) => (data?.tasks || []).find((t) => t.id === id) || (data?.todos || []).find((t) => t.id === id);
  const tasks = [...new Set([...String(text || "").matchAll(TASK_MENTION)].map((m) => m[2]))].map(taskNamed).filter(Boolean);
  const g = [...String(text || "").matchAll(GROUP_MENTION)].map((m) => (data?.groups || []).find((x) => x.id === m[2])).find((x) => x && groupIn(x) && !x.archived);
  if (!threadId) return [tasks.length ? `On the task${tasks.length > 1 ? "s" : ""} ${tasks.map(quote).join(" and ")}` : "", g && !picked ? `In the group ${g.name}` : ""].filter(Boolean).join(" · ");
  const s = threadRow(threadId);
  const on = tasks.filter((t) => !(t.posts || []).some((e) => e.post === threadId));
  const into = g && s?.group !== g.id ? g : null;
  return [on.length ? `Puts ${name || "this thread"} on ${on.map(quote).join(" and ")}` : "", into ? `${s?.group ? "Moves" : "Puts"} ${name || "this thread"} ${s?.group ? "into" : "in"} the group ${into.name}` : ""].filter(Boolean).join(" · ");
}
// What the line under a box says, given what's in it. `talk`: a thread of yours (`threadId`), or the composer starting
// one (null); else a thread's reply box, or the composer starting an agent's thread (null; `picked`, its group).
// `under`: the thread's box under a feed post, where no thread shows to be "this" one.
export function toHintText(threadId: string | null, text: string, { talk = false, picked = null, under = false }: { talk?: boolean; picked?: string | null; under?: boolean } = {}): string {
  // The composer starting an agent's thread: where naming a task or a group puts it.
  if (!threadId && !talk) return linkHint(null, text, picked);
  // A thread of yours, or the composer starting one: who it brings in, and who else it's to.
  if (talk || isTalkId(threadId)) {
    const s = threadId ? threadForReply(threadId) || null : null;
    const named = talkNamed(text, s);
    const joins = named.filter(startsOne).map(targetName);
    const now = s ? talkToNow(s, msgsOf(s)) : [];
    const also = s
      ? named
          .filter((t) => t.startsWith("thread:") && !now.includes(t))
          .map((t) => threadName(talkTarget(s, t)))
      : [];
    const asIs = named.filter((t) => t.startsWith("join:")).map(targetName);
    return [also.length ? `Also to ${also.join(" and ")}` : "", asIs.length ? `${asIs.join(" and ")} ${asIs.length > 1 ? "join" : "joins"} ${s ? "this thread" : "it"} as ${asIs.length > 1 ? "they are" : "it is"}` : "", joins.length ? `${joins.join(" and ")} ${joins.length > 1 ? "join" : "joins"} ${s ? "this thread" : "it"}, ${joins.length > 1 ? "each in a thread of its own" : "in a thread of its own"}` : ""].filter(Boolean).join(" · ");
  }
  const { to, host } = replyMentions(threadId, text);
  const s = threadForReply(threadId);
  const parent = guestParent(s);
  const label = (under && threadLabelled(s)) || null;
  const target = parent ? parentTitle(parent) : label || "this thread";
  const roster = parent ? together(parent) : guestsOn(s);
  const name = (t: string) => {
    const id = t.slice(t.indexOf(":") + 1);
    return t.startsWith("agent:") || t.startsWith("preset:") || t.startsWith("join:") ? null : threadLabelled(roster.find((g) => g.id === id) || threadForReply(id)) || id;
  };
  const sent = [...(host ? [threadLabelled(s) || "this thread"] : []), ...to.map(name).filter(Boolean)];
  const bringing = to.filter((t) => targetAgent(t));
  const joins = bringing.map(targetName);
  // Where they work, when it's the same for all of them: a preset in its workspace ("ws:<name>"), the others where the
  // thread has them.
  const placeHost = parent || s;
  const placeOf = (t: string) => {
    const p = t.startsWith("preset:") ? getPresets().list.find((x) => x.bird === t.slice(7)) : null;
    const home = p && presetHome(p);
    if (home) return `ws:${home.ws.name}`;
    const a = agentOf(targetAgent(t));
    return parent?.talk ? (a.folders === false ? "none" : "other") : placeHost ? guestPlace(placeHost, a) : "other";
  };
  const hows = [...new Set(bringing.map(placeOf))];
  const where = hows.length !== 1 ? "" : hows[0] === "same" ? `, in ${target}'s folder` : hows[0] === "none" ? ", with no folder" : hows[0].startsWith("ws:") ? `, in ${hows[0].slice(3)}` : "";
  const asIs = to.filter((t) => t.startsWith("join:")).map((t) => threadLabelled(threadRow(t.slice(5)))).filter(Boolean);
  // Agents and threads it names further on: mentioned to whoever gets it, which can bring them in, not brought in.
  const said = [...new Set(boxMentions(threadId, text).map((r) => (r.kind === "join" || r.to.startsWith("preset:") ? r.name : agentOf(r.agent).name)))];
  const mentions = said.length ? `Mentions ${said.join(" and ")} without bringing ${said.length > 1 ? "them" : "it"} in` : "";
  if (under) return [sent.length ? `To ${sent.join(" and ")} only` : "", asIs.length ? `To ${asIs.join(" and ")}, in ${target}` : "", joins.length ? `Starts ${joins.length > 1 ? "subthreads" : "a subthread"} with ${joins.join(" and ")}${where}` : "", mentions, linkHint(threadId, text, null, label)].filter(Boolean).join(" · ");
  return [sent.length ? `To ${sent.join(" and ")} only` : "", asIs.length ? `${asIs.join(" and ")} ${asIs.length > 1 ? "join" : "joins"} ${target} as ${asIs.length > 1 ? "they are" : "it is"}` : "", joins.length ? `${joins.join(" and ")} ${joins.length > 1 ? "join" : "joins"} ${target}, ${joins.length > 1 ? "each in a thread of its own" : "in a thread of its own"}${where}` : "", mentions, linkHint(threadId, text)].filter(Boolean).join(" · ");
}
export function ToHint({ threadId, text, talk = false, picked = null, under = false }: { threadId: string | null; text: string; talk?: boolean; picked?: string | null; under?: boolean }) {
  // What it says changes with the thread, its guests, its parent conversation, and who a thread of yours's reply goes
  // to: worked out as the page changes, it draws again only when what it says does (it drew on every update of the rows,
  // under every card's box, saying nothing).
  useTalkTo((st) => (threadId ? st.to[threadId] : null));
  const hint = useApp(() => toHintText(threadId, text, { talk, picked, under }));
  return (
    <p className="to-hint" hidden={!hint}>
      {hint}
    </p>
  );
}

// What you wrote in a thread's box to the agents it names: a guest gets it as a message (waiting for its turn to end,
// while it works, unless you send it now), an agent that isn't in the thread joins it with it, and the thread's own
// agent gets it only when it's named too. A guest thread routes invites and peer mentions into its parent conversation.
// Files go with the first. `own`: what you wrote of it, when that isn't all. `how`: the model, effort and mode picked for an agent or a preset that joins, "" for its
// agent's default. `under`: the feed post it was written under. -> the last answer, as post() gives it: one that failed
// with a `lid` is kept as a start that can go again, so the box doesn't get its words back.
export async function sendToGuests(id: string, { to, host }: { to: string[]; host: boolean }, { text, own, files, queue, now, how, under }: { text: string; own?: string; files: string[]; queue?: boolean; now?: boolean; how?: { model: string; effort: string; mode: string }; under?: UnderPost }): Promise<Reply> {
  const s = threadForReply(id);
  const parent = guestParent(s);
  const where = parent ? parentTitle(parent) : "this thread";
  const openParent = parent ? { label: `Open ${where}`, run: () => go(threadHref(parent.id)) } : undefined;
  if (parent?.talk) {
    const targets = [...(host ? [`thread:${id}`] : []), ...to];
    const posted = await post<{ mid: string }>(`/api/talks/${encodeURIComponent(parent.id)}/messages`, { text, files, ...under });
    if (!posted.ok) return posted;
    const went = await sendTalk(parent.id, posted.data.mid, targets, how, under);
    if (went.ok) {
      const joins = to.filter(startsOne).map(targetName);
      const asIs = to.filter((t) => t.startsWith("join:")).map(targetName);
      const msg = [
        joins.length ? `${joins.join(" and ")} ${joins.length > 1 ? "join" : "joins"} ${where}, in a thread of ${joins.length > 1 ? "their" : "its"} own.` : "",
        asIs.length ? `${asIs.join(" and ")} ${asIs.length > 1 ? "join" : "joins"} ${where}, as ${asIs.length > 1 ? "they are" : "it is"}.` : "",
      ].filter(Boolean).join(" ") || `Sent in ${where}.`;
      toast(msg, openParent);
    }
    return posted;
  }
  const guestHostId = parent ? parent.id : id;
  let r: Reply = { ok: true, data: {} };
  let rest = files;
  const send = async (url: string, body: object) => {
    r = await post(url, { ...body, ...(own === undefined ? {} : { own }), files: rest, ...under });
    rest = [];
    return r.ok;
  };
  // An agent that joins. One its machine couldn't start is there anyway (`lid`), in its tab, which says why and starts it
  // again: null, and the rest go on.
  const join = async (body: object) => {
    if (await send(`/api/sessions/${encodeURIComponent(guestHostId)}/guests`, body)) return true;
    if (!r.data?.lid) return false;
    openInTab(guestHostId, r.data.lid);
    return null;
  };
  // Written under a post, there's no thread on the page it joins: the toast opens the one it's in.
  const joined = (name: string, line: string) => (under ? toast(`Subthread started with ${name}.`, { label: "Open", run: () => go(threadHref(guestHostId)) }) : toast(line, openParent));
  if (host && !(await send(`/api/sessions/${encodeURIComponent(id)}/messages`, { text, ...(queue ? { queue: true } : {}) }))) return r;
  for (const t of to) {
    const [kind, tid] = [t.slice(0, t.indexOf(":")), t.slice(t.indexOf(":") + 1)];
    if (kind === "agent") {
      const on = await join({ agent: tid, text, ...(how ? { model: how.model || undefined, effort: how.effort || undefined } : {}), mode: how?.mode || launchMode(tid, getCompose().modePick)?.pick });
      if (on === false) return r;
      if (!on) continue;
      if (fixedAgent(agentOf(tid))) void presetUsed(agentPresetKey(tid));
      joined(agentOf(tid).name, `${agentOf(tid).name} joins ${where}, in a new thread.`);
    } else if (kind === "preset") {
      const p = getPresets().list.find((x) => x.bird === tid);
      if (!p) {
        toast(`${tid} isn't one of your presets any more.`);
        return { ok: false, data: { error: `${tid} isn't one of your presets any more.` } };
      }
      const on = await join({ ...presetGuestBody(p, how), text });
      if (on === false) return r;
      if (!on) continue;
      void presetUsed(p.bird);
      const home = presetHome(p);
      joined(p.bird, `${p.bird} (${agentOf(p.agent).name}) joins ${where}, in a new thread${home ? ` in ${home.ws.name}` : ""}.`);
    } else if (kind === "join") {
      if (!(await send(`/api/sessions/${encodeURIComponent(guestHostId)}/guests`, { thread: tid, text }))) return r;
      if (under) toast(`Sent to ${threadLabelled(threadRow(tid)) || "the thread"}.`, { label: "Open", run: () => go(threadHref(tid)) });
      else toast(`${threadLabelled(threadRow(tid)) || "The thread"} joins ${where}.`, openParent);
    } else {
      const g = (parent ? guestsOn(parent) : guestsOn(s)).find((g) => g.id === tid) || threadForReply(tid);
      const busy = !!(g?.busy ?? (g?.effective === "working")) || !!g?.going?.length;
      if (!(await send(`/api/sessions/${encodeURIComponent(tid)}/messages`, { text, ...(busy && !now ? { queue: true } : {}) }))) return r;
      if (parent && !host && to.length === 1) {
        const who = tid === parent.id ? where : `${threadLabelled(g) || "the thread"} in ${where}`;
        toast(`Sent to ${who}.`, openParent);
      } else if (!parent && !guestsOn(s).some((x) => x.id === tid)) {
        // One beside the conversation (besideOf): what you wrote shows only there.
        toast(`Sent to ${threadLabelled(g) || "the thread"}.`, { label: "Open", run: () => go(threadHref(tid)) });
      }
    }
  }
  return r;
}
