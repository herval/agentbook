// Threads you start yourself: a thread of yours, not an agent's, on the server, with no
// machine behind it. Each agent you name in it joins it as a guest, a thread of its own whose messages show in it.
// Writing in it wakes only who a message is to: the To row over its box, which starts as the agent you're answering,
// and whoever the box names. Here: starting one, replying in one, and sending what you wrote to who it's to.
import { create } from "zustand";
import { getApp } from "../../lib/store.ts";
import { post, sendStaged } from "../../lib/api.ts";
import type { Reply } from "../../lib/api.ts";
import { putBack, setDraft } from "../../lib/hooks.ts";
import { reloadThread } from "../../lib/thread.ts";
import { toast } from "../../lib/toast.ts";
import { msgsOf, presetGuestBody, setTalkTo, startsOne, talkNamed, talkToNow, targetName, threadForReply } from "../../components/thread/guest-rows.ts";
import { putBackStaged, saidWith, takeStaged } from "../../components/thread/staged.tsx";
import { getCompose } from "../../components/bar/compose.ts";
import { launchMode } from "../../components/bar/compose-state.ts";
import { getPresets, presetUsed } from "../../components/bar/presets.tsx";
import { askToShare } from "../../components/people/ShareAsk.tsx";
import type { UnderPost } from "../../components/thread/types.ts";

export { talkAgents, talkNamed, talkRows, talkTarget, talkToNow, setTalkTo, useTalkTo } from "../../components/thread/guest-rows.ts";

// The boxes sending now, by draft key: their Send waits.
export const useTalkSending = create<{ keys: Set<string> }>(() => ({ keys: new Set() }));
const sending = (key: string, on: boolean) =>
  useTalkSending.setState((s) => {
    const keys = new Set(s.keys);
    if (on) keys.add(key);
    else keys.delete(key);
    return { keys };
  });

// What you wrote, to each it goes to: an agent in it gets it in its thread; one that isn't, or a preset, joins with it.
// `how`: the model, effort and mode picked for a preset, else its own. `under`: the feed post it was written under.
// -> the last answer, as post() gives it, or that of one that couldn't start.
export async function sendTalk(id: string, mid: string, to: string[], how?: { model: string; effort: string; mode: string }, under?: UnderPost): Promise<Reply> {
  let r: Reply = { ok: true, data: {} };
  let failed: Reply | null = null;
  for (const t of to) {
    const x = t.slice(t.indexOf(":") + 1);
    const preset = t.startsWith("preset:") ? getPresets().list.find((p) => p.bird === x) : null;
    if (t.startsWith("preset:") && !preset) {
      const error = `${x} isn't one of your presets any more.`;
      toast(error);
      return { ok: false, data: { error } };
    }
    r = await post(`/api/talks/${encodeURIComponent(id)}/send`, { mid, ...under, ...(preset ? presetGuestBody(preset, how) : t.startsWith("agent:") ? { agent: x, mode: launchMode(x, getCompose().modePick)?.pick } : t.startsWith("join:") ? { join: x } : { thread: x }) });
    // One its machine couldn't start is in the thread anyway, with what starts it again: the rest go on.
    if (!r.ok && r.data?.lid) {
      failed = r;
      continue;
    }
    if (!r.ok) break;
    if (preset) void presetUsed(preset.bird);
  }
  return failed || r;
}

// The composer, with You picked: a thread of yours, and the agents its text names join it. `files`: what's attached
// to the box (uploaded here); `workspace`, `people`: the composer's picks. The composer clears its box first, and
// puts what was in it back when this says it didn't start (""). -> its id.
export async function startTalk(text: string, files: File[] = [], { workspace, people }: { workspace?: string; people?: { user: string; role: string }[] } = {}): Promise<string> {
  text = text.trim();
  if (!text) return "";
  const to = talkNamed(text, null);
  try {
    const ids = await sendStaged(files, null);
    const r = await post("/api/talks", { text: saidWith(text, files), workspace: workspace || undefined, people, files: ids });
    if (!r.ok) return "";
    const names = to.map(targetName);
    const went = await sendTalk(r.data.id, r.data.mid, to);
    if (went.ok) toast(names.length ? `Started with ${names.join(" and ")}.` : "Started.");
    return r.data.id;
  } catch (err) {
    toast(err.message);
    return "";
  }
}

// A reply of yours in it (its box, `c:<id>`): kept there, then sent to its To and to whoever it names. The box empties
// as it goes, and gets what was in it back if it didn't.
export async function replyTalk(id: string, text: string): Promise<boolean> {
  const key = `c:${id}`;
  if (useTalkSending.getState().keys.has(key)) return false;
  const s = threadForReply(id);
  text = text.trim();
  const staged = takeStaged(key);
  if (!s || (!text && !staged.length)) return putBackStaged(key, staged), false;
  if (!text) {
    putBackStaged(key, staged);
    toast("Say something with what you attach.");
    return false;
  }
  const to = [...new Set([...talkToNow(s, msgsOf(s)), ...talkNamed(text, s)])];
  sending(key, true);
  setDraft(key, "");
  let r: Reply = { ok: false };
  try {
    const files = await sendStaged(staged, null);
    r = await post(`/api/talks/${encodeURIComponent(id)}/messages`, { text: saidWith(text, staged), files });
    if (r.ok) {
      setTalkTo(id, null);
      const joins = to.filter(startsOne).map(targetName);
      const asIs = to.filter((t) => t.startsWith("join:")).map(targetName);
      const went = await sendTalk(id, r.data.mid, to);
      if (went.ok && (joins.length || asIs.length)) toast([joins.length ? `${joins.join(" and ")} ${joins.length > 1 ? "join" : "joins"} this thread, in a thread of ${joins.length > 1 ? "their" : "its"} own.` : "", asIs.length ? `${asIs.join(" and ")} ${asIs.length > 1 ? "join" : "joins"} this thread, as ${asIs.length > 1 ? "they are" : "it is"}.` : ""].filter(Boolean).join(" "));
      if (getApp().open?.id === id) reloadThread();
      // Contacts it names who can't see it: the bar over the box offers to share it with them.
      void askToShare(id, text);
    }
  } catch (err) {
    toast(err.message);
  } finally {
    sending(key, false);
    if (!r.ok) {
      putBack(key, text);
      putBackStaged(key, staged);
    }
  }
  return r.ok;
}

// A guest taken out of a thread of yours: what it said stays in it.
export async function talkOut(id: string, guest: string, name: string) {
  const r = await post(`/api/talks/${encodeURIComponent(id)}/guests`, { remove: guest });
  if (r.ok) toast(`${name} left this thread. Messages stay.`);
  reloadThread();
}
// Archived, or back on your feed.
export async function talkArchive(id: string, archived: boolean): Promise<boolean> {
  const r = await post(`/api/talks/${encodeURIComponent(id)}`, { archived: !archived });
  if (r.ok) toast(archived ? "Back on your feed." : "Archived. Writing in it brings it back.");
  if (getApp().open?.id === id) reloadThread();
  return r.ok;
}
