// How a turn went, on its reply: what its agent said of the turn
// with ab_verdict, ab_checks and ab_suggest, kept on the reply that ends it (m.shape): the verdict, a chip and a line;
// what it made for you; what failed or it didn't check; and the replies it suggests, as buttons under it, or as lines of
// its card when it has one (NextCard).
import { useLayoutEffect, useMemo } from "react";
import type { MouseEvent, ReactNode } from "react";
import { codeBlockCount } from "../../lib/commands.ts";
import { firstLine, plural, webUrl } from "../../lib/format.ts";
import { postPics } from "../../lib/markdown.ts";
import { useApp } from "../../lib/store.ts";
import { canEdit } from "../../lib/may.ts";
import type { FileRecord, Message, TaskRow, Thread, ThreadDetail } from "../../lib/types.ts";
import { openPeek } from "../../lib/viewer.ts";
import type { Attachment as AttachmentRec, PostPr, ShapeCheck, TurnShape } from "../../../plugin/shared/types.ts";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import type { MdRun } from "../Markdown.tsx";
import { WChart } from "../pages/widgets.tsx";
import { Hl } from "../post/util.tsx";
import { tickTask } from "../tasks/tasks.ts";
import { Diagram } from "../visual/Diagram.tsx";
import { peekOf } from "./Bubble.tsx";
import { DismissAsk } from "./DismissAsk.tsx";
import { fileData, isPicFile, openOnClick } from "./FileChip.tsx";
import { linked } from "./Plain.tsx";
import { Attachment } from "./Results.tsx";
import { foldLabel, splitReply } from "./reply-split.ts";
import { hasNextCard, planReplyChoices } from "./reply-choices.ts";
import { CasesBlock, ClipBlock, FlowBlock, MoveBlock, NextCard, PartsBlock, WordingBlock } from "./reply-shapes.tsx";
import { AheadLine, CardsBlock, ChoicesBar, CompareBlock, DraftCard, GoBtn, HandoverCard, SlotsBlock, whenText } from "./reply-made.tsx";
import type { ReplyCx } from "./reply-made.tsx";
import { markQuickSent, pickTodo, quickSentNow, toggleMsgOpen, toggleOpenKey, useMsgOpen, useQuickSent, useReply, useReplyPicks } from "./reply-state.ts";
import { sayToThread } from "./send.ts";
import { threadLabelled } from "../../lib/agents.ts";

export const VERDICT_WORD: Record<string, string> = { done: "Done", found: "Found it", needs_you: "Needs you", partly: "Partly", blocked: "Blocked", nothing: "Nothing found" };
export const hasShape = (m: Message) => m.from !== "human" && !!m.shape && Object.keys(m.shape).length > 0;
// How many lines a text takes, a long line counting as the lines it wraps to.
export const linesOf = (text: string) =>
  String(text || "")
    .split("\n")
    .reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 90)), 0);

/* ---------- what the turn made, from the thread's own data ---------- */

// The messages of a thread as the page has them, for what happened in a reply's turn: its page's, or the ones its
// record carries; none for a card that has only its latest.
function useMsgs(s: Thread): Message[] | null {
  const detail = useApp((st) => (st.open?.detail?.id === s.id && Array.isArray(st.open.detail.messages) ? st.open.detail.messages : null));
  return detail || (Array.isArray(s.messages) ? s.messages : null);
}
// A reply's turn, as a span of time: from the message before it that started or ended one (yours, or its agent's
// reply with a shape) to a little after it (its Changes line lands as the turn ends), and never past the next such.
function turnOf(s: Thread, m: Message | null | undefined, list: Message[] | null): { from: string; to: string } | null {
  if (!list || !m?.at) return null;
  const i = list.findIndex((x) => x.id === m.id);
  const before = i < 0 ? list.filter((x) => x.at < m.at) : list.slice(0, i);
  const prev = before.findLast((x) => x.from === "human" || hasShape(x));
  const next = (i < 0 ? list.filter((x) => x.at > m.at) : list.slice(i + 1)).find((x) => x.from === "human" || hasShape(x));
  const slack = new Date(Date.parse(m.at) + 120000).toISOString();
  return { from: prev?.at || s.started || "", to: next && next.at < slack ? next.at : slack };
}
const within = (at: string | null | undefined, t: { from: string; to: string }) => !!at && at > t.from && at <= t.to;
const prsOf = (s: Thread): PostPr[] => Object.values(s.prs || {}).filter((p) => p && typeof p.url === "string" && p.url && !p.off);
const NO_TODOS: TaskRow[] = [];

