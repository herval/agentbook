// A subthread where it started in the conversation (SubMarks, SideMark), as a card that opens in place, so what it's
// doing and what it said read there without its own page. Open, it has a subagent's or a guest's own words with the
// tool steps between them folded (a guest's replies are in the conversation already), what a command printed, what
// runs in a process, or a thread of its own's latest messages with its question still open; and the box, which
// writes to it when it takes messages, else to its parent about it. It
// starts closed, a line with its state, Stop while it runs and how it ended; a click opens it. Its own page (SubPage,
// or a thread's) is a link away for all of it.
import { useEffect, useState } from "react";
import { create } from "zustand";
import { query } from "../../lib/api.ts";
import { clock } from "../../lib/format.ts";
import { threadHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { SUB_KINDS, firstPara, fullName, hrefOf, runs, saidRuns, subLine } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import type { LiveLine, Message, Step, StepsRead, Thread } from "../../lib/types.ts";
import { Avatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { enterSends } from "../MsgBox.tsx";
import { Markdown } from "../Markdown.tsx";
import { Since } from "../Time.tsx";
import { AskBlock } from "../post/Ask.tsx";
import { GoingOut, StepLi, liveV, readGoing, useStepsOf, useWorkerSteps, workerGoing } from "./Live.tsx";
import { queues } from "./ReplyBox.tsx";
import { sayToThread } from "./send.ts";
import { BringBack, SubMeta, SubStop, dotOf } from "./Subs.tsx";

// Which cards you opened or closed (the rest are as they start), and what was read of each thread of its own.
interface SideRead {
  v?: string;
  messages?: Message[];
  earlier?: number;
  live?: LiveLine | null;
  error?: string | null;
}
const useCards = create<{ open: Record<string, boolean>; side: Record<string, SideRead> }>(() => ({ open: {}, side: {} }));
const cards = useCards.getState;
const setOpen = (id: string, on: boolean) => useCards.setState((s) => ({ open: { ...s.open, [id]: on } }));

// From a row in the Subthreads dock or the side column: its card, opened, in view. False when it has none on screen
// (its conversation is folded past it), for its row to open its page instead.
export function openSubCard(id: string): boolean {
  const el = document.querySelector<HTMLElement>(`[data-sub-card="${CSS.escape(id)}"]`);
  if (!el) return false;
  setOpen(id, true);
  requestAnimationFrame(() => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  return true;
}

// Its line on the card, by its name: its kind, and what it's on while it runs (when its steps aren't under it), or
// that a thread of its own replied. How it ended is beside it (SubMeta), and under it.
function lineOf(x: Sub, open: boolean): string {
  const kind = SUB_KINDS[x.kind];
  const steps = !x.thread || (x.kind === "guest" && x.state !== "starting");
  const say = runs(x) ? (open && steps ? null : subLine(x)) : x.thread?.reply && x.state === "idle" ? "Replied" : null;
  return say && say !== kind ? `${kind} · ${say}` : kind;
}

// `skip`: what you sent on the side, shown over it already, which its thread starts with.
export function SubCard({ parent, x, skip }: { parent: Thread; x: Sub; skip?: string }) {
  const open = useCards((s) => s.open[x.id]) ?? false;
  const href = x.can.open ? hrefOf(parent.id, x) : null;
  const toggle = () => setOpen(x.id, !open);
  return (
    <div className={`subx${runs(x) ? " is-on" : ""}${open ? " is-open" : ""}`} data-sub-card={x.id}>
      <div className="subx-h">
        <button className="subx-t" type="button" aria-expanded={open} data-sub-toggle={x.id} onClick={toggle} title={open ? "Close it" : "Open it here"}>
          <span className={`rt-dot rt-dot--${dotOf(x)}`} />
          <b title={fullName(x)}>{x.name}</b>
          <small>{lineOf(x, open)}</small>
          <SubMeta x={x} />
        </button>
        <SubStop parent={parent} x={x} big={open} />
        {href && (
          <a className="subx-open btn btn--ic btn--sm" href={href} title={x.thread ? `Open ${x.name}` : "Open it on its own page"} aria-label="Open it on its own page">
            <Icon name="external" />
          </a>
        )}
        <button className="subx-chev" type="button" tabIndex={-1} aria-hidden="true" onClick={toggle}>
          <Icon name="down" />
        </button>
      </div>
      {!open && !runs(x) && x.result && <p className={`subx-res q-clamp${x.state === "failed" ? " err" : ""}`}>{x.result}</p>}
      {open && <SubOpen parent={parent} x={x} skip={skip} />}
    </div>
  );
}

function SubOpen({ parent, x, skip }: { parent: Thread; x: Sub; skip?: string }) {
  const toParent = x.can.say === "parent" && parent.mine !== false;
  return (
    <div className="subx-body">
      {x.worker ? (
        <SubSaid t={parent} x={x} />
      ) : x.kind === "guest" ? (
        <GuestSaid x={x} />
      ) : x.going ? (
        <SubOutput t={parent} x={x} />
      ) : x.left ? (
        <div className="wk-out">
          <div className="wk-out-box">
            <pre>{x.left.now}</pre>
          </div>
        </div>
      ) : x.thread ? (
        <SideConvo x={x} skip={skip} />
      ) : null}
      {!x.thread && x.result && runs(x) && <p className="subx-res">{x.result}</p>}
      {toParent && <SubAsk t={parent} x={x} compact />}
      {x.thread && x.can.say === "direct" && <SubBox to={x.thread} label={x.name} placeholder={`Write to ${x.name}`} compact />}
      {x.can.back && (
        <div className="st-acts">
          <BringBack parent={parent} x={x} />
        </div>
      )}
    </div>
  );
}

/* ---------- a subagent or a guest: its words, with the steps between them folded ---------- */

function SubSaid({ t, x }: { t: Thread; x: Sub }) {
  const w = x.worker;
  const got = useWorkerSteps(t, w, w.n != null);
  if (w.n == null) return <p className="muted sub-note">Its steps aren't kept where agentbook can read them.{x.now ? ` It's on: ${x.now}` : ""}</p>;
  return <SaidSteps x={x} got={got} going={workerGoing(w)} thread={t.id} />;
}
// A guest's: its own thread's latest turn, read when its card opens and again as it goes on.
function GuestSaid({ x }: { x: Sub }) {
  const r = x.thread;
  const got = useStepsOf(r.id, `${liveV(r.live)}|${r.effective || ""}`, x.state !== "starting");
  if (x.state === "starting") return <p className="wk-note muted">{x.now || "Starting…"}</p>;
  return <SaidSteps x={x} got={got} going={runs(x) && x.state !== "needs"} thread={r.id} pics />;
}

const RUNS_SHOWN = 6;
// `thread`: whose steps they are, for the files and pages they name; `pics`: the pictures they saw are its own (a
// guest's thread's), not counted on the step that started it (a subagent's).
function SaidSteps({ x, got, going, thread, pics = false }: { x: Sub; got: StepsRead | null | undefined; going: boolean; thread?: string; pics?: boolean }) {
  const [all, setAll] = useState(false);
  const [unfolded, setUnfolded] = useState<Set<number>>(() => new Set());
  if (!got?.steps) return <p className="wk-note muted">{got?.error || "Reading its steps…"}</p>;
  if (!got.steps.length) return <p className="wk-note muted">{got.gone ? "Its history is gone: OpenClaw doesn't keep it anymore." : "No steps yet."}</p>;
  const list = saidRuns(got.steps, going);
  const from = all ? 0 : Math.max(0, list.length - RUNS_SHOWN);
  const before = (got.n || 0) - got.steps.filter((st) => st.kind === "tool").length; // its machine keeps its latest only
  const unfold = (i: number) => setUnfolded((u) => new Set(u).add(i));
  return (
    <ol className="steps wk-steps subx-steps">
      {from > 0 ? (
        <li className="more">
          <button type="button" data-sub-earlier={x.id} onClick={() => setAll(true)}>
            Show what it did earlier
          </button>
        </li>
      ) : before > 0 ? (
        <li className="more">{before === 1 ? "1 earlier step" : `${before} earlier steps`} not kept</li>
      ) : null}
      {list.slice(from).map((r, j) => {
        const i = from + j;
        if ("said" in r) return <Said key={r.said.id || `s${i}`} st={r.said} />;
        const last = i === list.length - 1;
        // A run of one shows as it is; so does one with an error in it, and one you opened.
        if (r.tools.length === 1 || unfolded.has(i) || r.tools.some((st) => st.error)) return r.tools.map((st, k) => <StepLi key={st.id || `${i}.${k}`} st={st} going={going && last && k === r.tools.length - 1} thread={thread} all={pics ? got.steps : undefined} />);
        return (
          <li key={`f${i}`} className="more subx-fold">
            <button type="button" data-sub-fold={i} onClick={() => unfold(i)} title={r.tools.map((st) => st.title).join("\n")}>
              <Icon name="down" />
              {r.tools.length} steps
            </button>
          </li>
        );
      })}
    </ol>
  );
}
function Said({ st }: { st: Step }) {
  return (
    <li className="said">
      <span>{st.text}</span>
      <time>{clock(st.at)}</time>
    </li>
  );
}

// The end of what a command or a monitor printed, read when it opens; Refresh reads it again.
export function SubOutput({ t, x }: { t: Thread; x: Sub }) {
  const g = x.going;
  useEffect(() => {
    if (g.out) readGoing(t.id, g.id);
  }, [t.id, g.id, g.out]);
  if (!g.out) return <p className="muted sub-note">Its machine can't read what it prints.</p>;
  return <GoingOut s={t} g={g} />;
}

/* ---------- a thread of its own: its latest messages, its question, what it's on ---------- */

// Its latest messages, read when its card opens, and again when its row says it wrote or changed.
function useSideRead(r: Thread): SideRead | undefined {
  const v = `${typeof r.messages === "number" ? r.messages : ""}|${r.updated || ""}|${!!r.busy}|${r.effective || ""}`;
  useEffect(() => {
    if (cards().side[r.id]?.v === v) return;
    const put = (x: SideRead) => useCards.setState((s) => ({ side: { ...s.side, [r.id]: x } }));
    put({ ...cards().side[r.id], v });
    query("/api/q/thread/:id", { id: r.id, n: 3 }).then((q) => {
      const was = cards().side[r.id];
      if (was?.v !== v) return;
      put(q ? { v, messages: q.messages.map((k) => q.records[k] as Message), earlier: q.earlier || 0, live: q.live || null } : { ...was, error: was?.messages ? null : "Couldn't read its messages." });
    });
  }, [r.id, v]);
  return useCards((s) => s.side[r.id]);
}

const MSGS_SHOWN = 3;
function SideConvo({ x, skip }: { x: Sub; skip?: string }) {
  const r = x.thread;
  const read = useSideRead(r);
  const allQs = useApp((st) => st.data?.questions);
  const qs = (allQs || []).filter((q) => q.post === r.id && !q.answered);
  if (!read?.messages) return <p className="wk-note muted">{read?.error || "Reading its messages…"}</p>;
  // What you sent on the side starts it, and shows over its card already.
  const said = read.messages.filter((m) => !m.queued && !(m.from === "human" && skip && m.text.trim() === skip.trim()));
  const shown = said.slice(-MSGS_SHOWN);
  const total = typeof r.messages === "number" ? r.messages : 0;
  const hidden = (read.earlier || 0) + said.length - shown.length;
  const working = runs(x) && x.state !== "needs";
  const step = read.live?.step;
  return (
    <div className="subx-chat">
      {hidden > 0 && (
        <a className="more-c" href={threadHref(r.id)} data-sub-all={r.id}>
          View all {total || hidden + shown.length} messages
        </a>
      )}
      {shown.map((m, i) => (
        <SideMsg key={m.id} m={m} r={r} old={i < shown.length - 1} />
      ))}
      {!shown.length && !working && !qs.length && <p className="wk-note muted">No messages yet.</p>}
      {qs.map((q) => (
        <AskBlock key={q.id} q={q} />
      ))}
      {working && (
        <p className="subx-now">
          <i className="pulse" />
          <span>{step ? (step.kind === "say" ? firstPara(step.text) : step.title) || "Working" : "Working"}</span>
          {step?.at && <Since since={step.at} />}
        </p>
      )}
    </div>
  );
}
// One of its messages, small: who, what (the older ones cut to a few lines), when.
function SideMsg({ m, r, old }: { m: Message; r: Thread; old: boolean }) {
  const you = m.from === "human";
  return (
    <div className={`subx-msg${you ? " you" : ""}${old ? " is-old" : ""}`} data-sub-msg={m.id}>
      {you ? <YouAvatar /> : <Avatar agent={r.agent} size="av--sm" />}
      <div className="subx-bub">
        <b className="who">
          {you ? "You" : r.label} <time>{clock(m.at)}</time>
        </b>
        {you ? <p className="plain">{m.text}</p> : <Markdown text={m.text} from={r.id} />}
      </div>
    </div>
  );
}

/* ---------- the box ---------- */

// To its parent, about it, as a message from you (which waits for a turn that's running to end): what the box under
// a subagent, a command or a process writes, since those hear only from their parent.
export function SubAsk({ t, x, compact = false }: { t: Thread; x: Sub; compact?: boolean }) {
  const what = SUB_KINDS[x.kind].toLowerCase();
  return <SubBox to={t} label={t.label} id={x.id} wrap={(said) => `About your ${what} "${x.title}":\n\n${said}`} placeholder={`Ask ${t.label} about this ${what}`} note={compact ? null : `Goes to ${t.label}, quoting this ${what}.`} compact={compact} />;
}

export function SubBox({ to, label, id, wrap = (said) => said, placeholder, note = null, compact = false }: { to: Thread; label: string; id?: string; wrap?: (said: string) => string; placeholder: string; note?: string | null; compact?: boolean }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const send = async () => {
    const said = text.trim();
    if (!said || sending) return;
    setSending(true);
    const r = await sayToThread(to.id, wrap(said), { queue: queues(to) });
    setSending(false);
    if (r.ok) setText("");
  };
  return (
    <form
      className={`cmt-form sub-ask${compact ? " subx-box" : ""}`}
      data-sub-ask={id || to.id}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="cmt-in">
        {!compact && <YouAvatar />}
        <div className="text-box">
          <textarea
            rows={1}
            value={text}
            placeholder={placeholder}
            aria-label={placeholder}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              // Enter sends, but on a phone or a tablet it's a new line, as Shift+Enter is.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && enterSends(e)) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <button className="btn btn--dark reply-send" type="submit" aria-label={`Send to ${label}`} title={`Send to ${label}`} disabled={!text.trim() || sending}>
            <Icon name="arrowUp" />
          </button>
        </div>
      </div>
      {note && <p className="sub-ask-note muted">{note}</p>}
    </form>
  );
}
