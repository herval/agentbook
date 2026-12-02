// A thread's conversation on its page: its messages, what its agent said while it worked, its questions (and its
// guests'), each under the message it goes with (askSpot), one still open answered right there, a line for each
// subthread its agent started, where it started it (what you sent on the side has its own, under it), and the edits
// it made, each with its diff. Over it (on its page, in its actions' row), Thinking, Diffs and Raw output; collapsed to its last three messages unless
// you ask for all of them.
import { usePref } from "../../lib/hooks.ts";
import { clock } from "../../lib/format.ts";
import { postPics } from "../../lib/markdown.ts";
import { useChrome } from "../../lib/chrome.ts";
import { loadOlder } from "../../lib/thread.ts";
import { hasCard, runs } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import type { Message, Question, Step, Thread, ThreadDetail } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { Markdown } from "../Markdown.tsx";
import { AskBlock, InConvo, askSpot, askerOf } from "../post/Ask.tsx";
import { Bubble, peekOf } from "./Bubble.tsx";
import { EditsBubble } from "./Changes.tsx";
import { Answered } from "./guest-convo.tsx";
import { setThreadUi, useThreadUi } from "./page-ui.ts";
import { foldPics, knownFiles } from "./msg-pics.ts";
import { hasShape } from "./ReplyShape.tsx";
import { SubMarks, useSubs } from "./Subs.tsx";

// What its agent said while it worked: its words between your message and its reply, as its steps have them. Not
// what it said last in a turn that's over (that's its reply), nor words its reply says again.
export function saidWhileWorking(s: Pick<Thread, "busy" | "state"> & { messages: Message[] }, { steps = [], turn = 0 }: { steps?: Step[]; turn?: number } = {}): Step[] {
  const going = s.busy || s.state === "working";
  const last = new Map(steps.map((st) => [st.turn, st]));
  const flat = (t: string | null | undefined) => String(t || "").replace(/\s+/g, " ").trim();
  const replies = s.messages.filter((m) => m.from !== "human" && m.text).map((m) => ({ at: m.at, text: flat(m.text) }));
  return steps.filter((st) => {
    if (st.kind !== "say" || (last.get(st.turn) === st && (st.turn < turn || !going))) return false;
    const text = flat(st.text).replace(/…$/, "");
    return !replies.some((r) => r.at >= st.at && r.text.includes(text));
  });
}
// One of those, as its agent's: its words, without its name. Right under something else of the agent's, it goes
// on from it, without the avatar.
export function SayBubble({ st, s, more }: { st: Step; s: Thread | ThreadDetail; more?: boolean }) {
  const t = s as Thread;
  return (
    <div className={`cmt cmt-agent cmt-say${more ? " is-more" : ""}`}>
      <Avatar agent={s.agent} size="av--sm" />
      <div className="cmt-wide">
        <div className="cmt-bub">
          <div className="md">
            <Markdown text={st.text || ""} peek={peekOf(t)} pics={postPics(t)} from={s.id} />
          </div>
        </div>
        <div className="cmt-meta">
          <span>{clock(st.at)}</span>
        </div>
      </div>
    </div>
  );
}

// What its page's Thinking, Diffs and Raw output switches say, kept in this browser for every thread
// (agentbook.thinking, agentbook.diffs, agentbook.raw, "1" or "0" as the old page kept them): Thinking and Diffs on
// unless turned off, Raw output off unless on.
export function useThinking(): [boolean, (on: boolean) => void] {
  const [v, set] = usePref<string>("thinking", "1");
  return [v !== "0", (on) => set(on ? "1" : "0")];
}
export function useDiffsShown(): [boolean, (on: boolean) => void] {
  const [v, set] = usePref<string>("diffs", "1");
  return [v !== "0", (on) => set(on ? "1" : "0")];
}
// A step that changed files: an edit, a command that did, a subagent that did. A failed one changed nothing.
const changedFiles = (st: Step) => st.kind !== "say" && !st.error && !!st.files?.length && !!st.at;
export function useRaw(): [boolean, (on: boolean) => void] {
  const [v, set] = usePref<string>("raw", "0");
  return [v === "1", (on) => set(on ? "1" : "0")];
}

