// The box to write to a thread (the old page's replyBox), at the foot of its conversation and on its card: what you
// write goes to the selected agent (or the agents it names), held for after the turn while one runs (Enqueue), at once (Send
// now), or on the side (a side thread). Over it, what's waiting: what its machine hasn't taken yet (WaitTray) and
// what you queued (QueueTray), and the comments on words that go with it (CommentsTray); and for an ended or sleeping
// thread, how writing to it resumes or wakes it (ResumeNote), or that its folder is gone and what puts it back.
import { useContext, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { drivenBy, machineOf, resumable, runtimeOfRow, threadLabelled, threadName, tildeOn, waits } from "../../lib/agents.ts";
import { post, sendStaged } from "../../lib/api.ts";
import type { Reply } from "../../lib/api.ts";
import { sendingDone, sendingStarted, useMedia } from "../../lib/chrome.ts";
import { getDraft, putBack, setDraft, useDraft } from "../../lib/hooks.ts";
import { dvQuote, saidShort } from "../../lib/said.ts";
import { agentOf, getApp, useApp, useThreadRow } from "../../lib/store.ts";
import { reloadThread } from "../../lib/thread.ts";
import { webUrl } from "../../lib/format.ts";
import { refusedStart } from "../../lib/start-error.ts";
import { toast } from "../../lib/toast.ts";
import type { Held, Message, Thread } from "../../lib/types.ts";
import { commentsOf, commentsText, dropComment, putBackComments, takeComments, waitingOn, wordFlow } from "../../lib/word-comments.ts";
import type { WordComment } from "../../lib/word-comments.ts";
import { Avatar, YouAvatar } from "../Avatar.tsx";
import { ErrorBox } from "../ErrorBox.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import { SendBox, SendButton } from "../SendBox.tsx";
import { useFlowBox } from "../bar/flow-mention.tsx";
import { kindWords } from "../machines/words.ts";
import { NextBar } from "../post/Loops.tsx";
import { ShareAsk, askToShare } from "../people/ShareAsk.tsx";
import { pollTold, ROUTINE_HEAD, routineOfMsg, sideOk, typedText, waitTold } from "./Bubble.tsx";
import { StartError } from "../StartError.tsx";
import { CmdNote, CmdPop, cmdToSend } from "./Commands.tsx";
import { ThemedThread } from "./page-ui.ts";
import { Cover, FileChip, isPicFile } from "./FileChip.tsx";
import { ToHint, guestParent, sendToGuests } from "./Guests.tsx";
import { NewPoll, PollButton } from "../post/Poll.tsx";
import { asMentions, atRows, callPeople, freshOf, guestStarting, guestWords, guestsOn, hasReplyPicker, presetOf, replyMentions, replyPeople, replyPerson, replyReads, replyTargets, replyThreads, setFresh, setReplyTo, subName, targetName, threadForReply, threadToSend, useReplyTo } from "./guest-rows.ts";
import { asSent, setParallel, unpickBox, useParallel } from "./option-lines.ts";
import { plainParts } from "./Plain.tsx";
import { DvQuoteView } from "./Quotes.tsx";
import { sayToThread, sentToast } from "./send.ts";
import { StagedChips, putBackStaged, saidWith, stagedOf, takeStaged, useStaged } from "./staged.tsx";
import { useSideRead } from "./side-read.ts";
import { SwitchChips } from "./Switch.tsx";
import { CommentsTray } from "./WordComments.tsx";
import { PingFace, PingName, WakeCard } from "./WakeCard.tsx";
import type { NewSub } from "./guest-rows.ts";
import type { ThreadX, UnderPost } from "./types.ts";
import { pingWords } from "../../../plugin/shared/guests.ts";
import { HOOK_HEADER } from "../../../plugin/shared/hooks.ts";
import { uuidv7 } from "../../../plugin/shared/ids.ts";
import { wakeOf } from "../../../plugin/shared/wakes.ts";

// The boxes sending now, by their draft key: their buttons wait.
export const useSending = create<Record<string, boolean>>(() => ({}));
export function sending(key: string, on: boolean) {
  useSending.setState({ [key]: on });
  if (on) sendingStarted();
  else sendingDone();
}
// Words alone, from a box that writes to someone rather than to a thread of yours (WordsBox), or that answers a
// question (`onWords`, below). Sending empties the box for the next one, and what didn't go comes back.
export async function sendWords(key: string, send: (text: string) => Promise<{ ok: boolean }>, typed?: string) {
  const text = (typed ?? getDraft(key)).trim();
  if (!text || useSending.getState()[key]) return;
  sending(key, true);
  setDraft(key, "");
  const r = await send(text).catch((err) => (toast(err.message), { ok: false }));
  sending(key, false);
  if (!r.ok) putBack(key, text);
}

// Whether its agent runs slash commands from here: a Claude Code session in the
// background, or a thread driven by a runtime that takes them (shared/runtimes.ts, `commands`: OpenClaw's, Codex's).
// Its machine says which (Commands.tsx); this is only for the box's placeholder.
const runsCommands = (s: Thread) => s.rt?.kind === "background" || !!drivenBy(s)?.caps.commands;
// While its turn runs, what you write can wait for the turn to end: Enqueue (Enter)
// holds it for after this turn, Send now (⌘Enter, Ctrl+Enter off a Mac, or ⌥Enter) sends it at once, as Send does.
// So while it works on something between turns (`going`: a shell pushing or watching CI, a subagent), which the page
// shows as working too: then it goes in once that's done and the turn it hears back in ends.
// Not in the cloud, whose turns agentbook can't see.
export const queues = (s: Thread) => !!(s.busy || (s as ThreadX).going?.length) && s.state !== "done" && !s.asleep && s.rt?.kind !== "cloud" && !s.rt?.remote;
const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const NOW_KEY = MAC ? "⌘" : "Ctrl+"; // Send now's key, as the box and its menu spell it
const nowKey = (e: { metaKey: boolean; ctrlKey: boolean }) => (MAC ? e.metaKey : e.ctrlKey);

// Holding Send now's key (⌘, Ctrl off a Mac) a moment turns Enqueue into Send now, in the box you're in or over,
// and with Shift too, turns the button into New subthread where the thread takes that.
// Not when it comes with another key (⌘V, ⌘A), and not once the window loses it (⌘Tab).
let nowHeld: ReturnType<typeof setTimeout> | null = null;
const nowLetGo = () => {
  clearTimeout(nowHeld);
  nowHeld = null;
  document.body.classList.remove("now-held", "side-held");
};
document.addEventListener("keydown", (e) => {
  if (e.key === (MAC ? "Meta" : "Control")) {
    if (!e.repeat && !nowHeld && document.querySelector(".is-queueing, .has-side")) nowHeld = setTimeout(() => document.body.classList.add("now-held"), 150);
    document.body.classList.toggle("side-held", e.shiftKey);
  } else if (e.key === "Shift") document.body.classList.toggle("side-held", nowKey(e));
  else if (e.key !== "Enter" && nowHeld) nowLetGo();
});
document.addEventListener("keyup", (e) => {
  if (e.key === (MAC ? "Meta" : "Control")) nowLetGo();
  else if (e.key === "Shift") document.body.classList.remove("side-held");
});
window.addEventListener("blur", nowLetGo);

interface SendRecipient {
  id: string;
  agent: string | null;
  name: string;
  sub: string;
  active: boolean;
  working: boolean;
}

// Dark split send button used whenever there is more than one way to send or more than one agent in the thread:
// switching recipients ("Send to <agent>"), working (Enqueue / Send now), or starting a subthread. Holding ⌘ previews
// Send now while working, and ⌘⇧ previews New subthread wherever `side` is enabled.
// It says what it does in words; on a phone, only where they tell one agent or way from another (.q-lbl hides there).
// `fresh`: an agent or a model nobody here has is picked, so the button starts a subthread, and the menu goes back to
// sending to who's here.
// Each menu row calls `onPick` or `onRecipient` directly instead of submitting the form, because closing the menu
// removes the clicked button before the browser dispatches a submit event.
export function SendSplit({
  off,
  caretOff,
  queueing,
  when,
  side,
  fresh = false,
  recipient,
  showRecipient,
  selectedId,
  recipients,
  mentioned,
  onHow,
  onPick,
  onRecipient,
}: {
  off: boolean;
  caretOff: boolean;
  queueing: boolean;
  when: string;
  side: boolean;
  fresh?: boolean;
  recipient?: string;
  showRecipient?: boolean;
  selectedId?: string | null;
  recipients?: SendRecipient[];
  mentioned?: boolean;
  onHow: (how: "queue" | "now" | "side") => void;
  onPick: (how: "queue" | "now" | "side") => void;
  onRecipient?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("click", down);
    return () => document.removeEventListener("click", down);
  }, [open]);
  const row = (how: "queue" | "now" | "side", ic: "clock" | "arrowUp" | "side", name: string, note: string, keys: string) => (
    <button
      className="fb-row q-row"
      type="button"
      role="menuitem"
      data-how={how}
      onClick={() => {
        setOpen(false);
        onPick(how);
      }}
    >
      <Icon name={ic} />
      <span className="q-row-t">
        <b>{name}</b>
        <small>{note}</small>
      </span>
      <kbd>{keys}</kbd>
    </button>
  );
  const hasPick = !!recipients?.length;
  const mainClass = `btn btn--dark q-main${showRecipient || fresh ? " send-to-agent" : ""}`;
  const says = (words: string) => <span className={showRecipient ? undefined : "q-lbl"}>{words}</span>;
  const label = fresh ? "New subthread" : queueing ? (recipient ? `Enqueue for ${recipient}` : "Enqueue") : showRecipient ? (recipient ? `Send to ${recipient}` : "Choose who receives this draft") : "Send";
  const title = fresh
    ? `${label} (Enter)`
    : queueing
    ? `${label}: goes in ${when} (Enter). Hold ${NOW_KEY.replace("+", "")} to send now${side ? `, ${NOW_KEY}Shift for a new subthread` : ""}`
    : showRecipient && !recipient
      ? "That agent left. Choose who receives this draft."
      : side
        ? `${label} (Enter). Hold ${NOW_KEY}Shift for a new subthread`
        : `${label} (Enter)`;
  const menuLabel = hasPick ? "Send to or ways to send" : "Ways to send";
  const sideNote = recipient ? `Goes on from ${recipient}, beside it` : "Goes on from here, beside this thread";
  return (
    <span
      className="q-split"
      data-recipient={showRecipient ? selectedId || "" : undefined}
      ref={ref}
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === "Escape") {
          e.preventDefault();
          setOpen(false);
          return ref.current?.querySelector<HTMLElement>("[data-send-menu]")?.focus();
        }
        const rows = [...ref.current.querySelectorAll<HTMLElement>('.q-menu [role^="menuitem"]')];
        if (!["ArrowDown", "ArrowUp"].includes(e.key) || !rows.length) return;
        e.preventDefault();
        const i = rows.indexOf(document.activeElement as HTMLElement);
        rows[i < 0 ? 0 : (i + rows.length + (e.key === "ArrowDown" ? 1 : -1)) % rows.length].focus();
      }}
    >
      <button
        className={mainClass}
        type="submit"
        data-how={fresh ? "new" : queueing ? "queue" : "now"}
        title={title}
        aria-label={label}
        disabled={off}
        onClick={(e) => {
          if (!nowKey(e)) return;
          if (e.shiftKey && side) onHow("side");
          else if (queueing) onHow("now");
        }}
      >
        {fresh ? (
          <span className="q-face">
            <Icon name="side" />
            <span>{label}</span>
          </span>
        ) : (
          <>
            <span className="q-face">
              <Icon name={queueing ? "clock" : "arrowUp"} />
              {says(queueing ? label : showRecipient && !recipient ? "Choose agent" : label)}
            </span>
            {queueing && (
              <span className="q-face q-face--now" aria-hidden="true">
                <Icon name="arrowUp" />
                {says(recipient ? `Send to ${recipient}` : "Send now")}
              </span>
            )}
            {side && (
              <span className="q-face q-face--side" aria-hidden="true">
                <Icon name="side" />
                {says("New subthread")}
              </span>
            )}
          </>
        )}
      </button>
      {(hasPick || !fresh) && (
        <button
          className="btn btn--dark q-caret"
          type="button"
          data-send-menu
          data-side={side ? "" : undefined}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={menuLabel}
          title={menuLabel}
          disabled={caretOff}
          onMouseDown={(e) => {
            if (hasPick) e.preventDefault();
          }}
          onClick={(e) => {
            setOpen(!open);
            // From the keyboard: its first row has the focus.
            if (!open && !e.detail) requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('.q-menu [role^="menuitem"]')?.focus());
          }}
        >
          <Icon name="down" />
        </button>
      )}
      {open && (
        <div className="fb-menu q-menu" role="menu" aria-label={menuLabel}>
          {hasPick ? (
            <>
              {recipients.map((r) => (
                <button
                  key={r.id}
                  className={`fb-row q-row q-row--to${r.active ? " is-on" : ""}`}
                  type="button"
                  role="menuitemradio"
                  aria-checked={r.active}
                  data-recipient={r.id}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setOpen(false);
                    onRecipient?.(r.id);
                  }}
                >
                  <Avatar agent={r.agent} on={r.working ? "active" : false} />
                  <span className="q-row-t">
                    <b>Send to {r.name}</b>
                    <small>{r.sub}</small>
                  </span>
                  {r.active && (
                    <span className="fb-on" aria-hidden="true">
                      <Icon name="check" />
                    </span>
                  )}
                </button>
              ))}
              {!off && (queueing || side) && (
                <>
                  <div className="q-div" role="separator" />
                  {queueing && (
                    <>
                      {row("queue", "clock", "Enqueue", `It goes in ${when}`, "↵")}
                      {row("now", "arrowUp", "Send now", "It reads this at its next step", `${NOW_KEY}↵`)}
                    </>
                  )}
                  {side && row("side", "side", "New subthread", sideNote, `${NOW_KEY}⇧↵`)}
                </>
              )}
            </>
          ) : (
            <>
              {showRecipient && mentioned && <div className="q-note">Chosen by @mention</div>}
              {queueing ? (
                <>
                  {row("queue", "clock", "Enqueue", `It goes in ${when}`, "↵")}
                  {row("now", "arrowUp", "Send now", "It reads this at its next step", `${NOW_KEY}↵`)}
                </>
              ) : (
                row("now", "arrowUp", recipient ? `Send to ${recipient}` : "Send", recipient ? "Only this agent receives it" : "Send in this thread", "↵")
              )}
              {side && row("side", "side", "New subthread", sideNote, `${NOW_KEY}⇧↵`)}
            </>
          )}
        </div>
      )}
    </span>
  );
}