const ATT_ICON: Record<string, IconName> = { note: "note", table: "grid", metric: "gauge", chart: "bars", diagram: "path", link: "link" };

// What the turn made, as chips under the line, from what the thread already has (A): its
// Changes line (opening that turn's diffs; one file, in the viewer, as it is now, its diff a button away), the pull
// requests it opened (on GitHub), what it attached or changed of what it keeps in view (ab_attach: opened under the
// row, where the reply that says "attached to the thread" is read; a link, where it goes), and the files it sent (in
// the viewer), but for pictures, which its conversation shows as themselves, and those on the reply already
// (msg-pics.ts). Nothing the agent writes: agentbook's data, matched to the turn by time.
function ThingsRow({ s, t, m }: { s: Thread; t: { from: string; to: string } | null; m: Message }) {
  const mid = m.id;
  const on = new Set((m.files || []).map((f) => f.id));
  const files = useApp((st) => (st.open?.detail?.id === s.id ? (st.open.detail as ThreadDetail).files : null)) || s.last_files || [];
  const opened = useReply((st) => st.open);
  if (!t) return null;
  const atts = Object.values(s.attachments || {}).filter((a) => a?.key && within(a.updated || a.created, t));
  const attKey = (a: AttachmentRec) => `${mid}:att:${a.key}`;
  const chips: React.ReactNode[] = [];
  for (const u of (s.updates || []).filter((u) => u.changes && within(u.at, t))) {
    const href = `#/threads/${encodeURIComponent(s.id)}?changes=${u.changes.turn}&at=${encodeURIComponent(u.at)}`;
    const one = u.changes.files === 1 && u.changes.tiles?.length === 1 && peekOf(s) ? u.changes.tiles[0].path : null;
    const peek = (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      openPeek(s.id, one, "", null, href);
    };
    chips.push(
      <a className="chip rc-thing" href={href} key={`u${u.at}`} title={one ? `Open ${one}` : u.changes.files === 1 ? u.text : "Changes this turn"} onClick={one ? peek : undefined}>
        <Icon name="diff" />
        {/* one file's line names its whole path; its name is enough here, the path in the title */}
        <span>{u.text.replace(/^Changed /, "").replace(/^[^,]*\//, "")}</span>
      </a>,
    );
  }
  for (const p of prsOf(s).filter((p) => within(p.at, t)))
    chips.push(
      <a className="chip rc-thing" href={p.url} target="_blank" rel="noopener" key={`p${p.url}`} title={p.gh?.title || p.url}>
        <Icon name="pr" />#{p.number || ""}
        {p.gh?.state && <small>{p.gh.state}</small>}
      </a>,
    );
  for (const a of atts) {
    const title = a.title || String(a.data?.title || "") || a.key;
    const url = a.type === "link" ? webUrl(String(a.data?.url || "")) : "";
    chips.push(
      url ? (
        <a className="chip rc-thing" href={url} target="_blank" rel="noopener" key={`a${a.key}`} title={url}>
          <Icon name="link" />
          <span>{title}</span>
        </a>
      ) : (
        <button className="chip rc-thing" type="button" key={`a${a.key}`} data-att={a.key} aria-expanded={opened.has(attKey(a))} title={opened.has(attKey(a)) ? "Close it" : "Open what it attached"} onClick={() => toggleOpenKey(attKey(a))}>
          <Icon name={ATT_ICON[a.type] || "clip"} />
          <span>{title}</span>
        </button>
      ),
    );
  }
  for (const f of (Array.isArray(files) ? files : []) as FileRecord[])
    if (f.from !== "human" && !f.embedded && !(isPicFile(f) && !f.draft) && !on.has(f.id) && within(f.at, t))
      chips.push(
        <a className="chip rc-thing" href={`/api/files/${f.id}`} target="_blank" rel="noopener" key={`f${f.id}`} {...fileData(f)} onClick={openOnClick}>
          <Icon name="file" />
          <span>{f.title || f.name}</span>
        </a>,
      );
  if (!chips.length) return null;
  const shown = atts.filter((a) => opened.has(attKey(a)));
  return (
    <>
      <div className="rc-things">{chips.slice(0, 8)}</div>
      {shown.map((a) => (
        <Attachment key={a.key} a={a} s={s} />
      ))}
    </>
  );
}

// A to-do's tick box: a button for its owner, only a mark for anyone else.
function Tick({ t }: { t: TaskRow }) {
  const now = t.done ? "Done" : "Not done";
  if (!canEdit(t))
    return (
      <span className="tick-box is-fixed" aria-label={now}>
        {t.done ? "✓" : ""}
      </span>
    );
  const act = t.done ? "Not done" : "Done";
  return (
    <button className="tick-box" type="button" aria-label={act} title={act} onClick={() => tickTask(t, !t.done)}>
      {t.done ? "✓" : ""}
    </button>
  );
}
// Yours: the to-dos its agent left you this turn (ab_todo), each with its tick and the answers it offers as buttons
// (on the thread's latest reply). When the reply has more than one decision (several to-dos, or a to-do alongside
// drafts, cards, slots or picture options), clicking only picks and the reply's confirmation bar sends every pick in
// one message.
export function YoursBlock({ cx, yours, footer }: { cx: ReplyCx; yours: TaskRow[]; footer?: ReactNode }) {
  const { s, m, act } = cx;
  const chosen = useReplyPicks(m.id).todos;
  if (!yours.length) return null;
  const open = yours.filter((x) => !x.done).length;
  const key = (x: TaskRow) => `todo:${x.id}`;
  const answers = (x: TaskRow) =>
    cx.gone(key(x)) ? (
      <AheadLine what={`Told ${threadLabelled(s) || "it"}`} />
    ) : cx.batch ? (
      x.answers.map((a, k) => (
        <button className={`btn ${chosen[x.id] === k ? "btn--dark" : "btn--line"} btn--sm`} type="button" aria-pressed={chosen[x.id] === k} key={k} onClick={() => pickTodo(m.id, x.id, k)}>
          {chosen[x.id] === k && <Icon name="check" />}
          {a.label}
        </button>
      ))
    ) : (
      x.answers.map((a, k) => <GoBtn key={k} cx={cx} k={key(x)} label={a.label} says={a.says || a.label} dark={k === 0} />)
    );
  return (
    <div className="rc-led">
      <div className="yours">
        <h4>
          Yours <small>{open || "all done"}</small>
        </h4>
        <ul>
          {yours.map((x) => (
            <li className={x.done ? "is-done" : undefined} key={x.id}>
              <Tick t={x} />
              <span className="rc-t">
                {linked(x.text)}
                {x.note && <small>{linked(firstLine(x.note))}</small>}
              </span>
              {!x.done && act && x.answers?.length > 0 && <span className="rc-ans">{answers(x)}</span>}
            </li>
          ))}
        </ul>
        {footer}
      </div>
    </div>
  );
}

// Only what could still be wrong, last and small (D): what failed in red, in view; what it
// didn't check as one grey line that opens to the rows. What passed isn't shown, though an older plugin still sends
// it: green ✓ pills were noise, and a Didn't check box hid what was in it. A row with a `do` (what to send to have it
// check that) gets a button, on the thread's latest reply.
export function ChecksBlock({ cx, checks }: { cx: ReplyCx; checks: ShapeCheck[] }) {
  const failed = checks.filter((c) => c.status === "failed");
  const un = checks.filter((c) => c.status === "not_checked");
  if (!failed.length && !un.length) return null;
  const btn = (c: ShapeCheck, k: string) => (c.do && cx.act ? <GoBtn cx={cx} k={`chk:${k}`} label="Check it" says={c.do} dark={false} /> : null);
  const row = (c: ShapeCheck) => (
    <span>
      <b>{c.label}</b>
      {c.detail && (
        <>
          {" "}
          <small>{linked(c.detail)}</small>
        </>
      )}
    </span>
  );
  const k = `chk:${cx.m.id}`;
  const open = cx.open(k);
  return (
    <div className="rc-chk">
      {failed.map((c, i) => (
        <div className="rc-fail" key={i}>
          <b>Failed</b>
          {row(c)}
          {btn(c, `f${i}`)}
        </div>
      ))}
      {un.length > 0 && (
        <>
          <button className={`rc-unchk${open ? " is-open" : ""}`} type="button" aria-expanded={open} onClick={() => toggleOpenKey(k)}>
            <Icon name="down" />
            <span>
              {un.length === 1 ? "1 thing unchecked" : `${un.length} things unchecked`}: {un.map((c) => c.label).join(", ")}
            </span>
          </button>
          {open && (
            <ul className="rc-unchk-l">
              {un.map((c, i) => (
                <li key={i}>
                  {row(c)}
                  {btn(c, `u${i}`)}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

// The path the turn took (ab_path): its stages, the dead ends branching off with why, and the minutes each took.
export function PathBlock({ path }: { path: TurnShape["path"] }) {
  const st = path.stages;
  const total = st.reduce((n, x) => n + (x.minutes || 0), 0);
  const dead = st.filter((x) => x.dead).reduce((n, x) => n + (x.minutes || 0), 0);
  return (
    <div className="rs-block">
      <p className="rs-block-h">
        <Icon name="path" />
        The path it took
      </p>
      {total > 0 && (
        <>
          <div className="rs-spent">
            {st.map((x, i) => (
              <i className={x.dead ? "d" : "k"} key={i} style={{ width: `${((x.minutes || 0) / total) * 100}%` }} title={`${x.text}: ${x.minutes || 0} min`} />
            ))}
          </div>
          <p className="rs-spent-t">
            <span>
              <b>{total} min</b> in all
            </span>
            {dead > 0 && (
              <span>
                <b>{dead} min</b> on {plural(st.filter((x) => x.dead).length, "dead end")}
              </span>
            )}
          </p>
        </>
      )}
      <ol className="rs-path">
        {st.map((x, i) => (
          <li className={`rs-st${x.dead ? " is-dead" : ""}`} key={i}>
            <span className="rail">
              {x.dead && (
                <>
                  <i className="twig" />
                  <i className="x">✗</i>
                </>
              )}
            </span>
            <span className="t">
              {x.text}
              {x.dead && <small>{x.dead}</small>}
            </span>
            <time>{x.minutes != null ? `${x.minutes} min` : ""}</time>
          </li>
        ))}
      </ol>
    </div>
  );
}

// What it read for you, the passages that matter (ab_highlight with a source): each with its words marked, where it
// is, and a note on why.
export function ExcerptsBlock({ ex }: { ex: TurnShape["excerpts"] }) {
  const passage = (it: (typeof ex.items)[number]) => {
    const at = it.mark ? it.text.indexOf(it.mark) : -1;
    if (!it.mark) return <mark className="rs-mark">{it.text}</mark>;
    if (at < 0) return it.text;
    return (
      <>
        {it.text.slice(0, at)}
        <mark className="rs-mark">{it.mark}</mark>
        {it.text.slice(at + it.mark.length)}
      </>
    );
  };
  return (
    <div className="rs-ex">
      <p className="rs-kind">
        <Icon name="file" />
        {/^https:\/\//.test(ex.source) ? (
          <a href={ex.source} target="_blank" rel="noopener">
            {ex.title}
          </a>
        ) : (
          <span title={ex.source}>{ex.title}</span>
        )}
      </p>
      {ex.items.map((it, i) => (
        <div className="rs-clause" key={i}>
          <div>
            {it.where && <span className="pg">{it.where}</span>}
            <q>{passage(it)}</q>
          </div>
          {(it.note || it.label) && (
            <p className="note">
              {it.label && <b>{it.label}</b>}
              {it.note || ""}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

/* ---------- what ab_highlight marked ---------- */

// What ab_highlight marked in its reply, lit where the drawn reply has it word for word (in one run of its text); one
// it can't find isn't shown. The reply is drawn first; each mark then wraps the first place it's found.
function lightMarks(el: HTMLElement, marks: TurnShape["marks"]) {
  if (el.dataset.rsMarked) return;
  el.dataset.rsMarked = "1";
  for (const mk of marks || []) {
    if (!mk?.text) continue;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      const at = n.data.indexOf(mk.text);
      if (at < 0) continue;
      const hit = n.splitText(at);
      hit.splitText(mk.text.length);
      const mark = document.createElement("mark");
      mark.className = "rs-mark";
      if (mk.note) mark.title = mk.note;
      hit.replaceWith(mark);
      mark.append(hit);
      break;
    }
  }
}
// The class that finds a reply's drawn text again, for its marks.
const markClass = (id: string) => `rs-m-${String(id).replace(/[^\w-]/g, "_")}`;

/* ---------- the reply ---------- */

// What a reply's parts are drawn from, under it (ShapedBody) and in the chat (views/feed/ChatShape.tsx): its shape, what
// its buttons need to know (`cx`), what you've picked of it (`plan`), the to-dos its turn left you and when that was.
export function useShape({ m, s, act, replies = null }: { m: Message | null | undefined; s: Thread; act: boolean; replies?: string[] | null }) {
  const sh: TurnShape = { ...m?.shape, replies: replies || [] };
  const acted = useReply((st) => st.acted);
  const opened = useReply((st) => st.open);
  const picks = useReplyPicks(m?.id || "");
  const todos = useApp((st) => st.data?.todos || NO_TODOS);
  const t = turnOf(s, m, useMsgs(s));
  const yours = t ? todos.filter((x) => x.from === s.id && !x.removed && within(x.at, t)) : [];
  const gone = (key: string) => acted.has(`${m?.id}:${key}`);
  const plan = planReplyChoices(sh, yours, picks, { act, gone, fmtTime: whenText });
  const cx: ReplyCx = { s, m: m as Message, act, batch: plan.batch, gone, open: (key) => opened.has(key) };
  return { sh, cx, plan, yours, t };
}

// A reply's verdict: its chip and its line, and Dismiss while that's what has the thread on Needs you (`at`: the
// reply's).
function VerdictLine({ v, s, at }: { v: NonNullable<TurnShape["verdict"]>; s: Thread; at: string }) {
  return (
    <p className="verdict">
      <span className={`vchip vchip--${v.kind}`}>{VERDICT_WORD[v.kind] || v.kind}</span>
      <b>
        <Hl text={v.line} />
      </b>
      <DismissAsk s={s} at={at} />
    </p>
  );
}
// The newest verdict among a card's messages, kept in view over its folded conversation once the fold hides it in its
// reply (Fold's `pin`).
export function verdictPin(msgs: Message[], s: Thread): { pin: ReactNode; pinOf: string } | null {
  const m = msgs.findLast((x) => hasShape(x) && !!x.shape.verdict);
  if (!m) return null;
  return {
    pin: (
      <div className="md">
        <VerdictLine v={m.shape.verdict} s={s} at={m.at} />
      </div>
    ),
    pinOf: `[data-msg="${CSS.escape(m.id)}"] .verdict`,
  };
}

// A reply with its turn's shape: text first. Its verdict, a chip and a line; then the reply as written (a long one: up
// to its agent's `---` or about 150 words, the rest under "More on Quota, Tests · 90 words"); then only what text can't
// do: the steps only you can do (ab_move), what it made for you (pictures, cards, times, drafts; how something flows,
// its cases, a whole in parts, wording that changed, a clip with cues; a chart, a diagram; with their buttons when
// `act`: it's the thread's latest and it takes a message), how far the work got, what the turn made as chips from the
// thread's own data, the to-dos it left you with their answers, the card of what it decided and what's next (with the
// replies it suggests, `replies`), the path it took and what it read for you, and the checks, last and small. A gist
// from an older plugin isn't drawn: the text is there.
// On a card (`card`) its text isn't folded in it: the card's conversation folds as a whole, to its newest (Fold).
// `files`: those its agent sent in its turn (msg-pics.ts), under its words, first of what its turn made.
export function ShapedBody({ m, s, text, runs, act, replies = null, card = false, files = null }: { m: Message; s: Thread; text: string; runs: MdRun | null; act: boolean; replies?: string[] | null; card?: boolean; files?: ReactNode }) {
  const { sh, cx, plan, yours, t } = useShape({ m, s, act, replies });
  const v = sh.verdict;
  const open = useMsgOpen(m.id);
  const marks = sh.marks?.length ? sh.marks : null;
  const mc = marks ? markClass(m.id) : "";
  const marksKey = marks ? JSON.stringify(marks) : "";
  useLayoutEffect(() => {
    if (!marks) return;
    for (const el of document.querySelectorAll<HTMLElement>(`.${mc}`)) lightMarks(el, marks);
  });
  // Where it folds, if it does (reply-split.ts): at its agent's `---`, or past 220 words, never what the rest leans on.
  const sp = card ? null : splitReply(text);
  const lead = sp?.lead || "";
  const more = sp?.more || "";
  // Where its code blocks run: the first part's from its first block, the rest's from the blocks before it.
  const leadRun = useMemo(() => runs && { ...runs, first: 0 }, [runs?.post, runs?.mid, runs?.play]);
  const moreRun = useMemo(() => runs && { ...runs, first: codeBlockCount(lead) }, [runs?.post, runs?.mid, runs?.play, lead]);
  const head = v ? (
    <div className="md">
      <VerdictLine v={v} s={s} at={m.at} />
    </div>
  ) : null;
  const insideYours = plan.anchor === "todos" && plan.kind === "todos";
  const bar = plan.batch ? <ChoicesBar cx={cx} plan={plan} inside={insideYours ? "todos" : plan.anchor === "next" ? "next" : null} /> : null;
  const after = (
    <>
      {files}
      {sh.move && <MoveBlock cx={cx} mv={sh.move} />}
      {(sh.drafts || []).map((d, i) => (d.kind === "handover" ? <HandoverCard cx={cx} d={d} i={i} key={`h${i}`} /> : <DraftCard cx={cx} d={d} i={i} key={`d${i}`} />))}
      {plan.anchor === "drafts" && bar}
      {sh.cards?.length > 0 && <CardsBlock cx={cx} cards={sh.cards} pick={sh.cardsPick} />}
      {plan.anchor === "cards" && bar}
      {sh.slots && <SlotsBlock cx={cx} sl={sh.slots} />}
      {plan.anchor === "slots" && bar}
      {sh.compare && <CompareBlock cx={cx} c={sh.compare} />}
      {plan.anchor === "compare" && bar}
      {sh.flow && <FlowBlock cx={cx} f={sh.flow} />}
      {sh.cases && <CasesBlock cx={cx} c={sh.cases} />}
      {sh.parts && <PartsBlock cx={cx} p={sh.parts} />}
      {sh.wording && <WordingBlock cx={cx} w={sh.wording} />}
      {sh.clip && <ClipBlock cx={cx} c={sh.clip} />}
      {sh.diagram && (
        <>
          {sh.diagram.title && <p className="rs-cmp-h">{sh.diagram.title}</p>}
          <Diagram dg={sh.diagram} />
        </>
      )}
      {sh.chart && (
        <div className="rs-chart">
          {sh.chart.title && <p className="rs-cmp-h">{sh.chart.title}</p>}
          <WChart d={sh.chart} title={sh.chart.title} />
        </div>
      )}
      <ThingsRow s={s} t={t} m={m} />
      <YoursBlock cx={cx} yours={yours} footer={insideYours ? bar : null} />
      {plan.anchor === "todos" && !insideYours && bar}
      {hasNextCard(sh) && <NextCard cx={cx} calls={v.calls || []} open={v.open || []} replies={sh.replies} bar={plan.anchor === "next" ? bar : null} />}
      {(sh.path || sh.excerpts) && (
        <div className="md">
          {sh.path && <PathBlock path={sh.path} />}
          {sh.excerpts && <ExcerptsBlock ex={sh.excerpts} />}
        </div>
      )}
      {sh.checks?.length > 0 && <ChecksBlock cx={cx} checks={sh.checks} />}
    </>
  );
  if (!text)
    return (
      <>
        {head}
        {after}
      </>
    );
  const first = head ? "" : " is-first";
  // The reply as written, drawn: keyed by its text and its marks, so marks lit in it are never left on other words.
  const drawn = (part: string, run: MdRun | null, cls: string) => <Markdown key={`${part}\n${marksKey}`} text={part} peek={peekOf(s)} pics={postPics(s)} from={s.id} run={run} className={`md md-rest${cls}${mc ? ` ${mc}` : ""}`} />;
  if (!sp)
    return (
      <>
        {head}
        {drawn(text, leadRun, first)}
        {after}
      </>
    );
  // Long: what it leans on open, its details folded under what they're about; what it made stays in view under it.
  return (
    <>
      {head}
      {drawn(lead, leadRun, first)}
      {open && drawn(more, moreRun, "")}
      <button className={`md-fold${open ? " is-open" : ""}`} type="button" aria-expanded={open} onClick={() => toggleMsgOpen(m.id)}>
        {open ? "See less" : foldLabel(sp)}
        <Icon name="down" />
      </button>
      {after}
    </>
  );
}

// The replies it suggests, under it: a click sends one as your message, as the box would (held for after the turn
// while one runs), and what happened to it is said as the box says it.
export function QuickRow({ s, m, picks }: { s: Thread; m: Message; picks: string[] }) {
  const sent = useQuickSent(m.id);
  const send = async (text: string) => {
    if (quickSentNow(m.id)) return;
    markQuickSent(m.id, true);
    const r = await sayToThread(s.id, text, { own: "" });
    if (!r.ok) markQuickSent(m.id, false);
  };
  return (
    <div className="quick-row">
      {picks.map((p, i) => (
        <button className={`quick${i ? "" : " quick--first"}`} type="button" key={i} disabled={sent} onClick={() => send(p)}>
          {p}
        </button>
      ))}
    </div>
  );
}

