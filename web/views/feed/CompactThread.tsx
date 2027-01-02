// A thread in a compact feed (agentbook.feedView "compact"; mocked in mockups/compact-asks): its row, and when it needs
// you, what it needs in a yellow box under it, answered there without opening the thread. The box says it, so the row
// has no Needs you; one that's idle, as most are, has no status. After who and where, the row has the tasks, page and
// group the thread is on (PutChips); only the open thread changes them. What fits is lib/row-ask.ts's to say. A question
// that doesn't is in the box as the thread itself has it (AskBlock), until you press Show less; the reply that asks
// opens there with Read reply, with the box to write to it. An expired login, a usage limit and a prompt in a terminal are
// the thread's own boxes too (WaitingElsewhere). One whose subthread needs you has that one's.
import { useCallback, useEffect, useRef, useState } from "react";
import { threadName } from "../../lib/agents.ts";
import { pickFile, upload } from "../../lib/api.ts";
import { exchangeOf } from "../../lib/chat.ts";
import { NARROW, useMedia } from "../../lib/chrome.ts";
import { clock } from "../../lib/format.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { openOn, shutOver, threadHref, useRoute } from "../../lib/route.ts";
import { rowAsk, rowReply, startOf } from "../../lib/row-ask.ts";
import { getApp, useApp } from "../../lib/store.ts";
import { statusSubOf } from "../../lib/sub-status.ts";
import { needsYouIn } from "../../lib/subs.ts";
import type { Message, Question, Thread } from "../../lib/types.ts";
import { ASKING_WORDS } from "../../components/bar/bell.ts";
import { RunAsk, RunFailed } from "../../components/pipelines/control.tsx";
import { isRun } from "../../components/pipelines/RunRow.tsx";
import { AnswerBox, AskBlock, choicesOf, Detail, skippable, threadQs, useAnswering, useCovers, usesOf, WaitingElsewhere, waitsElsewhere } from "../../components/post/Ask.tsx";
import { AskPage } from "../../components/post/AskPage.tsx";
import { seen } from "../../components/post/util.tsx";
import { DismissAsk } from "../../components/thread/DismissAsk.tsx";
import { Coded } from "../../components/thread/Plain.tsx";
import { ReplyBox } from "../../components/thread/ReplyBox.tsx";
import type { SaidMsg } from "../../components/thread/types.ts";
import { ThreadRow } from "../../components/ThreadRow.tsx";
import { BoardThread } from "./BoardThread.tsx";
import { InboxReplyBody } from "./InboxDeck.tsx";

const NONE: Question[] = [];

export function CompactThread({ thread: s }: { thread: Thread }) {
  const all = useApp((st) => st.data?.questions) || NONE;
  const sub = useApp((st) => {
    const x = s.mine === false ? null : statusSubOf(s, st);
    return x && needsYouIn(x) ? (x as Thread) : null;
  });
  // Its own questions come with its record; a subthread's are the page's.
  const own = (s as Thread & { questions?: Question[] }).questions;
  const qs = threadQs(s, Array.isArray(own) ? own : all).filter((q) => !q.answered);
  const asks = qs.length || !sub ? qs : all.filter((q) => q.post === sub.id && !q.answered);
  const t = s.effective === "needs" ? s : sub;
  let box: React.ReactNode = null;
  if (asks[0]?.fields && asks[0].post === s.id && isRun(s)) box = <RunAsk key={asks[0].id} s={s} q={asks[0]} href={threadHref(s.id)} />;
  else if (asks.length) box = <QuestionBox key={asks[0].id} q={asks[0]} more={asks.length - 1} on={s} sub={sub} />;
  else if (!t || t.mine === false) box = null;
  else if (isRun(t)) box = t.pipeline.status === "failed" ? <RunFailed s={t} card /> : null;
  else if (waitsElsewhere(t)) box = <WaitingElsewhere thread={t} />;
  else if (seen(t).asking) box = <AskingBox key={seen(t).asking.at} t={t} on={s} />;
  return (
    <>
      <ThreadRow thread={s} boxed={!!box} idle={false} on />
      {box && (
        <div className="row-box" data-row-ask={s.id}>
          {box}
        </div>
      )}
    </>
  );
}

// The thread a row opened over the list, on a phone (&open=<thread>, route.ts openOver): the one a board's card opens, in
// a sheet. Shut, it's gone at once, before the address says so (`shut`), and a second tap takes nothing more back
// (`going`).
export function CompactOpen() {
  const asked = openOn(useRoute());
  const narrow = useMedia(NARROW);
  const [shut, setShut] = useState("");
  const going = useRef("");
  useEffect(() => {
    if (!asked) setShut((going.current = ""));
  }, [asked]);
  const close = useCallback(() => {
    const id = openOn(getApp().route);
    if (!id || going.current === id) return;
    setShut((going.current = id));
    shutOver();
  }, []);
  return asked && asked !== shut ? <BoardThread id={asked} close={close} sheet={narrow} /> : null;
}

// Who asks, when it isn't the row's own agent.
const Asker = ({ t }: { t: Pick<Thread, "agent" | "label"> }) => <b>{threadName(t as Thread)}</b>;

// Under what's open in the box: back to its couple of lines.
const Less = ({ shut }: { shut: () => void }) => (
  <button className="row-box-less" type="button" onClick={shut}>
    Show less
  </button>
);

