// A thread's conversation on its page: its messages, what its agent said while it worked, its questions, each under
// the message it goes with (askSpot), one still open answered right there, and the edits it made, each with its diff.
// A poll asked in it is where it was asked. Then, at the end, a card for each subthread, whenever it started, the one that last had a message last; but one
// that's over stays among the messages, where a subagent ended or a thread of its own was archived (settledAt). What's a subthread's shows in its card,
// not among the thread's own: a guest's words, what you said to it, and its questions; a side thread's messages, the first of them what you sent on the side (under which a line says how its
// start goes, until it's a thread). Over it (on its page, in its actions' row), Thinking, Diffs and Raw output; collapsed to its last three messages unless
// you ask for all of them.
import { usePref } from "../../lib/hooks.ts";
import { clock } from "../../lib/format.ts";
import { postPics } from "../../lib/markdown.ts";
import { useChrome } from "../../lib/chrome.ts";
import { loadOlder } from "../../lib/thread.ts";
import { hasCard, inCards, runs, settledAt, startsOpen, talks } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import type { FPostRow, Message, Question, Step, Thread, ThreadDetail } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import { AskBlock, InConvo, askSpot, askerOf } from "../post/Ask.tsx";
import { PollInConvo } from "../post/Poll.tsx";
import { Bubble, peekOf, pollShown } from "./Bubble.tsx";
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
  poll?: FPostRow;
  edits?: Step[];
  subs?: Sub[];
}
// Subthreads next to each other share a block (a thread of its own's is its own).
const oneBlock = (a: Item, b: Item) => !!a.subs && !!b.subs && !talks(a.subs[0]) && !talks(b.subs[0]);

// Thinking, Diffs and Raw output, over its conversation (on its page, at the end of its actions' row; in the Workbench,
// in its top bar; ConvoOpts): buttons that stay pressed while on, all three on every thread, so the row keeps one shape.
// Thinking shows or hides what its agent said while it worked, here and in its steps, on every thread. Diffs, beside
// it, shows or hides each edit its agent made, with its diff, where it made it. Raw output shows its agent's replies as
// it wrote them, instead of what agentbook draws for them (their verdict, checks, cards, drafts, charts, suggested
// replies). Each greyed out on a thread where it would change nothing: one whose agent said nothing while it worked,
// changed no file, or sent no reply with any of those. All three kept in this browser.
export function ConvoOpts({ s, steps }: { s: ThreadDetail; steps: Step[] }) {
  const [thinking, setThinking] = useThinking();
  const [diffs, setDiffs] = useDiffsShown();
  const [raw, setRaw] = useRaw();
  const said = steps.some((st) => st.kind === "say");
  const edited = steps.some(changedFiles);
  const shaped = s.messages.some(hasShape);
  return (
    <div className="convo-opts">
      <button
        type="button"
        aria-pressed={thinking}
        data-thinking
        disabled={!said}
        title={said ? "What its agent said while it worked, between your message and its reply, here and in its steps. Kept in this browser, for every thread." : "The agent hasn't said anything while it worked."}
        onClick={() => setThinking(!thinking)}
      >
        <Icon name="comment" />
        Thinking
      </button>
      <button
        type="button"
        aria-pressed={diffs}
        data-diffs
        disabled={!edited}
        title={edited ? "Each edit its agent made, with its diff, where it made it. Kept in this browser, for every thread." : "The agent hasn't changed any files."}
        onClick={() => setDiffs(!diffs)}
      >
        <Icon name="diff" />
        Diffs
      </button>
      <button
        type="button"
        aria-pressed={raw}
        data-raw
        disabled={!shaped}
        title={shaped ? "The agent's replies as it wrote them, instead of their verdict, checks, cards and suggested replies. Kept in this browser, for every thread." : "None of its agent's replies has a verdict, checks, cards or suggested replies: they show as it wrote them."}
        onClick={() => setRaw(!raw)}
      >
        <Icon name="code" />
        Raw output
      </button>
    </div>
  );
}

