// A message in a thread's conversation (the old page's bubble): yours or its agent's, a guest's, a routine's run, a
// slash command's output, a file it sent; with what agentbook draws for a reply (its turn's shape, link cards),
// a message that couldn't be delivered, and what you sent on the side.
import { type ReactNode, useContext } from "react";
import { agentName, inactiveAgent, kindCaps, postOwner, resumable, runtimeOfRow, threadName, typedIn } from "../../lib/agents.ts";
import { ThemedThread } from "./page-ui.ts";
import { runtimeInfo } from "../../../plugin/shared/runtimes.ts";
import { pingWords } from "../../../plugin/shared/guests.ts";
import { HOOK_HEADER, HOOK_MISSED } from "../../../plugin/shared/hooks.ts";
import { newsLines } from "../../../plugin/shared/goals.ts";
import { wakeOf } from "../../../plugin/shared/wakes.ts";
import { postHref } from "../post/FeedPostCard.tsx";
import { post } from "../../lib/api.ts";
import { waits } from "../../lib/agents.ts";
import { clock, hueVars } from "../../lib/format.ts";
import { isImage, postPics } from "../../lib/markdown.ts";
import { agentNamesOf, plainMentions } from "../../lib/mentions.tsx";
import { routineHref, threadHref } from "../../lib/route.ts";
import { MARKS_HEAD, codexLimit, codexSignedOut, dvQuote, marksQuote, wordsQuote } from "../../lib/said.ts";
import { agentOf, getApp, threadRow, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { Message, Thread, ThreadDetail } from "../../lib/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { RefusedBox } from "../StartError.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import type { MdRun } from "../Markdown.tsx";

import { ArtifactFrame, Cover, FileChip, artifactOf, isPicFile } from "./FileChip.tsx";
import { useLinkSeen } from "./link-seen.ts";
import { knownFiles, namedFiles } from "./msg-pics.ts";
import { plainParts } from "./Plain.tsx";
import { DvQuoteView, MarkedPic, MarksQuoteView, WordsQuoteView } from "./Quotes.tsx";
import { ShapedBody, hasShape, linesOf } from "./ReplyShape.tsx";
import { toggleMsgOpen, useMsgOpen } from "./reply-state.ts";
import { getDraft } from "../../lib/hooks.ts";
import { hasReplyPicker, msgsOf, replyMentions, replyPeople, setReplyTo } from "./guest-rows.ts";
import type { Guest } from "./guest-rows.ts";
import "./Runs.tsx"; // sets mdActions.runs, wherever a message is drawn
import { sayToThread } from "./send.ts";
import { SideMark } from "./Subs.tsx";
import { TurnRetryBox } from "./TurnRetryBox.tsx";
import { DismissAsk } from "./DismissAsk.tsx";
import { PingFace, PingName, usePinger, WakeCard } from "./WakeCard.tsx";
import { WordsRoot } from "./WordComments.tsx";
import { ContinueWith, noneLeft } from "../post/Fallback.tsx";
import { held } from "../../../plugin/shared/fallbacks.ts";
import { runSaid } from "../pipelines/said.tsx";
import type { SaidMsg, ThreadX } from "./types.ts";
import { TalkSentTo } from "../../views/thread/TalkPage.tsx";

const VIA: Record<string, string> = { slack: "Slack", telegram: "Telegram", whatsapp: "WhatsApp", discord: "Discord", signal: "Signal", imessage: "iMessage", webchat: "the web chat", tui: "its terminal app", cli: "the terminal", desktop: "its desktop app" };
// The first prompt of a thread is its prompt (plus what agentbook adds for its agent).
export const isPrompt = (m: Message, s: Thread) => m.from === "human" && !!s.prompt && !!m.text?.startsWith(s.prompt);
// A routine's run, sent to its thread (or the prompt a routine started it with): from the routine, not from you,
// and without the header agentbook adds for its agent.
export const routineOfMsg = (m: Message, s: Thread) => (m.from !== "human" ? null : m.routine || ((s as ThreadX).routine && isPrompt(m, s) ? (s as ThreadX).routine : null));
export const ROUTINE_HEAD = /^This is a run of the routine "[^"]*" on agentbook[^\n]*\n\n/;
// What the person wrote, without what agentbook adds after it for the agent: the pages and widgets it names, and
// the files attached.
export const typedText = (text: string) => String(text || "").split(/\n\n(?:Named|Attached files):\n/)[0];
// The thread one was started from, as a row, when they see it: the sidebar's, or the one its own page came with.
export function startedFrom(s: Thread): Thread | null {
  if (!s?.started_from) return null;
  const d = getApp().open?.detail;
  return threadRow(s.started_from) || (d?.id === s.id ? d.from : null) || null;
}
// Its name, a link to it: agentbook's routine, or its agent's cron job (`why: "cron"`), which only its owner can open.
// A long API call that ended (`why: "api"`, ab_api's jobs) has no page: its API's name, as text.
const apiJob = (rt: NonNullable<Message["routine"]>) => rt.why === "api";
function RoutineName({ rt, s }: { rt: NonNullable<Message["routine"]>; s: Thread }) {
  if (apiJob(rt)) return <>{rt.name}</>;
  if (rt.why !== "cron") return <a href={routineHref(rt.id)}>{rt.name}</a>;
  return s.mine === false ? <>{rt.name}</> : <a href={`#/agents/${encodeURIComponent(s.agent)}/routines/${encodeURIComponent(rt.id)}`}>{rt.name}</a>;
}
// A long message folds, with "Show all": one from the terminal, or a reply of its agent's without a verdict (one with
// ab_verdict's folds under it, ShapedBody). Only when folding hides most of it: folded, it
// shows about 8 lines, so it folds past 16, and a thread's last, what you open it to read, past 32.
const folds = (m: Message, last: boolean) => (m.via === "terminal" || (m.from !== "human" && !m.command && !m.file_id)) && linesOf(m.text) > (last ? 32 : 16);
// On a card in a list (`card`) none folds on its own: the card's conversation folds as a whole, to its newest (Fold).