/* ---------- its folder gone ---------- */
// A thread whose folder is gone (another tool cleaned up its worktree) can't be resumed until it's back: Claude Code
// finds a conversation by the folder it started in. Its machine says what can put it back (read.folder), asked as
// its own page shows it, ended, and again after a resume of it fails. A button does it, and the box waits for that
// (option B of the design).
interface GoneFolder {
  path: string;
  root?: string | null;
  repo?: boolean;
  branch?: string;
  base?: string;
  remote?: boolean;
  ways: string[];
  taken?: string;
  taken_by?: string;
  taken_label?: string;
}
interface FolderKept {
  data?: { gone?: GoneFolder | null } | null;
  err: string | null;
  wait?: boolean;
}
const useFolders = create<{ kept: Record<string, FolderKept>; busy: Record<string, string> }>(() => ({ kept: {}, busy: {} }));
export function useGoneFolder(s: Thread, inline = false): GoneFolder | null {
  const err = useApp((st) => ((st.data?.launches || []).filter((x) => x.resume && x.post === s.id).at(-1)?.error ? "failed" : null));
  const here = useApp((st) => (st.route.name === "session" && st.route.id === s.id) || (st.route.name === "page" && st.route.thread === s.id));
  const have = useFolders((f) => f.kept[s.id]);
  const asks = s.mine !== false && resumable(s) && !drivenBy(s);
  useEffect(() => {
    if (!asks || (!here && !inline)) return;
    const was = useFolders.getState().kept[s.id];
    if (was?.wait || (was && was.err === err)) return;
    const put = (k: FolderKept) => useFolders.setState((f) => ({ kept: { ...f.kept, [s.id]: k } }));
    put({ err, data: was?.data, wait: true });
    fetch(`/api/sessions/${encodeURIComponent(s.id)}/folder`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((d) => put({ err, data: d }));
  }, [asks, here, inline, err, s.id]);
  return asks ? have?.data?.gone || null : null;
}
function GoneNote({ s, g }: { s: Thread; g: GoneFolder }) {
  const busy = useFolders((f) => f.busy[s.id]);
  const where = (p: string) => <span className="path">{tildeOn(machineOf(s), p)}</span>;
  const branch = <code>{g.branch || ""}</code>;
  const btn = (way: string, label: string, ic: "folder" | "branch" | "copy" | null, dark = true) => (
    <button
      className={`btn btn--sm ${dark ? "btn--dark" : "btn--line"}`}
      type="button"
      data-folder-way={way}
      onClick={async () => {
        useFolders.setState((f) => ({ busy: { ...f.busy, [s.id]: way } }));
        await post(`/api/sessions/${encodeURIComponent(s.id)}/folder`, { way });
        useFolders.setState((f) => {
          const busy = { ...f.busy };
          const kept = { ...f.kept };
          delete busy[s.id];
          delete kept[s.id];
          return { busy, kept };
        });
      }}
    >
      {ic && <Icon name={ic} />}
      {label}
    </button>
  );
  const deleted = <>The folder, {where(g.path)}, was deleted.</>;
  let head: React.ReactNode = "The folder is gone";
  let sub: React.ReactNode = <>{deleted} It can go on in an empty one, without its files.</>;
  let acts: React.ReactNode = btn("empty", "Make an empty folder there", "folder");
  if (g.repo === false && g.root !== g.path) {
    head = "The repo is gone too";
    sub = (
      <>
        {g.root ? (
          <>
            {where(g.root)} was deleted, and so was its folder, {where(g.path)}.
          </>
        ) : (
          deleted
        )}{" "}
        It can go on in an empty folder, without its files.
      </>
    );
  } else if (g.ways[0] === "checkout") {
    sub = (
      <>
        {deleted}
        {g.remote ? " The branch is on origin only now." : ""}
      </>
    );
    acts = btn("checkout", `Check out ${g.branch} there`, "branch");
  } else if (g.ways[0] === "copy") {
    const by = g.taken_by && (g.taken_label || "a thread");
    head = (
      <>
        {branch} is checked out in {by ? `${by}'s folder` : where(g.taken)}
      </>
    );
    sub = <>{deleted} git won't check a branch out twice, so it can have a copy of its commit, not on the branch: what it commits then goes on a new branch.</>;
    acts = (
      <>
        {by && (
          <a className="btn btn--sm btn--line" href={`#/threads/${encodeURIComponent(g.taken_by)}`}>
            Open {by}
          </a>
        )}
        {btn("copy", "Check out a copy there", "copy")}
      </>
    );
  } else if (g.ways[0] === "base") {
    head = <>{branch} is gone</>;
    sub = <>It was deleted, and so was its folder, {where(g.path)}.</>;
    acts = (
      <>
        {btn("base", `Check out ${g.base} there`, "branch")}
        {btn("empty", "Use an empty folder", null, false)}
      </>
    );
  }
  if (busy)
    acts = (
      <span className="folder-gone-busy">
        <i className="pulse" />
        {busy === "empty" ? "Making its folder" : "Checking it out"}…
      </span>
    );
  return (
    <div className="folder-gone">
      <div className="folder-gone-head">
        <Icon name="folder" />
        <span>
          <b>{head}</b>
          <small>{sub}</small>
        </span>
      </div>
      <div className="folder-gone-acts">{acts}</div>
    </div>
  );
}

// An ended session takes replies too: the first one resumes it in the background. One that's asleep wakes.
export function ResumeNote({ s }: { s: Thread }) {
  const gone = useGoneFolder(s);
  const l = useApp((st) => (st.data?.launches || []).filter((x) => x.resume && x.post === s.id && !x.archived).at(-1));
  const asleep = s.state !== "done";
  const resting = s.state === "done" || !!s.asleep;
  if (resting && gone) return <GoneNote s={s} g={gone} />;
  // A folder Claude Code doesn't trust, or Full access nobody accepted: said once, by your messages that couldn't wake the
  // thread for it when they're here, each with its button.
  const refused = refusedStart(l?.error);
  if (refused && (Array.isArray(s.messages) ? s.messages : s.last_messages || []).some((m) => refusedStart(m.failed?.error))) return null;
  if (!resting && !refused) return null;
  if (l?.error) return <StartError launch={l} title={`Couldn't ${asleep ? "wake" : "resume"} the thread`} may={s.mine !== false} />;
  // One on its way back says so in its live line, over the box (LiveLine).
  if (asleep || (l && s.launch !== l.id && !(s.failed && Date.parse(s.failed.at) >= Date.parse(l.at)) && Date.now() - Date.parse(l.at) < 90e3)) return null;
  return <p className="ended muted">This thread has ended.</p>;
}

/* ---------- sending ---------- */
// What the box says, sent: to its agent (held for after the turn while one runs, unless now), to the agents it names,
// as a slash command its agent runs, or on the side. The lines picked of a reply are in it (option-lines.ts), and are its
// agent's words unless you changed them, so only yours are said to be yours (`own`): what they name is what its agent
// gets to see.
// A box's draft key: a thread's own, or the one under a feed post (`under`, the post's id).
const boxKey = (id: string, under?: string) => (under ? `fp:${under}` : `c:${id}`);
// The comments waiting over a box (`of`: whose they are, lib/word-comments.ts) go in front of what it says, in the same
// message. `to`: the thread that gets them. `own`: what you wrote, when that isn't all of `said`.
function withComments(list: WordComment[], id: string, to: string | null, said: string, own: string | undefined): { said: string; own?: string } {
  if (!list.length) return own === undefined ? { said } : { said, own };
  const mine = list.map((c) => ({ ...c, text: asMentions(id, c.text.trim()) }));
  return { said: commentsText(mine, to, said), own: [...mine.map((c) => c.text), own ?? said].filter(Boolean).join("\n\n") };
}
// `fpost`: the feed post whose box it's written in, which it shows under too.
async function sendFrom(s: Thread, key: string, how: "queue" | "now" | "side", { typed, fpost, onSent, of = s.id }: { typed?: string; fpost?: string; onSent?: () => void; of?: string } = {}) {
  const id = s.id;
  const under = fpost ? { fpost, rid: uuidv7() } : undefined;
  if (useSending.getState()[key]) return;
  const text = (typed ?? getDraft(key)).trim();
  const staged = stagedOf(key);
  if (!text && !staged.length && !waitingOn(of).length) return;
  // Resolve against today's thread, including a guest that may have left since this box rendered.
  const current = threadToSend(id) || s;
  // An agent or a model picked that nobody here has starts a subthread, unless the box names who it's to.
  const at = replyMentions(id, text);
  const fresh = at.host || at.to.length ? null : freshOf(current);
  if (fresh) return startFresh(current, fresh, key, text, staged, under, of);
  const named = replyTargets(current, text);
  if (!named) return toast("That agent left this thread. Choose who receives this draft.");
  const receivers = replyThreads(current, text);
  const receiver = receivers.length === 1 ? receivers[0] : current;
  if (how === "side") {
    if (receivers.length !== 1) return toast("Choose one recipient to start a subthread from.");
    if (!sideOk(receiver)) return toast(`${agentOf(receiver.agent).name} can't start a subthread from this thread.`);
    return void sendSide(receiver, key, text, staged, {}, under, of);
  }
  // A slash command its agent runs goes as one, and waits for a turn that's running to end; one it can't run from
  // here, or that needs what it takes, stays in the box, saying so.
  const command = text.startsWith("/") && !staged.length ? await cmdToSend(receiver.id, text, key) : null;
  if (command === false) return;
  const queue = queues(command ? receiver : current) && (how !== "now" || !!command);
  const { said, own, going } = asSent(key, text);
  // What's picked says it was told as this goes, where this goes to that reply's own agent.
  const told = named.host || !named.to.length;
  sending(key, true);
  setDraft(key, "");
  takeStaged(key);
  // A slash command goes alone: the comments wait for the next message.
  const comments = command ? [] : takeComments(of);
  if (told) going(true);
  let r: Reply = { ok: false };
  try {
    const parent = named.to.length ? guestParent(current) : null;
    const files = await sendStaged(staged, parent ? (parent.talk ? null : parent.id) : id);
    // An agent it mentions further on, rather than being to it, goes as @agent:<id>: whoever gets it is told who that is.
    const whole = (t: string) => saidWith(command ? t : asMentions(id, t), staged);
    const { said: all, own: mine } = withComments(comments, id, receivers.length === 1 ? receiver.id : null, whole(said), own === undefined ? undefined : whole(own));
    const byMe = mine === undefined ? {} : { own: mine };
    r = command
      ? await post(`/api/sessions/${encodeURIComponent(receiver.id)}/messages`, { text: all, files, ...(queue ? { queue: true } : {}), command, ...byMe, ...under })
      : named.to.length ? await sendToGuests(id, named, { text: all, own: mine, files, queue, now: how === "now", under }) : await post(`/api/sessions/${encodeURIComponent(id)}/messages`, { text: all, files, ...(queue ? { queue: true } : {}), ...byMe, ...under });
    if (named.to.length && (r.ok || r.data?.lid) && getApp().route.name === "session") reloadThread();
    else if (r.ok) {
      sentToast(r, receiver.id);
      if (r.data.queued) reloadThread();
    }
    // Contacts it names who can't see the thread: the bar over the box offers to share it with them.
    if (r.ok && !command) void askToShare(id, own ?? text);
    if (r.ok) onSent?.();
  } catch (err) {
    toast(err.message);
  } finally {
    sending(key, false);
    if (r.ok || (named.to.length && r.data?.lid)) unpickBox(key, told);
    else {
      if (told) going(false);
      putBack(key, text);
      putBackStaged(key, staged);
      putBackComments(of, comments);
    }
  }
}
// What a box about something of a thread's says (SubPane.tsx: a subagent, a command; diff-view.tsx: lines of a diff), sent
// to the thread in `wrap`'s words. `queue`: whether it waits for the thread's turn to end; by default, while it works.
// `sent`: what a toast says once it's simply gone in, where the thread's conversation isn't there to show it. -> whether
// it went.
export async function sendAbout(to: Thread, key: string, wrap: (said: string) => string, { queue = queues(to), typed, sent }: { queue?: boolean; typed?: string; sent?: string } = {}): Promise<boolean> {
  if (useSending.getState()[key]) return false;
  const text = (typed ?? getDraft(key)).trim();
  const staged = stagedOf(key);
  if (!text && !staged.length) return false;
  sending(key, true);
  setDraft(key, "");
  takeStaged(key);
  let r: Reply = { ok: false };
  try {
    const said = saidWith(text, staged);
    r = await sayToThread(to.id, wrap(said), { queue, files: await sendStaged(staged, to.id), own: said, sent });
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
// The subthread picked in its agent or model menu, started: on the same agent, a side thread that goes on from the
// conversation it was picked in; another agent, or a preset, joins the conversation, in a thread of its own. Then the box is back to
// who it wrote to before.
async function startFresh(s: Thread, sub: NewSub, key: string, text: string, staged: File[], under?: UnderPost, of = s.id) {
  if (sub.from) {
    const from = sub.from === s.id ? s : replyThreads(s, "").find((r) => r.id === sub.from) || threadForReply(sub.from);
    if (!from) return toast("The thread is gone. Pick another agent.");
    if (await sendSide(from, key, text, staged, { model: sub.model || undefined, effort: sub.effort || undefined, mode: sub.mode || undefined }, under, of)) setFresh(s.id, null);
    return;
  }
  if (!text && !waitingOn(of).length) return toast("Say what the subthread should do.");
  if (text.startsWith("/")) return toast("A subthread starts from words, not a slash command.");
  const { said, own } = asSent(key, text);
  sending(key, true);
  setDraft(key, "");
  takeStaged(key);
  const comments = takeComments(of);
  let r: Reply = { ok: false };
  try {
    const files = await sendStaged(staged, guestParent(s)?.id || s.id);
    const preset = presetOf(sub);
    const all = withComments(comments, s.id, null, saidWith(asMentions(s.id, said), staged), own === undefined ? undefined : saidWith(asMentions(s.id, own), staged));
    r = await sendToGuests(s.id, { to: [preset ? `preset:${preset.bird}` : `agent:${sub.agent}`], host: false }, { text: all.said, own: all.own, files, how: sub, under });
    if (r.ok || r.data?.lid) {
      setFresh(s.id, null);
      if (getApp().route.name === "session") reloadThread();
      void askToShare(s.id, own ?? text);
    }
  } catch (err) {
    toast(err.message);
  } finally {
    sending(key, false);
    if (r.ok || r.data?.lid) unpickBox(key);
    else {
      putBack(key, text);
      putBackStaged(key, staged);
      putBackComments(of, comments);
    }
  }
}
// On the side (sideOk): a side thread goes on from its conversation with this, and the thread never hears of it. `how`:
// the model, effort and mode picked for it, else the thread's. -> whether it went.
async function sendSide(s: Thread, key: string, text: string, staged: File[], how: { model?: string; effort?: string; mode?: string } = {}, under?: UnderPost, of = s.id): Promise<boolean> {
  const no = (why: string) => (toast(why), false);
  if (!text && !waitingOn(of).length) return no("Say what the subthread should do.");
  if (text.startsWith("/")) return no("A subthread starts from words, not a slash command.");
  const { said, own } = asSent(key, text);
  sending(key, true);
  setDraft(key, "");
  takeStaged(key);
  const comments = takeComments(of);
  let r: Reply = { ok: false };
  try {
    const files = await sendStaged(staged, s.id);
    const { said: words, ...mine } = withComments(comments, s.id, s.id, saidWith(said, staged), own === undefined ? undefined : saidWith(own, staged));
    r = await post(`/api/sessions/${encodeURIComponent(s.id)}/messages`, { text: words, ...mine, files, side: true, ...how, ...under });
    if (r.ok) {
      toast(r.data.queued ? waits(r.data, "the subthread starts") : "Subthread started.");
      reloadThread();
    } else if (r.data?.lid) {
      reloadThread();
    }
  } catch (err) {
    toast(err.message);
  } finally {
    sending(key, false);
    if (r.ok || r.data?.lid) unpickBox(key);
    else {
      putBack(key, text);
      putBackStaged(key, staged);
      putBackComments(of, comments);
    }
  }
  return r.ok || !!r.data?.lid;
}

// The Workbench and a flow's step keep the composer and model picker in one card.
export function ReplyCard({ children }: { children: React.ReactNode }) {
  return <div className="wb-replycard comments">{children}</div>;
}

// The same box wherever a thread is written to: its page, the Workbench, its card and its row on the feed, the Inbox,
// the Chat, a page's bar and a subthread's tab, with who it goes to and what they run on under it (Switch.tsx).
// `wide`: one with room to say which key does what (a thread's own page, on a wide screen). `plain`: a chat's
// (views/feed/ChatConvo.tsx), which says who it writes to and has nothing about the thread over it. `name`: who it
// writes to, where a thread's tabs make that more than one (SubTabs.tsx). `onWords`: what's written to its agent
// answers the question that's open, and goes there. `under`: a feed post of the thread's (its id), whose
// box this is (post/PostReplies.tsx): what's written goes where the thread's own box sends it, and shows under the post too.
// `reading`: `s` is only its row so far, its record still being read (SubPane.tsx SideBox): the box is there to write in and
// send from, and says nothing yet that a row doesn't know (how it runs, whether it can be resumed).
// `onSent`: heard as what's written went. `of`: the thread whose box it is, when that isn't the one it writes to: a
// pipeline's run (pipelines/RunConvo.tsx), whose box stays as one step after another takes what's written there.
export function ReplyBox({ s, wide = false, plain = false, name, stepName, onWords, under, reading = false, onSent, of = s.id }: { onSent?: () => void; of?: string; s: Thread; wide?: boolean; plain?: boolean; name?: string; stepName?: string; onWords?: (text: string) => Promise<{ ok: boolean }>; under?: string; reading?: boolean }) {
  const themed = useContext(ThemedThread);
  const key = boxKey(of, under);
  const form = useRef<HTMLFormElement>(null);
  const busy = useSending((x) => !!x[key]);
  const attached = useStaged(key).length;
  // Pass the same quoted passages a normal reply would include. A late
  // success must not remove comments added or edited after pressing Run.
  let sent: WordComment[] = [];
  const flow = useFlowBox(key, busy || attached || s.mine === false || s.off || s.archived || onWords ? null : { thread: s.id }, () => {
    for (const c of sent) if (commentsOf(of).includes(c) && !wordFlow(c)) dropComment(of, c.id);
    onSent?.();
  }, (text) => {
    sent = waitingOn(of);
    return sent.length ? {
      input: commentsText(sent, s.id, text),
      own: [...sent.map((c) => c.text), text].filter(Boolean).join("\n\n"),
    } : text;
  });
  const phone = useMedia("(max-width: 600px)");
  const picked = useReplyTo((st) => st.to[s.id]);
  useReplyTo((st) => st.fresh[s.id]);
  // One picked that it started is only a row here: its record says how it runs.
  const pickedRow = useThreadRow(picked && picked !== s.id ? picked : null);
  useSideRead(pickedRow || null);
  const how = useRef<"queue" | "now" | "side">("queue");
  const parallel = useParallel(key);
  const [polling, setPolling] = useState(false);
  // What's in the box now: the hint under it follows it.
  const [draft] = useDraft(key);
  // What the helpers below read of the page, item by item (replyReads), not every update of the rows.
  useApp(useShallow((st) => replyReads(s, draft, st)));
  const named = replyMentions(s.id, draft);
  const targets = replyTargets(s, draft);
  const receivers = replyThreads(s, draft);
  const receiver = receivers.length === 1 ? receivers[0] : s;
  // The subthread it starts, when an agent or a model nobody here has is picked.
  const fresh = named.host || named.to.length ? null : freshOf(s);
  // A finished run can already have cleaned up the agent's worktree.
  const gone_ = useGoneFolder(receiver, !!stepName && !reading && (receiver.state === "done" || !!receiver.asleep));
  const done = receiver.state === "done";
  const refusedResume = useApp((st) => (st.data?.launches || []).some((x) => x.resume && x.post === receiver.id && !x.archived && refusedStart(x.error)));
  const showRecipient = hasReplyPicker(s);
  const hasMentions = named.host || named.to.length > 0;
  // To agents it names and not to this thread, which `receiver` only stands in for then: whether this thread takes
  // messages, or has its folder, is nothing to them.
  const toOthers = hasMentions && !named.host && receivers.length !== 1;
  const selected = showRecipient && !hasMentions ? replyPerson(s) : null;
  // Who its button can send to: the agents here, and one of the threads it started while that's who it writes to.
  const people = !showRecipient && !fresh ? [] : [...replyPeople(s), ...(selected && !replyPeople(s).some((p) => p.id === selected.id) ? [selected] : [])];
  const canPickRecipient = (showRecipient && !hasMentions) || !!fresh;
  const personName = (id: string, fallbackAgent?: string | null) => (people.find((p) => p.id === id) || callPeople(s).find((p) => p.id === id))?.name || threadLabelled(threadForReply(id)) || agentOf(fallbackAgent).name;
  const recipient = targets ? [...(targets.host ? [personName(s.id, s.agent)] : []), ...targets.to.map((t) => t.startsWith("thread:") ? personName(t.slice(7), receivers.find((r) => r.id === t.slice(7))?.agent) : targetName(t))].join(" and ") : "";
  const recipientRows: SendRecipient[] = canPickRecipient
    ? people.map((p) => ({
        id: p.id,
        agent: p.agent,
        name: p.name,
        sub: guestWords(p as Thread),
        active: !fresh && selected?.id === p.id,
        working: p.effective === "working" || p.effective === "starting",
      }))
    : [];
  if (s.mine === false) return null;
  // One you stopped following: nothing written here reaches its session (its machine refuses it) until you follow it again.
  if (s.off) return <p className="ended muted">You stopped following this thread, so nothing written here reaches its session until you follow it again.</p>;
  // A guest's row has its session; one of a thread it started doesn't, so whether that one takes messages isn't known yet.
  const unsure = reading && receiver.session_id === undefined;
  const takesNone = unsure ? null : receiver.rt?.kind === "cloud" && !runtimeOfRow(receiver).caps.replies ? (
      <p className="ended muted">
        {runtimeOfRow(receiver).place} takes replies on{" "}
        <a href={webUrl(receiver.rt.url) || "#"} target="_blank" rel="noopener">
          its own page
        </a>
        .
      </p>
    ) : receiver.rt?.blocked ? <p className="ended muted">{receiver.rt.blocked}</p> : done && !resumable(receiver) ? <p className="ended muted">This thread has ended.</p> : null;
  const unavailable = toOthers ? null : takesNone;
  // An agent it's bringing in, before there's a thread to write to.
  const starting = !fresh && !targets ? guestStarting(s) : null;
  if (unavailable && !showRecipient && !named.to.length && !fresh && !starting) return unavailable;
  const q = !fresh && receivers.some(queues);
  const gone = !toOthers && (done || receiver.asleep) && !!gone_;
  const between = q && !receivers.some((r) => r.busy); // working on something between turns (s.going)
  const reply = themed && !name ? "Reply…" : `Reply to ${name || "this thread"}${runsCommands(receiver) ? ", or / for commands" : ""}…`;
  const placeholder = fresh ? `What should ${subName(fresh)} do?` : starting ? `${agentOf(starting.agent).name} is starting…` : !targets ? "Choose who receives this draft" : gone ? "Put the folder back to write here" : plain ? `Message ${showRecipient ? recipient : threadName(s)}` : q ? (wide && !phone ? `Enter queues for ${between ? `when ${name || "the agent"} is done` : "after this turn"} · ${NOW_KEY}Enter sends now` : between ? `Waits until ${name || "the agent"} is done…` : "Waits for this turn to end…") : receiver.rt?.kind === "cloud" ? "Write here, answers on claude.ai…" : done && !unsure ? "Write to resume this thread…" : receiver.asleep ? "Write to wake this thread…" : showRecipient ? `Reply to ${recipient}…` : reply;
  const to = showRecipient && recipient ? recipient : stepName;
  const off = busy || (fresh ? !!fresh.from && gone : gone || !targets || !!unavailable);
  const sideTo = !fresh && receivers.length === 1 && sideOk(receiver) && !gone && !unavailable;
  const go = (h: "queue" | "now" | "side", text?: string) => {
    how.current = "queue";
    if (flow.send(text)) return;
    const words = (text ?? getDraft(key)).trim();
    const toIts = !fresh && h !== "side" && (!picked || picked === s.id);
    if (onWords && words && toIts && !stagedOf(key).length && !waitingOn(of).length) return void sendWords(key, (t) => onWords(t).then((r) => (r.ok && unpickBox(key), r)), words);
    sendFrom(s, key, h, { typed: text, fpost: under, onSent, of });
  };

  // A poll asks the agents in the conversation, so a lone one has no button for it.
  const canPoll = !under && !s.archived && guestsOn(s).length > 0;
  if (polling && canPoll)
    return (
      <div className="pn-box">
        <NewPoll thread={s.id} onClose={() => setPolling(false)} />
      </div>
    );
  return (
    <>
      {!takesNone && !unsure && ((plain || under ? !!gone_ && (done || receiver.asleep) : done || receiver.asleep) || refusedResume) && <ResumeNote s={receiver} />}
      {!plain && !under && <NextBar thread={s} />}
      <ShareAsk thread={s} />
      <form
        ref={form}
        className={`cmt-form${q ? " is-queueing" : ""}${sideTo ? " has-side" : ""}${gone ? " is-off" : ""}`}
        data-comment={under ? undefined : s.id}
        data-fpost={under}
        data-words-box={of}
        onKeyDownCapture={(e) => {
          // ⌘⇧Enter (Ctrl+Shift+Enter off a Mac) sends on the side, where the box has that; MsgBox's Enter sends, and
          // says whether ⌘Enter (Ctrl+Enter off a Mac) or ⌥Enter asked to send it now.
          if (flow.row || e.key !== "Enter" || e.nativeEvent.isComposing || !e.shiftKey || !nowKey(e) || !sideTo) return;
          if (!(e.target as Element).closest?.(".text-box")) return;
          e.preventDefault();
          e.stopPropagation();
          go("side");
        }}
        onSubmit={(e) => {
          e.preventDefault();
          const by = ((e.nativeEvent as SubmitEvent).submitter as HTMLElement | null)?.dataset.how as "queue" | "now" | "side" | undefined;
          go(how.current !== "queue" ? how.current : by === "side" && !sideTo ? "queue" : by || "queue");
        }}
      >
        {/* Under a post, a box that starts a subthread says so on its button alone: the thread that takes no messages isn't there. */}
        {under && fresh ? null : unavailable}
        <CommentsTray of={of} form={form} send={(now) => !off && go(q && now ? "now" : "queue")} />
        <SendBox flow={flow} draft={key} placeholder={placeholder} label={fresh ? "New subthread" : to ? `Reply to ${to}` : "Reply"} off={fresh ? off && !busy : ((gone || !!unavailable) && !named.to.length) || !targets} links thread={s.id} agentRows={(words, before) => atRows(s.id, words, before)} presets onSend={(text, h) => !off && go(q && h.now ? "now" : "queue", text)} noFiles={gone} onInput={(text) => !text.trim() && unpickBox(key)} extra={
          <>
            {parallel !== null && !!draft.trim() && (
              <label className="box-check">
                <input type="checkbox" data-parallel checked={parallel} onChange={(e) => setParallel(key, e.target.checked)} />
                In parallel
              </label>
            )}
            {canPoll && <PollButton onClick={() => setPolling(true)} />}
          </>
        }>
          {q || sideTo || canPickRecipient ? (
            <SendSplit
              off={off}
              caretOff={canPickRecipient ? busy : off}
              queueing={q}
              when={between ? `once ${name || "the agent"} is done` : "when this turn ends"}
              side={sideTo}
              fresh={!!fresh}
              recipient={showRecipient ? recipient : undefined}
              showRecipient={showRecipient}
              selectedId={selected?.id ?? null}
              recipients={recipientRows}
              mentioned={hasMentions}
              onHow={(h) => (how.current = h)}
              onPick={(h) => go(h)}
              onRecipient={(rid) => {
                setReplyTo(s.id, rid);
                if (!phone) requestAnimationFrame(() => form.current?.querySelector<HTMLElement>(".text-box :is([contenteditable], textarea)")?.focus());
              }}
            />
          ) : (
            <SendButton to={showRecipient ? recipient || "…" : undefined} named={showRecipient} off={off} />
          )}
        </SendBox>
        {/* A key each: sharing receiver.id, React lost the list on every key typed and left it on the page for good. */}
        {!flow.row && targets && !unavailable && !fresh && <CmdPop key={`pop:${receiver.id}`} threadId={receiver.id} draftKey={key} />}
        {!flow.row && targets && !unavailable && !fresh && <CmdNote key={`note:${receiver.id}`} threadId={receiver.id} draftKey={key} working={q} />}
        {flow.row ? null : showRecipient && !targets && !fresh && !starting ? <p className="to-hint">That agent left. Choose who receives this draft.</p> : <ToHint threadId={s.id} text={draft} under={!!under} />}
        <StagedChips draftKey={key} />
      </form>
      {!flow.row && <SwitchChips s={s} reading={reading} />}
    </>
  );
}

/* ---------- what waits ---------- */
// What you queued for when its turn ends, under the live line, in the order it goes: each with Send now, Edit (back
// into your box, out of the queue) and Remove on hover; clicking one edits it. What isn't yours waits there too (what
// the thread waited for, another thread's ping, a poll, a routine's run): as itself, with nothing to edit. The line
// above says when they go, or what holds them. `compact` (a card in the feed): the next one, with the same buttons, and
// how many more. (Not news for its goal, which shows once it's in.)
export function QueueTray({ s, queue: all, compact = false }: { s: Thread; queue: Message[]; compact?: boolean }) {
  const queue = all?.filter((m) => !m.goal);
  // Its agent's question holds the next one only when it was asked after you wrote that: one asked before, your reply
  // sets aside as it goes in (as the machine does: releaseNext in cli/daemon.ts). A routine's run, a ping, a
  // hook's wake, a poll or a slash command isn't a reply, and waits for any.
  const head = queue?.[0];
  const reply = !!head && !head.routine && !head.ping && !head.hook && !head.poll && !head.command;
  const asks = useApp((st) => (st.data?.questions || []).some((q) => q.post === s.id && !q.answered && q.kind !== "permission" && !q.hook && !q.routine && (!reply || Date.parse(q.asked) > Date.parse(head.at))));
  if (!queue?.length || s.mine === false) return null;
  const op = (name: string, mid?: string) => async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const b = e.currentTarget;
    b.disabled = true;
    const r = await post(`/api/sessions/${encodeURIComponent(s.id)}/queue`, { op: name, ...(mid ? { mid } : {}) });
    if (!r.ok) b.disabled = false;
    else if (r.data.queued) toast(waits(r.data, "the queue changes"));
    else if (r.data.resumed) toast("Resuming it.");
  };
  // Edit: a queued message back in your box, where you change it and queue it again (last), and out of the queue.
  // One that went in meanwhile comes back to your box too (the machine says it went), for what you'd change.
  const edit = (m: Message) => async () => {
    const r = await post(`/api/sessions/${encodeURIComponent(s.id)}/queue`, { op: "drop", mid: m.id });
    if (!r.ok && !/isn't queued any more|No such message/.test(r.data?.error || "")) return;
    const key = `c:${s.id}`;
    const was = getDraft(key).trimEnd();
    setDraft(key, was ? `${was}\n${typedText(m.text)}` : typedText(m.text));
    document.querySelector<HTMLElement>(`form[data-comment="${CSS.escape(s.id)}"] .text-box [contenteditable], form[data-comment="${CSS.escape(s.id)}"] .text-box textarea`)?.focus();
  };
  const btn = (name: string, label: string, ico: "play" | "pause" | null = null, dark = false) => (
    <button className={`btn ${dark ? "btn--dark" : "btn--line"} btn--sm`} type="button" data-queue-op={name} onClick={op(name, name === "now" ? queue[0].id : undefined)}>
      {ico && <Icon name={ico} />}
      <span className="q-lbl">{label}</span>
    </button>
  );
  let why: string;
  let acts: React.ReactNode = null;
  if (s.queue_paused === "stopped" || s.queue_paused === "ended") {
    why = s.queue_paused === "ended" ? "Paused: its session ended" : "Paused: you stopped it";
    acts = (
      <>
        {btn("now", "Send next", null, true)}
        {btn("clear", "Clear")}
      </>
    );
  } else if (s.queue_paused) {
    why = "Paused";
    acts = btn("resume", "Resume", "play");
  } else if (!s.busy && asks) {
    why = "waits for your answer to its question";
    acts = btn("pause", "Pause", "pause");
  } else if (!s.busy && !(s as ThreadX).going?.length) why = "goes in after the next turn"; // the one before it just went in, and starts that turn
  else {
    why = s.busy ? "goes in after this turn" : "goes in once it's done with what it has going";
    acts = btn("pause", "Pause", "pause");
  }
  const held = s.queue_paused || (!s.busy && asks);
  const shown = compact ? queue.slice(0, 1) : queue;
  return (
    <div className="q-tray">
      <div className={`q-head${held ? " is-held" : ""}`}>
        <span className="q-n">
          <Icon name="clock" />
          Queued · {queue.length}
        </span>
        <span className="muted">{why}</span>
        {acts && <span className="q-btns">{acts}</span>}
      </div>
      {shown.map((m, i) => {
        const acts = (yours: boolean) => (
          <span className="q-acts">
            <button className="icon-btn" type="button" data-queue-op="now" title="Send now" aria-label="Send now" onClick={op("now", m.id)}>
              <Icon name="send" />
            </button>
            {yours && (
              <button className="icon-btn" type="button" data-queue-edit title="Edit" aria-label="Edit" onClick={edit(m)}>
                <Icon name="pencil" />
              </button>
            )}
            <button className="icon-btn" type="button" data-queue-op="drop" title="Remove" aria-label="Remove" onClick={op("drop", m.id)}>
              <Icon name="x" />
            </button>
          </span>
        );
        const w = m.hook ? wakeOf(m) : null;
        if (w)
          return (
            <div className="wq" key={m.id} data-queued={m.id}>
              <WakeCard m={m} w={w} s={s} queue={queue} compact={compact} />
              {acts(false)}
            </div>
          );
        const rt = routineOfMsg(m, s);
        if (m.hook || m.ping || m.poll || rt) return <NotYours key={m.id} m={m} s={s} routine={rt?.name || ""} compact={compact} acts={acts(false)} />;
        const q = dvQuote(typedText(m.text));
        const files = (m.files || []).map((f) => ({ ...f, title: f.name, from: "human", post: s.id }));
        // In the bar under a card (`compact`) all as chips.
        const pics = compact ? [] : files.filter(isPicFile);
        const chips = files.filter((f) => !pics.includes(f));
        return (
          <div className="cmt cmt-queued" key={m.id}>
            <YouAvatar />
            <div className="cmt-wide">
              <div className="cmt-bub" data-queue-edit title="Edit it in your box" onClick={edit(m)}>
                {q && !compact && <DvQuoteView q={q} />}
                <p className={`plain${compact ? " q-clamp" : ""}`}>
                  {i === 0 && <span className="q-tag">Next</span>}
                  {plainParts(q && !compact ? q.rest.trim() : saidShort(typedText(m.text)), { from: s.id })}
                </p>
                {/* What it goes with: its pictures as themselves, its other files as chips. A click opens one, and
                    doesn't take the message back to your box. */}
                {files.length > 0 && (
                  <div className="q-files" onClick={(e) => e.stopPropagation()}>
                    {pics.length > 0 && <Cover pics={pics} count={pics.length} msg />}
                    {chips.length > 0 && (
                      <div className="msg-files">
                        {chips.map((f) => (
                          <FileChip key={f.id} f={f} />
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
              {acts(true)}
            </div>
          </div>
        );
      })}
      {compact && queue.length > 1 && (
        <a className="q-more" href={`#/threads/${encodeURIComponent(s.id)}`}>
          and {queue.length - 1} more
        </a>
      )}
    </div>
  );
}

// One of those that nobody typed in your box: whose it is, over what it says.
function NotYours({ m, s, routine, compact, acts }: { m: Message; s: Thread; routine: string; compact: boolean; acts: React.ReactNode }) {
  const text = m.ping ? pingWords(m.text) : m.poll ? m.poll.title || "" : m.hook ? m.text.replace(HOOK_HEADER, "").trim() : m.text.replace(ROUTINE_HEAD, "");
  return (
    <div className="cmt cmt-queued is-theirs" data-queued={m.id}>
      {m.ping ? (
        <PingFace ping={m.ping} />
      ) : (
        <span className="av av--sm av--rt">
          <Icon name={m.poll ? "bars" : m.hook ? "bell" : "repeat"} />
        </span>
      )}
      <div className="cmt-wide">
        <div className="cmt-bub">
          <b>{m.ping ? <PingName ping={m.ping} /> : m.poll ? pollTold(m) : m.hook ? waitTold(m) : routine}</b>
          {!text ? null : m.ping && !compact ? <Markdown text={text} from={s.id} /> : <p className={`plain${compact ? " q-clamp" : ""}`}>{plainParts(text, { from: s.id })}</p>}
        </div>
        {acts}
      </div>
    </div>
  );
}

// What you sent a thread that its machine hasn't taken yet (it's off, or hasn't answered): by the box you wrote it in,
// as what you queue is, until its machine takes it and it's in the conversation.
// Each can be taken back while it waits. `compact`: a card's, with the last one only.
export function WaitTray({ s, list, compact = false }: { s: Thread; list: Held[] | null | undefined; compact?: boolean }) {
  const cloud = useApp((st) => (s.offline ? (st.data?.machines || []).find((m) => m.name === s.machine)?.cloud || null : null));
  if (!list?.length || s.mine === false) return null;
  const m = s.machine || "its machine";
  const shown = compact ? list.slice(-1) : list;
  const wakeErr = s.offline && !cloud?.waking && cloud?.error;
  return (
    <div className="q-tray">
      {wakeErr ? (
        <ErrorBox title={`Couldn't wake ${m}`} text={cloud.error} />
      ) : (
        <div className="q-head is-held">
          <span className="q-n">
            <Icon name={s.offline ? "pause" : "clock"} />
            {s.offline ? (cloud?.waking ? `Waking ${m}` : `Waiting for ${m}`) : `On its way to ${m}`} · {list.length}
          </span>
          <span className="muted">{s.offline ? (cloud?.waking ? "goes in once it's awake" : "goes in when it's back") : "goes in once it takes it"}</span>
        </div>
      )}
      {shown.map((c) => (
        <div className="cmt cmt-queued cmt-waiting" key={c.cid}>
          <YouAvatar />
          <div className="cmt-wide">
            <div className="cmt-bub">
              <p className={`plain${compact ? " q-clamp" : ""}`}>{c.text ? plainParts(saidShort(typedText(c.text)), { from: s.id }) : kindWords(c.kind)}</p>
            </div>
            <button
              className="btn btn--line btn--sm"
              type="button"
              data-cancel-cmd={c.cid}
              onClick={async (e) => {
                const b = e.currentTarget;
                b.disabled = true;
                const r = await post(`/api/machines/${encodeURIComponent(s.machine)}/commands/${encodeURIComponent(c.cid)}/cancel`, {});
                if (r.ok) toast("Taken back.");
                else b.disabled = false;
                if (getApp().open?.id === s.id) reloadThread();
              }}
            >
              Take it back
            </button>
          </div>
        </div>
      ))}
      {compact && list.length > 1 && (
        <a className="q-more" href={`#/threads/${encodeURIComponent(s.id)}`}>
          and {list.length - 1} more
        </a>
      )}
    </div>
  );
}