// The conversation: `s` with its messages (those queued left out), `steps` its steps (all of them, Thinking or not)
// and `turn` the turn they're of, `qs` its questions and its guests'. `canWrite`: its lines of diffs take comments.
// `opts`: its buttons over it (ConvoOpts); off where they go elsewhere, as on its page (its actions' row) or in the
// Workbench (its top bar).
export function Convo({ s, detail, steps, turn = 0, qs, canWrite, opts = true }: { s: ThreadDetail; detail: ThreadDetail; steps: Step[]; turn?: number; qs: Question[]; canWrite?: boolean; opts?: boolean }) {
  const [thinking] = useThinking();
  const [diffs] = useDiffsShown();
  const [raw] = useRaw();
  const all = useThreadUi((u) => u.convoAll);
  const q = useChrome((c) => c.q);
  const t = s as unknown as Thread;
  const workNotes = saidWhileWorking(s, { steps, turn });
  const edits = steps.filter(changedFiles);
  // Its subthreads: a card each, with what's its in it, under the conversation, or where it ended or was archived in it.
  // What you sent on the side that isn't a thread yet has a line under it instead (SideMark).
  const subs = useSubs(t);
  const theirs = inCards(subs);
  const own = s.messages.filter((m) => !theirs.has(m.id) && !pollShown(m, s));
  const ids = new Set(own.map((m) => m.id));
  const marked = subs.filter((x) => hasCard(x) && !(x.kind === "side" && !x.thread && x.from && ids.has(x.from)));
  const guests = new Set(subs.filter((x) => x.kind === "guest" && hasCard(x)).map((x) => x.thread?.id));
  const asks = qs.filter((x) => !guests.has(x.post));
  // What you sent on the side whose subthread is still starting: its line is under it.
  const going = new Set(subs.filter((x) => x.kind === "side" && !x.thread && runs(x) && x.from).map((x) => x.from));
  // Those over before the messages read so far show once those are ("Show earlier messages").
  const from = (detail.older && s.messages[0]?.at) || "";
  const ended = marked.filter((x) => settledAt(x) && settledAt(x) >= from);
  // Its agent's pictures in its replies (msg-pics.ts).
  const said = foldPics(own, knownFiles(s, s.files));
  const convo = [
    ...said.map((m, i): Item => ({ at: m.at, agent: m.from !== "human", said: true, m, i })),
    ...(thinking ? workNotes : []).map((st): Item => ({ at: st.at, agent: true, say: st })),
    ...asks.map((x): Item => ({ at: askSpot(x, own), agent: true, open: !x.answered, q: x })),
    // Those older than the messages read so far show once those are.
    ...(s.polls || []).filter((p) => p.created >= from).map((p): Item => ({ at: p.created, agent: !!p.poster.agent, open: !p.poll.closed, poll: p })),
    ...(diffs ? edits : []).map((st): Item => ({ at: st.at, agent: true, edits: [st] })),
    ...ended.map((x): Item => ({ at: settledAt(x), agent: true, subs: [x] })),
  ]
    .sort((a, b) => a.at.localeCompare(b.at))
    // Edits made one after another share a bubble.
    .reduce<Item[]>((list, c) => {
      const prev = list.at(-1);
      if (c.edits && prev?.edits) prev.edits.push(...c.edits);
      else if (prev && oneBlock(prev, c)) prev.subs.push(...c.subs);
      else list.push(c);
      return list;
    }, []);
  // The subthreads under it, the latest to have a message last.
  const under = marked
    .filter((x) => !settledAt(x))
    .map((x): Item => ({ at: x.at || x.started, agent: true, subs: [x] }))
    .sort((a, b) => a.at.localeCompare(b.at))
    .reduce<Item[]>((list, c) => {
      const prev = list.at(-1);
      if (prev && oneBlock(prev, c)) prev.subs.push(...c.subs);
      else list.push(c);
      return list;
    }, []);
  const lastAt = own.at(-1)?.at || "";
  // Collapsed as on the feed: its last three messages under "View all N messages", with what's still waiting wherever
  // it is: a question still open, a side thread still starting. Whole while you search, so what you searched for shows.
  const cut = all || q || said.length <= 3 ? 0 : convo.indexOf(convo.filter((c) => c.said).at(-3));
  const shown = cut ? convo.filter((c, i) => i >= cut || c.open || c.m?.failed || (c.m && going.has(c.m.id))) : convo;
  const more = cut ? (
    <button className="more-c" type="button" data-convo-all onClick={() => setThreadUi({ convoAll: true })}>
      View all {own.length + (detail.earlier || 0)} messages
    </button>
  ) : detail.older ? (
    <button className="more-c" type="button" data-older onClick={() => loadOlder()}>
      Show earlier messages
    </button>
  ) : null;
  const last = said.length - 1;
  const rows = [...shown, ...under];
  return (
    <>
      {opts && <ConvoOpts s={s} steps={steps} />}
      <div className="comments" id="convo">
        {more}
        {rows.length ? (
          rows.map((c, i) => {
            const after = rows[i - 1]?.agent;
            if (c.subs) return <SubMarks key={`sub:${c.subs[0].id}`} parent={t} list={c.subs} more={after} at={c.at} start={startsOpen(c.subs[0], lastAt)} />;
            if (c.say) return <SayBubble key={`say:${c.say.id}`} st={c.say} s={s} more={after} />;
            if (c.edits) return <EditsBubble key={`ed:${c.edits[0].id}`} list={c.edits} s={s} more={after} canWrite={canWrite} />;
            if (c.poll) return <PollInConvo key={`poll:${c.poll.id}`} p={c.poll} />;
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