// A message of yours that couldn't be delivered: it says so, and why, and its owner can send it again or delete it.
// `boxed`: the box alone, which says so too (the chat's: views/feed/ChatConvo.tsx).
export function Undelivered({ m, s, boxed = false }: { m: Pick<Message, "id" | "failed">; s: Pick<Thread, "id" | "agent" | "mine">; boxed?: boolean }) {
  if (!m.failed) return null;
  const mark = boxed ? null : (
    <span className="cmt-failed">
      <Icon name="alert" />
      Not delivered
    </span>
  );
  const raw = String(m.failed.error || "").trim();
  const at = s.mine === false ? undefined : `/api/sessions/${encodeURIComponent(s.id)}/messages/${encodeURIComponent(m.id)}`;
  const del = async (e: React.MouseEvent<HTMLButtonElement>) => {
    const b = e.currentTarget;
    b.disabled = true;
    const r = await post(`${at}/delete`, {});
    if (!r.ok) b.disabled = false;
    else if (r.data.queued) toast(waits(r.data, "the message is deleted"));
  };
  return (
    <>
      {mark}
      <RefusedBox
        error={raw && raw[0].toUpperCase() + raw.slice(1)}
        agent={s.agent}
        title="Message wasn't delivered"
        at={at}
        retry
        again="the message is sent again"
        more={
          at && (
            <button className="btn btn--sm btn--line" type="button" data-msg-delete={m.id} onClick={del}>
              Delete
            </button>
          )
        }
      />
    </>
  );
}

// Where a message's code blocks can be run, and their runs shown: on its thread's own record (its page, or a page's
// threads bar), and on its card in a list (the feed's, which has the runs of the messages it shows). Its owner runs
// them, in a thread with a folder on its machine.
export const runsOf = (s: Thread, m: Message): MdRun | null => (Array.isArray(s.runs) ? { post: s.id, mid: m.id, play: s.mine !== false && !s.cloud && s.rt?.kind !== "cloud" && !s.rt?.remote } : null);

