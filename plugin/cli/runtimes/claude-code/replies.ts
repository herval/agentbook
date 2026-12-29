// The reply that ends a Claude Code turn, on its thread once, whatever went wrong on the way. The Stop hook sends it,
// in the 5 seconds it gets: with agentbook-cli too busy to answer in them, restarting or off, or the hook killed before
// it got that far, the reply was lost without a word. Claude Code writes the same words in the session's transcript
// before that hook runs, so agentbook-cli goes by the transcript for each one the hook didn't get here
// (transcript.ts's closings).
//
// How far each thread's replies are settled (on the thread, or left out of it) is kept in the store's settings, by when
// the last one was said, so what was lost while agentbook-cli was off comes in when it's back, and what's from before
// its thread, or from while its person had it off agentbook, never does.

import { conversationOf } from "../../../shared/store.ts";
import type { Op } from "../../../shared/ops.ts";
import type { Closing } from "../../transcript.ts";
import { mine } from "./host.ts";
import type { ClaudeHost } from "./host.ts";

// How long the Stop hook has to get its reply here: its 5 seconds (hooks.json), and as many again on a loaded machine.
// Its transcript saying the hooks are done ends the wait.
const HOOK_MS = Number(process.env.AGENTBOOK_REPLY_WAIT_MS || 10e3);
// The ops a lost reply goes before: what's said after it, the next turn, what that turn says of itself (its shape would
// go on this reply), and the session's end, after which its transcript is soon followed no more.
const AFTER = new Set(["message.add", "session.shape", "session.gone", "session.sleep"]);

export type Replies = ReturnType<typeof createReplies>;
export function createReplies(h: ClaudeHost) {
  const { state, store, log, transcripts, started, closingWords } = h;
  const now = () => new Date().toISOString();
  // For the threads from before this was kept: their replies count from its first run.
  const SINCE = "replies_since";
  if (!store.tables.meta(SINCE)) store.tables.setMeta(SINCE, now());
  const since = store.tables.meta(SINCE);
  const settledTo = (post: string) => store.tables.meta(`replied:${post}`) || since;
  const settle = (post: string, at: string) => store.tables.setMeta(`replied:${post}`, at);

  const words = (t: string | undefined) => String(t || "").slice(0, 12000).replace(/\s+/g, " ").trim();
  // The thread's message can end with the question of its next-step box (closingWords).
  const same = (a: string | undefined, b: string | undefined) => {
    const [x, y] = [words(a), words(b)];
    return !!x && !!y && (x.startsWith(y) || y.startsWith(x));
  };
  const said = (post: string) => conversationOf(state, post).filter((m) => m.from === "agent" && m.via === "terminal");
  const onThread = (post: string, c: Closing) => said(post).some((m) => m.at >= c.at && (same(m.text, c.text) || (!m.ext && Date.parse(m.at) - Date.parse(c.at) < HOOK_MS)));
  const hookDone = (c: Closing) => c.over || Date.now() - Date.parse(c.at) >= HOOK_MS;

  const waiting = new Set<string>(); // posts with a reply whose hook may still get it here
  const at = new Set<string>(); // posts being settled: what that commits doesn't start it again

  function bringIn(post: string, c: Closing) {
    if (!onThread(post, c)) {
      const left = closingWords(post, c.text, { at: c.at, ext: `said:${c.id}`, since: c.since });
      log(`${state.sessions[post]?.label}: its reply of ${c.at} never got here: ${left ? `left out (${left})` : "added from its transcript"}`);
    }
    settle(post, c.at);
  }
  // Its replies that never got here, oldest first. `patient`: one whose hook may still be on its way is left to it.
  function catchUp(post: string, { patient = false } = {}) {
    const s = state.sessions[post];
    waiting.delete(post);
    if (!started() || !mine(s) || at.has(post)) return;
    at.add(post);
    try {
      for (const c of transcripts.closings(s, settledTo(post))) {
        if (patient && !hookDone(c) && !onThread(post, c)) return void waiting.add(post);
        bringIn(post, c);
      }
    } catch (e) {
      log(`replies: ${post}: ${e.message}`);
    } finally {
      at.delete(post);
    }
  }

  // A reply from the Stop hook, which had it at `hookAt` (a hook from before it said so: now). Why it was left out, or
  // null when it's on the thread.
  function fromHook(post: string, text: string, hookAt = now()): string | null {
    const s = state.sessions[post];
    if (!mine(s) || at.has(post)) return closingWords(post, text);
    at.add(post);
    try {
      const list = transcripts.closings(s, settledTo(post));
      // Its transcript may not have this one yet: written there as the hook starts.
      const i = list.findLastIndex((c) => c.at <= hookAt && same(c.text, text));
      for (const c of i < 0 ? list.filter(hookDone) : list.slice(0, i)) bringIn(post, c);
      if (i < 0) {
        // Here already, from its transcript: this one was heard after its hook gave up. The same words again in a later
        // turn have that turn's prompt between.
        const m = said(post).at(-1);
        if (m?.ext?.startsWith("said:") && m.at <= hookAt && same(m.text, text) && !transcripts.promptedBetween(s, m.at, hookAt)) return "already on the thread";
      }
      const c = list[i];
      // One heard late says when it was said, and only its own turn's words count for it.
      const late = Date.now() - Date.parse(hookAt) > 2000;
      const left = closingWords(post, text, late ? { at: c?.at || hookAt, since: c?.since } : undefined);
      if (c) settle(post, c.at);
      return left;
    } finally {
      at.delete(post);
    }
  }

  // Around each op agentbook-cli commits (daemon.ts): what was lost goes in first.
  function before(op: Op) {
    const post = "post" in op ? op.post : null;
    if (post && (AFTER.has(op.t) || (op.t === "session.status" && op.turn === "start"))) catchUp(post);
  }
  // A new thread's replies count from its start: a little before it, as the hook that ends its first turn can be the one
  // that makes it. One followed again counts from then.
  const isNew = (op: Op) => op.t === "session.hello" && !state.sessions[op.session_id || op.proc];
  function after(op: Op, fresh: boolean) {
    if (op.t === "session.hello" && fresh) {
      const post = state.procs[op.proc];
      if (post && mine(state.sessions[post]) && !store.tables.meta(`replied:${post}`)) settle(post, new Date(Date.now() - HOOK_MS).toISOString());
    } else if (op.t === "session.off" && !op.off) settle(op.post, now());
  }

  return { waiting, catchUp, fromHook, before, isNew, after };
}