interface Item {
  at: string;
  agent: boolean;
  said?: boolean;
  open?: boolean;
  m?: Message;
  i?: number;
  say?: Step;
  q?: Question;
  subs?: Sub[];
  edits?: Step[];
}

// Thinking, Diffs and Raw output, over its conversation (on its page, at the end of its actions' row; ConvoOpts).
// Thinking shows or hides what its agent said while it worked, here and in its steps, on every thread; off, it says
// how many it hides. Only on a thread whose agent said anything while it worked. Diffs, beside it, shows or hides each
// edit its agent made, with its diff, where it made it; off, it says how many it hides. Only on a thread whose agent
// changed files. Raw output shows its agent's replies as it wrote them, instead of what agentbook draws for them (their
// verdict, checks, cards, drafts, charts, suggested replies). Only on a thread with a reply that has any. All three kept
// in this browser.
export function ConvoOpts({ s, steps, turn = 0 }: { s: ThreadDetail; steps: Step[]; turn?: number }) {
  const [thinking, setThinking] = useThinking();
  const [diffs, setDiffs] = useDiffsShown();
  const [raw, setRaw] = useRaw();
  const workNotes = saidWhileWorking(s, { steps, turn });
  const thinkSw = steps.some((st) => st.kind === "say") ? (
    <label className="switch switch--sm" title="What its agent said while it worked, between your message and its reply, here and in its steps. Kept in this browser, for every thread.">
      <input type="checkbox" role="switch" data-thinking checked={thinking} onChange={(e) => setThinking(e.currentTarget.checked)} />
      <span className="track" aria-hidden="true" />
      <span>
        Thinking{!thinking && workNotes.length ? <small>{workNotes.length} hidden</small> : null}
      </span>
    </label>
  ) : null;
  const edits = steps.filter(changedFiles);
  const diffSw = edits.length ? (
    <label className="switch switch--sm" title="Each edit its agent made, with its diff, where it made it. Kept in this browser, for every thread.">
      <input type="checkbox" role="switch" data-diffs checked={diffs} onChange={(e) => setDiffs(e.currentTarget.checked)} />
      <span className="track" aria-hidden="true" />
      <span>
        Diffs{!diffs ? <small>{edits.length} hidden</small> : null}
      </span>
    </label>
  ) : null;
  const rawSw = s.messages.some(hasShape) ? (
    <label className="switch switch--sm" title="Its agent's replies as it wrote them, instead of their verdict, checks, cards and suggested replies. Kept in this browser, for every thread.">
      <input type="checkbox" role="switch" data-raw checked={raw} onChange={(e) => setRaw(e.currentTarget.checked)} />
      <span className="track" aria-hidden="true" />
      <span>Raw output</span>
    </label>
  ) : null;
  if (!thinkSw && !diffSw && !rawSw) return null;
  return (
    <div className="convo-opts">
      {thinkSw}
      {diffSw}
      {rawSw}
    </div>
  );
}