// It asked you something you haven't answered (not a permission, a hook's, or a routine's).
// What a thread was told of a poll, as its conversation says it; and whether that's left out, as the poll itself is in
// the same conversation.
export const pollTold = (m: Pick<Message, "poll">) => (m.poll.what === "result" ? "Poll closed" : `${m.poll.what === "remind" ? "Reminded" : "Asked"} to vote${m.poll.from ? ` by ${m.poll.from}` : ""}`);
export const pollShown = (m: Message, s: Pick<ThreadDetail, "polls">) => !!m.poll && !m.failed && !!s.polls?.some((p) => p.id === m.poll.id);
// How a thread's own wait ended (ab_when): with what it waited for, without (a pull request closed, not merged), or too late.
export const waitTold = (m: Pick<Message, "hook" | "text">) => (m.hook.expired ? "Timed out waiting" : HOOK_MISSED.test(m.text) ? "Stopped waiting" : "Done waiting");
export const asksYou = (s: Thread) => (getApp().data?.questions || []).some((q) => q.post === s.id && !q.answered && q.kind !== "permission" && !q.hook && !q.routine);
// Whether a reply takes an answer (its buttons, what's next to tick): its thread's latest message, from its own agent
// (not a guest's or a routine's), on a thread of yours that takes one now, with nothing asked of you that they'd talk
// past.
export function quickOk(m: SaidMsg, s: Thread) {
  if (m.from === "human" || m.guest || m.command || m.file_id || routineOfMsg(m, s)) return false;
  if (s.mine === false || s.talk || s.rt?.blocked || (s.rt?.kind === "cloud" && !runtimeOfRow(s).caps.replies)) return false;
  if (s.state === "done" && !resumable(s)) return false;
  return !asksYou(s) && !(s.queue || []).length;
}

// agy sends quota and HTTP errors as reply text even when the prompt ends normally. A rejected
// prompt is also kept as a reply, with the runtime's "Antigravity stopped:" prefix.
function antigravityError(m: SaidMsg, s: Thread) {
  if (m.from !== "agent" || m.guest || m.command || m.file_id || runtimeOfRow(s).id !== "antigravity") return null;
  const text = m.text.trim();
  const stopped = "Antigravity stopped: ";
  if (text.startsWith(stopped)) return { title: "Antigravity stopped this turn", text: text.slice(stopped.length) };
  const warning = text.replace(/^⚠\uFE0F?\s*/, "");
  if (text === warning) return null;
  if (/^Individual quota reached\b/.test(warning)) return { title: "Usage limit", text: warning };
  return /^[A-Z_]+ \(code [45]\d\d\):/.test(warning) ? { title: "Antigravity stopped this turn", text: warning } : null;
}
// Codex's usage limit, or its expired sign-in, ends its turn with a reply that says so, a guest's too.
function codexError(m: SaidMsg, s: Thread) {
  if (m.from !== "agent" || m.command || m.file_id || agentOf(m.guest ? m.agent : s.agent).kind !== "codex") return null;
  const text = codexLimit(m.text);
  const out = codexSignedOut(m.text);
  return text ? { title: "Usage limit", text } : out ? { title: "Codex is signed out", text: `Run codex login on ${out}, then press Retry.` } : null;
}
// Whether Retry has a turn to pick up: that error is the last thing said in its thread, which isn't at work. A Codex
// thread its limit stopped has ended, and goes on with what you send.
const ownRetry = (m: SaidMsg, s: Thread) => !held(s.fallback) && !startedFrom(s)?.pipeline && (s.state === "idle" || s.state === "done") && !s.busy && !s.offline && !s.archived && s.effective !== "working" && (!s.turn_started || m.at >= s.turn_started);
// (A guest's that error stopped needs you.)
function guestRetry(m: SaidMsg, s: Thread, g: Guest) {
  const row = threadRow(g.id);
  if (s.mine === false || g.removed || row?.offline || row?.archived || row?.off || !["idle", "done", "needs"].includes(g.effective)) return false;
  return (msgsOf(s) as SaidMsg[]).findLast((x) => x.guest === g.id)?.id === m.id;
}
// Sending on the side: what you write goes to a side thread, a fork of this thread that goes on
// from its conversation so far, in the background and in its folder, while this one carries on and never hears of it.
// Matches the thread's runtime from proc/cloud rather than requiring a live `rt` payload so offline or guest threads
// keep side-thread support whenever their runtime supports it.
export const sideOk = (s: Thread) => {
  if (s.mine === false || s.talk || !s.session_id || s.cloud || s.rt?.remote || s.rt?.kind === "cloud") return false;
  if (inactiveAgent(agentOf(s.agent))) return false;
  const kind = agentOf(s.agent).kind;
  if (!kindCaps(kind)?.side) return false;
  return runtimeOfRow(s).id === runtimeInfo(kind).id;
};