function QuestionBox({ q, more, on, sub }: { q: Question; more: number; on: Thread; sub: Thread | null }) {
  const choices = choicesOf(q);
  const a = rowAsk(q, choices);
  // One with nothing to answer it with on the row starts open: its answers are there.
  const [open, setOpen] = useState(!a.how);
  const [sending, send] = useAnswering(q.id);
  const covers = useCovers(q);
  const by = q.post === on.id ? null : (on.guests || []).find((g) => g.id === q.post) || (sub?.id === q.post ? sub : null);
  const after =
    more > 0 ? (
      <a className="muted" href={threadHref(on.id)}>
        {more} more after this
      </a>
    ) : null;
  if (open)
    return (
      <>
        <AskBlock q={q} by={by ? threadName(by as Thread) : undefined} />
        <div className="row-box-foot">
          {after}
          <Less shut={() => setOpen(false)} />
        </div>
      </>
    );
  const first = Math.max(0, choices.findIndex((c) => c.value === q.default));
  const uses = usesOf(q);
  return (
    <div className={`ask ask--row${sending ? " is-sending" : ""}`} data-ask={q.id}>
      <div className="ask-row-q">
        {uses ? (
          <>
            {by ? <Asker t={by} /> : null}
            {by ? " wants" : "Wants"} to use {uses}
          </>
        ) : (
          <>
            {by ? <Asker t={by} /> : null}
            {by ? " asks: " : null}
            <Coded text={plainMentions(q.title)} />
          </>
        )}
        {q.mcp ? (
          <>
            {" "}
            <code>{q.mcp.tool}</code>
          </>
        ) : q.preview && (a.how || q.kind === "permission") ? (
          <>
            {" "}
            <code>{a.how ? q.preview.trim() : startOf(q.preview)}</code>
          </>
        ) : null}{" "}
        {q.web ? <AskPage page={q.web} /> : null}
        {a.how ? <Detail q={q} /> : null}
      </div>
      <div className="ask-row-acts">
        {a.how === "buttons"
          ? choices.map((c, i) => (
              <button key={c.value} className={`btn btn--sm${i === first ? " btn--dark" : ""}`} type="button" title={c.detail || undefined} onClick={() => send({ value: c.value })}>
                <Coded text={c.label} />
              </button>
            ))
          : null}
        {a.how === "file" ? (
          <button className="btn btn--sm btn--dark" type="button" onClick={() => pickFile((file) => upload(file, { question: q.id }))}>
            Choose a file
          </button>
        ) : null}
        {a.how && covers ? <span className="muted">{covers}</span> : null}
        {a.open ? (
          <button className={`btn btn--sm${a.how ? "" : " btn--dark"}`} type="button" onClick={() => setOpen(true)}>
            {a.open}
          </button>
        ) : null}
        {skippable(q) ? (
          <button className="btn btn--sm" type="button" onClick={() => send({ skip: true })}>
            Skip
          </button>
        ) : null}
        {a.how && q.default && q.until ? (
          <span className="muted">
            Goes with {q.default} at {clock(q.until)}
          </span>
        ) : null}
        {after}
      </div>
      {a.how === "text" ? <AnswerBox q={q} /> : null}
    </div>
  );
}

// One whose last turn ended asking you something in its reply, or blocked: the line it left, and what opens the reply,
// where what there is to pick is, or the box to write to it. A subthread's reply isn't in the row's record, so that
// one opens its thread.
function AskingBox({ t, on }: { t: Thread; on: Thread }) {
  const [open, setOpen] = useState<"" | "read" | "reply">("");
  const a = seen(t).asking;
  const m = t === on ? (exchangeOf(t).reply as SaidMsg | null) : null;
  useEffect(() => {
    if (open === "reply") document.querySelector<HTMLElement>(`[data-row-ask="${CSS.escape(on.id)}"] [data-draft]`)?.focus();
  }, [open, on.id]);
  const read = open === "read" && !!m;
  const box = (
    <div className="ask ask--row">
      {/* Opened, the reply says its line itself. */}
      {read && m.shape?.verdict?.line ? null : (
        <p className="ask-row-q">
          {t === on ? null : (
            <>
              <Asker t={t} />{" "}
            </>
          )}
          {a.kind === "blocked" && a.line ? "Blocked: " : null}
          {a.line ? plainMentions(a.line) : t === on ? (ASKING_WORDS[a.kind] || "needs you").replace(/^./, (c) => c.toUpperCase()) : ASKING_WORDS[a.kind] || "needs you"}{" "}
          {m?.shape?.web ? <AskPage page={m.shape.web} /> : null}
        </p>
      )}
      {read ? (
        <div className="ask-row-more">
          <InboxReplyBody m={m as Message} s={t} back={false} />
        </div>
      ) : (
        <div className="ask-row-acts">
          {m ? (
            <button className="btn btn--sm btn--dark" type="button" onClick={() => setOpen("read")}>
              {rowReply(m.shape)}
            </button>
          ) : null}
          {t !== on ? (
            <a className="btn btn--sm btn--dark" href={threadHref(t.id)}>
              Open it
            </a>
          ) : open ? null : (
            <button className={`btn btn--sm${m ? "" : " btn--dark"}`} type="button" onClick={() => setOpen("reply")}>
              Reply
            </button>
          )}
          <DismissAsk s={t} className="btn btn--sm" />
        </div>
      )}
      {open ? (
        <div className="ask-row-more">
          <ReplyBox s={t} />
        </div>
      ) : null}
    </div>
  );
  return (
    <>
      {box}
      {open ? <Less shut={() => setOpen("")} /> : null}
    </>
  );
}