// The conversation: `s` with its messages (those queued left out), `steps` its steps (all of them, Thinking or not)
// and `turn` the turn they're of, `qs` its questions and its guests'. `canWrite`: its lines of diffs take comments.
// `opts`: its switches over it (ConvoOpts); off where they go elsewhere, as on its page, in its actions' row.
export function Convo({ s, detail, steps, turn = 0, qs, canWrite, opts = true }: { s: ThreadDetail; detail: ThreadDetail; steps: Step[]; turn?: number; qs: Question[]; canWrite?: boolean; opts?: boolean }) {
  const [thinking] = useThinking();
  const [diffs] = useDiffsShown();
  const [raw] = useRaw();
  const all = useThreadUi((u) => u.convoAll);
  const q = useChrome((c) => c.q);
  const t = s as unknown as Thread;
  const workNotes = saidWhileWorking(s, { steps, turn });
  const edits = steps.filter(changedFiles);
  // Its subthreads, where each started: a card each (what you sent on the side has its own, under it; a guest's is
  // under what you first wrote to it, its words in the conversation already). Those started together, one block.
  const subs = useSubs(t);
  const ids = new Set(s.messages.map((m) => m.id));
  const marked = subs.filter((x) => hasCard(x) && !(x.kind === "side" && x.from && ids.has(x.from)));
  const placed = (x: Sub) => (x.kind === "guest" && s.messages.find((m) => m.guest === x.thread.id && m.from === "human")?.at) || x.started;
  // What you sent on the side whose subthread is still going: its card is under it.
  const going = new Set(subs.filter((x) => x.kind === "side" && runs(x) && x.from).map((x) => x.from));
  // Its agent's pictures in its replies (msg-pics.ts).
  const said = foldPics(s.messages, knownFiles(s, s.files));
  const convo = [
    ...said.map((m, i): Item => ({ at: m.at, agent: m.from !== "human", said: true, m, i })),
    ...(thinking ? workNotes : []).map((st): Item => ({ at: st.at, agent: true, say: st })),
    ...qs.map((x): Item => ({ at: askSpot(x, s.messages), agent: true, open: !x.answered, q: x })),
    ...marked.map((x): Item => ({ at: placed(x), agent: true, subs: [x] })),
    ...(diffs ? edits : []).map((st): Item => ({ at: st.at, agent: true, edits: [st] })),
  ]
    .sort((a, b) => a.at.localeCompare(b.at))
    // Subthreads its agent started one after another share a line (a guest's is its own), and edits made one after
    // another a bubble.
    .reduce<Item[]>((list, c) => {
      const prev = list.at(-1);
      if (c.subs && prev?.subs && c.subs[0].kind !== "guest" && prev.subs[0].kind !== "guest") prev.subs.push(...c.subs);
      else if (c.edits && prev?.edits) prev.edits.push(...c.edits);
      else list.push(c);
      return list;
    }, []);
  // Collapsed as on the feed: its last three messages under "View all N messages", with what's still waiting wherever
  // it is: a question still open, a subthread still going (its card, which the Subthreads dock leaves to it). Whole
  // while you search, so what you searched for shows.
  const cut = all || q || said.length <= 3 ? 0 : convo.indexOf(convo.filter((c) => c.said).at(-3));
  const shown = cut ? convo.filter((c, i) => i >= cut || c.open || c.m?.failed || c.subs?.some(runs) || (c.m && going.has(c.m.id))) : convo;
  const more = cut ? (
    <button className="more-c" type="button" data-convo-all onClick={() => setThreadUi({ convoAll: true })}>
      View all {s.messages.length + (detail.earlier || 0)} messages
    </button>
  ) : detail.older ? (
    <button className="more-c" type="button" data-older onClick={() => loadOlder()}>
      Show earlier messages
    </button>
  ) : null;
  const last = said.length - 1;
  return (
    <>
      {opts && <ConvoOpts s={s} steps={steps} turn={turn} />}
      <div className="comments" id="convo">
        {more}
        {shown.length ? (
          shown.map((c, i) => {
            const after = shown[i - 1]?.agent;
            if (c.subs) return <SubMarks key={`sub:${c.subs[0].id}`} parent={t} list={c.subs} more={after} at={c.at} />;
            if (c.say) return <SayBubble key={`say:${c.say.id}`} st={c.say} s={s} more={after} />;
            if (c.edits) return <EditsBubble key={`ed:${c.edits[0].id}`} list={c.edits} s={s} more={after} canWrite={canWrite} />;
            if (c.q) return c.q.answered ? <Answered key={`q:${c.q.id}`} q={c.q} s={askerOf(c.q, t)} /> : (
                <InConvo key={`q:${c.q.id}`} thread={askerOf(c.q, t)}>
                  <AskBlock q={c.q} />
                </InConvo>
              );
            return <Bubble key={c.m.id} m={c.m} s={s} last={c.i === last} quick={c.i === last} raw={raw} frames />;
          })
        ) : (
          <p className="muted">{s.rt?.syncing ? `Copying its conversation from ${s.rt.name}…` : "No messages yet."}</p>
        )}
      </div>
    </>
  );
}