/* ---------- links as cards ---------- */
// A web address an agent wrote: its page's title, what it's about, its site and its picture, read by the server
// (unfurl.ts) the first time it's shown. Not a pull request (it has its own card), a picture, or agentbook itself.
// Three a message at most; one whose page can't be read stays a link in the text.
const LINK_RE = /\bhttps?:\/\/[^\s<>()"'`\]]+[^\s<>()"'`\].,;:!?*_]/g;
function linksIn(text: string): string[] {
  const t = String(text || "").replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "").replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  const out = [];
  for (const [u] of t.matchAll(LINK_RE)) {
    let host: string;
    try {
      host = new URL(u).host;
    } catch {
      continue;
    }
    if (host === location.host || /^(localhost|127\.|\[::1\])/.test(host)) continue;
    if (/github\.com$/.test(host) && /\/pull\/\d+/.test(u)) continue;
    if (/\.(png|jpe?g|gif|webp|svg|mp4|mov|pdf|zip)([?#]|$)/i.test(u)) continue;
    if (!out.includes(u)) out.push(u);
    if (out.length === 3) break;
  }
  return out;
}
function LinkCard({ s, url }: { s: Thread; url: string }) {
  const c = useLinkSeen(s.id, url);
  if (c?.error || (c && !c.title && !c.text)) return null;
  const host = url.replace(/^https?:\/\//, "").split(/[/?#]/)[0].replace(/^www\./, "");
  return (
    <a className={`lk${c ? "" : " is-loading"}`} href={url} target="_blank" rel="noopener">
      {c?.image ? (
        <span className="lk-img">
          <img src={`/api/sessions/${encodeURIComponent(s.id)}/link/picture?url=${encodeURIComponent(url)}`} alt="" loading="lazy" referrerPolicy="no-referrer" />
        </span>
      ) : (
        <span className="lk-img lk-img--none" aria-hidden="true">
          {(c?.site || host)[0]?.toUpperCase() || ""}
        </span>
      )}
      <span className="lk-b">
        <small>{c?.site || host}</small>
        <b>{c?.title || url.replace(/^https?:\/\//, "")}</b>
        {c?.text && <p>{c.text}</p>}
      </span>
    </a>
  );
}
export function LinkCards({ s, text }: { s: Thread; text: string }) {
  const list = linksIn(text);
  if (!list.length) return null;
  return (
    <div className="lks">
      {list.map((u) => (
        <LinkCard key={u} s={s} url={u} />
      ))}
    </div>
  );
}

// The agents a message of yours names in a thread's conversation, as chips: who's in it, by the names @ gives them.
// The rest of what you wrote, as Plain draws it. Comments on words you selected come first, as their quotes.
export function SaidText({ text, s }: { text: string; s: Thread }) {
  if (!text) return null;
  const q = wordsQuote(text);
  if (q)
    return (
      <>
        <WordsQuoteView q={q} s={s} />
        <SaidText text={q.rest} s={s} />
      </>
    );
  const names = agentNamesOf(s);
  if (!names) return <p className="plain">{plainParts(text, { from: s.id })}</p>;
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(names.re)) {
    const at = m.index + m[1].length;
    const who = names.by.get(m[2]);
    if (at > last) out.push(...plainParts(text.slice(last, at), { from: s.id }));
    out.push(
      <span className="mchip" style={hueVars(who.agent)} key={`a${at}`}>
        @{who.name}
      </span>,
    );
    last = at + m[2].length + 1;
  }
  if (last < text.length) out.push(...plainParts(text.slice(last), { from: s.id }));
  return <p className="plain">{out}</p>;
}

// Where in the thread a peeked file opens from: its own thread, while you may see its files.
export const peekOf = (s: Thread) => (s.mine !== false && s.rt?.kind !== "cloud" ? s.id : null);

// Where a message was written, when that isn't agentbook.
export const sentVia = (m: Message, s: Pick<Thread, "agent">) => (m.via === "terminal" ? `in ${typedIn(s)}` : m.via && m.via !== "dash" && m.via !== "side" ? `on ${VIA[m.via] || m.via}` : "");
// Who wrote one: the thread that started this one (`by`: its first prompt), else you or its agent, or a guest (`g`: its,
// or yours to it). `sender`: someone else of yours' (`m.user`, from when an agent's owner could let others operate it),
// or its owner on a thread that isn't yours.
export function writerOf(m: SaidMsg, s: Thread | ThreadDetail, me: string | null | undefined) {
  const t = s as Thread;
  const by = m.from === "human" && !m.guest && !s.side_at && isPrompt(m, t) ? startedFrom(t) : null;
  const you = m.from === "human" && !by;
  const g = m.guest ? (s.guests || []).find((x) => x.id === m.guest) || { id: m.guest, agent: m.agent, label: null } : null;
  const aid = g ? m.agent || g.agent : by ? by.agent : s.agent;
  const sender = you ? (m.user ? (m.user === me ? null : m.user) : s.mine === false ? postOwner(s) : null) : null;
  return { by, you, g, aid, sender };
}

// `quick`: it's the latest message of its thread as shown, so a reply of its agent's can be answered (quickOk).
// `raw`: a reply of its agent's as it wrote it, without what agentbook draws for it (its turn's shape, link
// cards): Raw output, over a thread's conversation. `frames`: a claude.ai artifact's copy shows as its
// page (a thread's own page), not a chip. `chat`: what it says alone, raw and never folded, with the line of its verdict
// over it as words: the chat's open thread (views/feed/ChatConvo.tsx) draws who said it, and when. `tab`: in a
// subthread's tab (SubPane.tsx), which says whose it is and has its box and a way to its page. `under`: a reply to what
// was said under a feed post (its id), which `s` or another thread wrote: its name opens that thread.
export function Bubble({ m: msg, s, last = false, quick = false, raw: asWritten = false, frames = false, card = false, chat = false, tab = false, under }: { m: Message; s: Thread | ThreadDetail; last?: boolean; quick?: boolean; raw?: boolean; frames?: boolean; card?: boolean; chat?: boolean; tab?: boolean; under?: string }) {
  const raw = asWritten || chat;
  const m = msg as SaidMsg;
  const t = s as Thread;
  const me = useApp((st) => st.me);
  const detailFiles = useApp((st) => (st.open?.detail?.id === s.id ? st.open.detail.files : null));
  const onPage = useApp((st) => st.route.name === "session" && st.route.id === s.id);
  const themed = useContext(ThemedThread);
  const open = useMsgOpen(m.id);
  const pinger = usePinger(m.ping);
  const rt = routineOfMsg(m, t);
  if (rt) {
    // Its prompt, the same every run: a long one folds, last or not.
    const text = m.text.replace(ROUTINE_HEAD, "");
    const long = !card && linesOf(text) > 16;
    const isOpen = long && open;
    return (
      <div className={`cmt cmt-rt ${long ? "cmt-long" : ""} ${isOpen ? "is-open" : ""} ${m.failed ? "is-failed" : ""}`}>
        <span className="av av--sm av--rt">
          <Icon name="repeat" />
        </span>
        <div className="cmt-wide">
          <div className="cmt-bub">
            <b>
              <RoutineName rt={rt} s={t} /> <span className="via">{apiJob(rt) ? "a job that ended" : "a routine"}</span>
            </b>
            <p className="plain">{plainParts(text)}</p>
          </div>
          <div className="cmt-meta">
            <span>{clock(m.at)}</span>
            {long && (
              <button type="button" data-more={m.id} aria-expanded={isOpen} onClick={() => toggleMsgOpen(m.id)}>
                {isOpen ? "Show less" : "Show all"}
              </button>
            )}
            <Undelivered m={m} s={t} />
          </div>
        </div>
      </div>
    );
  }
  // A hook of its own that woke it (ab_when): what happened, as agentbook saw it, not anyone's words to it.
  if (m.hook) {
    const w = wakeOf(m);
    if (w)
      return (
        <div className={`wake-msg ${m.failed ? "is-failed" : ""}`} data-msg={m.id}>
          <WakeCard m={m} w={w} s={s} />
          {m.failed && (
            <div className="cmt-meta">
              <Undelivered m={m} s={t} />
            </div>
          )}
        </div>
      );
    // One whose words don't read: as they are.
    const text = String(m.text || "").replace(HOOK_HEADER, "").trim();
    return (
      <div className={`cmt cmt-rt cmt-ping ${m.failed ? "is-failed" : ""}`} data-hook={m.hook.id}>
        <span className="av av--sm av--rt">
          <Icon name={m.hook.expired ? "clock" : "bell"} />
        </span>
        <div className="cmt-wide">
          <div className="cmt-bub">
            <b>
              {waitTold(m)} <span className="via">ab_when</span>
            </b>
            <p className="plain">{plainParts(text, { from: s.id })}</p>
          </div>
          <div className="cmt-meta">
            <span>{clock(m.at)}</span>
            <Undelivered m={m} s={t} />
          </div>
        </div>
      </div>
    );
  }
  // News for its goal (plugin/shared/goals.ts), as agentbook saw it: not anyone's words to it either.
  if (m.goal) {
    const text = newsLines(m.text).join("\n");
    const long = !card && linesOf(text) > 16;
    const isOpen = long && open;
    return (
      <div className={`cmt cmt-rt cmt-ping ${long ? "cmt-long" : ""} ${isOpen ? "is-open" : ""} ${m.failed ? "is-failed" : ""}`} data-goal-news={m.id}>
        <span className="av av--sm av--rt">
          <Icon name="target" />
        </span>
        <div className="cmt-wide">
          <div className="cmt-bub">
            <b>News for the goal</b>
            <p className="plain">{plainParts(text, { from: s.id })}</p>
          </div>
          <div className="cmt-meta">
            <span>{clock(m.at)}</span>
            {long && (
              <button type="button" data-more={m.id} aria-expanded={isOpen} onClick={() => toggleMsgOpen(m.id)}>
                {isOpen ? "Show less" : "Show all"}
              </button>
            )}
            <Undelivered m={m} s={t} />
          </div>
        </div>
      </div>
    );
  }
  // Told of a poll: to vote in one, or how one its agent asked closed. The poll has the rest.
  if (m.poll)
    return (
      <div className={`cmt cmt-rt cmt-ping ${m.failed ? "is-failed" : ""}`} data-poll-told={m.poll.id}>
        <span className="av av--sm av--rt">
          <Icon name="bars" />
        </span>
        <div className="cmt-wide">
          <div className="cmt-bub">
            <b>{pollTold(m)}</b>
            <p>
              <a href={postHref(m.poll.id)}>{m.poll.title || "The poll"}</a>
            </p>
          </div>
          <div className="cmt-meta">
            <span>{clock(m.at)}</span>
            <Undelivered m={m} s={t} />
          </div>
        </div>
      </div>
    );
  if (m.ping) {
    const text = pingWords(m.text);
    if (chat)
      return (
        <div data-msg={m.id} className="cm-words">
          <Markdown text={text} from={s.id} />
        </div>
      );
    // To one in this thread's tabs, it says which.
    const to = m.guest ? (s.guests || []).find((x) => x.id === m.guest) : null;
    const long = !card && linesOf(text) > (last ? 32 : 16);
    const isOpen = long && open;
    // Another thread's words, so its bubble: its face, its name and its colour.
    return (
      <div className={`cmt cmt-agent cmt-ping ${long ? "cmt-long" : ""} ${isOpen ? "is-open" : ""} ${m.failed ? "is-failed" : ""}`} data-msg={m.id} data-ping={m.ping.from_post} style={hueVars(pinger)}>
        <PingFace ping={m.ping} />
        <div className="cmt-wide">
          <div className="cmt-bub">
            <b>
              <PingName ping={m.ping} />
              {to && <span className="via">to {to.label ? threadName(to) : agentName(to.agent)}</span>}
            </b>
            <Markdown text={text} from={s.id} />
          </div>
          <div className="cmt-meta">
            <time>{clock(m.at)}</time>
            {long && (
              <button type="button" data-more={m.id} aria-expanded={isOpen} onClick={() => toggleMsgOpen(m.id)}>
                {isOpen ? "Show less" : "Show all"}
              </button>
            )}
            <Undelivered m={m} s={t} />
          </div>
        </div>
      </div>
    );
  }
  // The first prompt of a thread another one started (a Claude Desktop task): that thread wrote it, not you. A guest's,
  // or yours to it: as its agent's, saying so, its thread a click away.
  const { by, you, g, aid, sender } = writerOf(m, s, me?.username);
  const run = runSaid(s, m); // whose step, or which approval, of a pipeline's run
  const toG = g ? (
    <a href={`#/threads/${encodeURIComponent(g.id)}`} title="Open its thread">
      its thread ↗
    </a>
  ) : null;
  // On the agent's own page the header already names the machine. Keep guests and gateways distinct.
  const who = you ? (
    sender ? (
      `@${sender}`
    ) : (
      "You"
    )
  ) : by ? (
    <a href={`#/threads/${encodeURIComponent(by.id)}`} title={by.title || ""}>
      {threadName(by)}
    </a>
  ) : run?.who ? (
    run.who
  ) : under ? (
    <a href={threadHref(g ? g.id : s.id)}>{agentName(aid, g ? g.label : s.label)}</a>
  ) : themed && onPage && !g && !agentOf(aid).host ? (
    threadName(s)
  ) : (
    agentName(aid, g ? g.label : s.label)
  );
  // In a thread of yours every agent is one: its thread is enough.
  const via = run ? (
    run.via && <span className="via">{run.via}</span>
  ) : by ? (
    <span className="via">started this thread</span>
  ) : m.via === "side" ? (
    <span className="via">new subthread</span>
  ) : g && !you && !tab && !under ? (
    <span className="via">
      {s.talk ? "" : "guest · "}
      {toG}
    </span>
  ) : m.command && !you ? (
    <span className="via">
      <code>/{m.command}</code> printed
    </span>
  ) : sentVia(m, t) ? (
    <span className="via">{sentVia(m, t)}</span>
  ) : null;
  const failure = codexError(m, t) || antigravityError(m, t);
  const canAct = quick && quickOk(m, t);
  let body: ReactNode;
  let shaped = false;
  let framed = false;
  const known = knownFiles(s, detailFiles);
  // What it came with: the thread's first message names its files in its text instead (namedFiles).
  const sent = namedFiles(m, known);
  // Your marks on a picture: the copy with them on it, as a picture, over what you said about each.
  const marked = you && !!sent.length && MARKS_HEAD.test(m.text || "") && marksQuote(typedText(m.text));
  const fileOf = (f: Message["files"][number]) => ({ ...f, title: known.get(f.id)?.title || f.name, from: m.from, post: s.id }) as unknown as Parameters<typeof FileChip>[0]["f"];
  // Its pictures as themselves, its other files as chips (in a reply, those its agent sent on their own in its turn
  // too: msg-pics.ts).
  const pics = marked ? [] : sent.filter(isPicFile);
  const chips = marked ? [] : sent.filter((f) => !isPicFile(f));
  const picsNode = pics.length > 0 ? <Cover pics={pics.map(fileOf)} count={pics.length} msg /> : null;
  const chipsNode = chips.length > 0 && (
    <div className="msg-files">
      {chips.map((f) => (
        <FileChip key={f.id} f={fileOf(f)} />
      ))}
    </div>
  );
  const sentNode =
    picsNode || chipsNode ? (
      <>
        {picsNode}
        {chipsNode}
      </>
    ) : null;
  let pictured = pics.length > 0;
  if (m.file_id) {
    const f = known.get(m.file_id);
    // A claude.ai artifact's copy shows as its page on the thread's own page (`frames`), a chip anywhere else. A
    // picture shows as itself, but for a draft, whose chip says it is one.
    framed = frames && !!f && !!artifactOf(f);
    pictured = !framed && !!f && isPicFile(f) && !f.draft;
    body = framed ? <ArtifactFrame f={f} /> : pictured ? <Cover pics={[{ ...f, from: m.from, post: s.id }]} msg /> : f ? <FileChip f={f} /> : <p className="muted">Sent a file</p>;
  } else if (m.command && you && m.text.startsWith(`/${m.command}`)) {
    // A slash command you ran: its name as typed, then what it took.
    body = (
      <p className="plain">
        <code className="cmd">/{m.command}</code>
        {m.text.slice(m.command.length + 1)}
      </p>
    );
  } else if (m.command && !you) {
    // What a slash command printed: as it printed it, or its Markdown copy (/context's table).
    body = <Markdown text={m.text} peek={peekOf(t)} pics={postPics(s)} from={s.id} />;
  } else {
    // A post's first prompt names its attached files and their paths for Claude, and the pages and widgets it
    // names; show just the text.
    const text = failure ? "" : you ? typedText(m.text) : m.text;
    shaped = !you && !raw && hasShape(m);
    const q = you ? dvQuote(text) : null;
    const mq = you && !q ? marksQuote(text) : null;
    const runs = g || chat ? null : runsOf(t, m);
    body = you ? (
      q ? (
        <>
          <DvQuoteView q={q} />
          <SaidText text={q.rest.trim()} s={t} />
        </>
      ) : mq ? (
        <MarksQuoteView q={mq} s={t} />
      ) : (
        <SaidText text={text} s={t} />
      )
    ) : shaped ? (
      <ShapedBody m={m} s={t} text={text} runs={runs} act={canAct} card={card} files={sentNode} />
    ) : text ? (
      <Markdown text={text} peek={peekOf(t)} pics={postPics(s)} from={s.id} run={runs} />
    ) : raw && !chat && !failure && hasShape(m) ? (
      <p className="muted">It wrote nothing, only what agentbook draws.</p>
    ) : null;
  }
  // A reply with its turn's shape has its files under its words, with what else its turn made (ShapedBody).
  const files = marked ? (
    <div className="msg-files marks-sent">{sent.map((f) => (isImage(f.name) ? <MarkedPic key={f.id} f={fileOf(f)} /> : <FileChip key={f.id} f={fileOf(f)} />))}</div>
  ) : shaped ? null : (
    sentNode
  );
  const retry = failure && (g ? guestRetry(m, t, g as Guest) : canAct && ownRetry(m, t));
  const failed = failure ? <TurnRetryBox title={failure.title} text={<>{plainParts(failure.text)}{retry && !g ? noneLeft(t) : null}</>} first={retry && !g ? <ContinueWith s={t} /> : null} more={retry && !g && t.failed ? <DismissAsk s={t} className="btn btn--line btn--sm" /> : null} onRetry={retry ? () => sayToThread(g?.id || s.id, "Retry", { toastIt: false }) : undefined} /> : null;
  // Its words can be commented on, wherever the conversation has a box those go with.
  const words = !you && !failure && !m.command && !!m.text && !s.talk && s.mine !== false && !s.off;
  const on = words ? { key: `reply:${m.id}`, reply: { at: m.at, id: run ? "" : g?.id || s.id, name: run?.who || agentName(aid, g ? g.label : s.label) } } : null;
  if (chat)
    return (
      <WordsRoot of={s.id} on={on} msg={m.id} className="cm-words">
        {failed}
        {!you && !failure && m.shape?.verdict?.line ? <p className="cm-line">{plainMentions(m.shape.verdict.line)}</p> : null}
        {marked && files}
        {body}
        {!marked && files}
      </WordsRoot>
    );
  // One with its turn's shape folds in it (ShapedBody), so what it made stays in view; a long one without, as before,
  // unless it has files, which its fold would hide.
  const long = !card && !failure && !shaped && !sentNode && folds(m, last);
  const isOpen = long && open;
  return (
    <div data-msg={m.id} className={`cmt ${you ? "" : "cmt-agent"} ${m.command && !you ? "cmt-cmd" : ""} ${shaped ? "cmt-shaped" : ""} ${framed ? "cmt-framed" : ""} ${pictured ? "cmt-pics" : ""} ${long ? "cmt-long" : ""} ${isOpen ? "is-open" : ""} ${m.failed ? "is-failed" : ""}`} style={g ? hueVars(aid) : undefined}>
      {you ? sender ? <PersonAvatar who={sender} /> : <YouAvatar /> : run?.face || <Avatar agent={aid} size="av--sm" />}
      <div className="cmt-wide">
        <WordsRoot of={s.id} on={on} className={failure && !g ? undefined : "cmt-bub"}>
          {(!failed || g) && <b data-no-words="">{who} {via}</b>}
          {failed}
          {marked && files}
          {body}
          {!marked && files}
          {/* The web addresses its agent wrote, as cards, on its thread's page. */}
          {!you && !m.command && !raw && !failure && onPage && <LinkCards s={t} text={m.text} />}
        </WordsRoot>
        {m.via === "side" && <SideMark m={m} s={t} />}
        <div className="cmt-meta">
          <time>{clock(m.at)}</time>
          {run?.more}
          {g && you && !tab && <span className="cmt-to">to {toG} only</span>}
          {!g && you && s.talk && Array.isArray(m.to) && <TalkSentTo m={m} s={t} />}
          {m.waited && <span>was queued</span>}
          {!you && !tab && !s.talk && !m.command && s.mine !== false && hasReplyPicker(t) && replyPeople(t).some((p) => p.id === (g?.id || s.id)) && (
            <button type="button" data-reply-to={g?.id || s.id} onClick={(e) => {
              const named = replyMentions(s.id, getDraft(under ? `fp:${under}` : `c:${s.id}`));
              if (named.to.length || named.host) toast("This draft chooses its recipients with @mentions. Change those to address someone else.");
              else setReplyTo(s.id, g?.id || s.id);
              const post = e.currentTarget.closest(".post");
              // The thread's own box, or the post's.
              const own = `form[${under ? `data-fpost="${CSS.escape(under)}"` : `data-comment="${CSS.escape(s.id)}"`}] .text-box`;
              requestAnimationFrame(() => post?.querySelector<HTMLElement>(`${own} [contenteditable], ${own} textarea`)?.focus());
            }}>Reply to {threadName(g || s)}</button>
          )}
          {long && (
            <button type="button" data-more={m.id} aria-expanded={isOpen} onClick={() => toggleMsgOpen(m.id)}>
              {isOpen ? "Show less" : "Show all"}
            </button>
          )}
          <Undelivered m={m} s={t} />
        </div>
      </div>
    </div>
  );
}
