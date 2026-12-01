// The Feed as a workbench (agentbook.feedView "workbench"), laid out as Conductor lays out its workspaces: the feed's
// threads in a rail on the left, grouped by workspace (or by how they're going), the one you opened in the middle as
// its conversation with the box to write to it, and on the right what it made: its pull request, its changes with
// their diffs, its results, and About this thread.
// In the rail a thread that needs you comes first, with what it asks under its title; then those working, those
// unread, the rest; those done fold under "N done". The open thread (agentbook.wbOpen) and the right pane's tab
// (agentbook.wbTab) are kept in this browser; ↑ ↓ move through the rail. Below 860px it's the rail alone, each row
// opening the thread's page.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { threadName, workspaces } from "../../lib/agents.ts";
import { NARROW, useMedia } from "../../lib/chrome.ts";
import { ago, hueVars, plural } from "../../lib/format.ts";
import { usePref } from "../../lib/hooks.ts";
import { useReadInView } from "../../lib/read.ts";
import { threadHref } from "../../lib/route.ts";
import { threadRow, useApp } from "../../lib/store.ts";
import { leaveTerminal, preloadTerminal, resumeTerminal } from "../../lib/terminal.ts";
import { useOpenThread } from "../../lib/thread.ts";
import type { FeedList, Question, Thread, ThreadDetail } from "../../lib/types.ts";
import type { PrCard } from "../../../plugin/shared/types.ts";
import { StatusChip } from "../../components/Chips.tsx";
import { Composer } from "../../components/Composer.tsx";
import { Icon } from "../../components/Icon.tsx";
import { FeedMore } from "../../components/ThreadCard.tsx";
import type { AskingThread } from "../../components/bar/bell.ts";
import { InConvo, WaitingElsewhere, threadQs, waitsElsewhere } from "../../components/post/Ask.tsx";
import { Hl } from "../../components/post/util.tsx";
import "../../components/thread/card-parts.tsx";
import { ChangesSection } from "../../components/thread/Changes.tsx";
import { Convo } from "../../components/thread/Convo.tsx";
import { ChgSize, writable } from "../../components/thread/diff-view.tsx";
import { LiveLine, showsLive } from "../../components/thread/Live.tsx";
import { resetThreadUi, setThreadUi } from "../../components/thread/page-ui.ts";
import { QueueTray, ReplyBox, WaitTray, useGoneFolder } from "../../components/thread/ReplyBox.tsx";
import { Attachment, PlanList, PrCards, PrLinkForm, Updates, prsOf } from "../../components/thread/Results.tsx";
import { ThreadSide } from "../../components/thread/Side.tsx";
import { SubDock } from "../../components/thread/Subs.tsx";
import { SwitchChips } from "../../components/thread/Switch.tsx";
import { TermDock } from "../../components/thread/TermDock.tsx";
import type { ThreadX } from "../../components/thread/types.ts";

type Lane = "needs" | "live" | "idle" | "done";
const LANES: [Lane, string][] = [
  ["needs", "Needs you"],
  ["live", "Working"],
  ["idle", "Idle"],
  ["done", "Done"],
];
const needsYou = (t: Thread) => t.effective === "needs" || (t.open_questions || 0) > 0;
const laneOf = (t: Thread): Lane => (needsYou(t) ? "needs" : t.effective === "working" ? "live" : t.finished || t.archived || t.effective === "done" ? "done" : "idle");
// Needs you, then working, then unread, then the rest; within each, the latest first.
const rankOf = (t: Thread) => (needsYou(t) ? 0 : t.effective === "working" ? 1 : t.unread ? 2 : laneOf(t) === "done" ? 4 : 3);
const latest = (t: Thread) => t.notable_at || t.updated || t.started || "";
const byRank = (a: Thread, b: Thread) => rankOf(a) - rankOf(b) || latest(b).localeCompare(latest(a));

interface Group {
  key: string;
  name: string;
  live: Thread[];
  done: Thread[];
}
// The feed's threads (not its pages, tasks or launches), in their groups: by workspace, those in none last, or by lane.
function groupsOf(F: FeedList | null, by: string): Group[] {
  const threads = (F?.list || []).filter((k) => k.startsWith("thread:")).map((k) => F.records[k] as Thread | undefined).filter((t): t is Thread => !!t);
  const groups = new Map<string, Group>();
  const add = (key: string, name: string, t: Thread) => {
    if (!groups.has(key)) groups.set(key, { key, name, live: [], done: [] });
    const g = groups.get(key);
    (by !== "status" && laneOf(t) === "done" ? g.done : g.live).push(t);
  };
  if (by === "status") {
    for (const [lane, name] of LANES) for (const t of threads) if (laneOf(t) === lane) add(lane, name, t);
  } else {
    const names = new Map(workspaces().map((w) => [w.id, w.name]));
    for (const t of threads) {
      const ws = (t.workspaces || []).find((id) => names.has(id));
      add(ws ? `ws:${ws}` : "", ws ? names.get(ws) : "No workspace", t);
    }
  }
  const list = [...groups.values()];
  for (const g of list) {
    g.live.sort(byRank);
    g.done.sort(byRank);
  }
  // Workspaces with something that needs you first, then the most recently busy; No workspace last.
  if (by !== "status") {
    const top = (g: Group) => [...g.live, ...g.done].sort(byRank)[0];
    list.sort((a, b) => (a.key ? 0 : 1) - (b.key ? 0 : 1) || byRank(top(a), top(b)));
  }
  return list;
}

// What it asks of you, for its row: its question, or what its last turn ended asking.
function askLine(t: Thread, row: AskingThread | undefined, qs: Question[] | undefined): string {
  const q = (qs || []).find((x) => x.post === t.id && !x.answered);
  return q?.title || row?.asking?.line || "Needs you";
}
// Its pull request, small: its number, coloured by where it stands.
function PrMark({ t }: { t: Thread }) {
  const p = prsOf(t)[0];
  if (!p) return null;
  const g = (p.gh || null) as Partial<PrCard> | null;
  const n = g?.number || p.url.match(/\/pull\/(\d+)/)?.[1] || "";
  const cls = !g ? "" : g.checks?.fail ? "wb-pr--fail" : g.state === "merged" ? "wb-pr--merged" : g.state === "closed" ? "wb-pr--closed" : g.state === "draft" ? "wb-pr--draft" : "wb-pr--open";
  const said = !g ? "Pull request" : g.checks?.fail ? `${plural(g.checks.fail, "check")} failing` : g.state === "draft" ? "Draft" : g.state === "merged" ? "Merged" : g.state === "closed" ? "Closed" : "Open";
  return (
    <span className={`wb-pr ${cls}`} title={`#${n}: ${said}`}>
      <Icon name={g?.state === "merged" ? "merge" : "pr"} />
      {n ? `#${n}` : null}
    </span>
  );
}

function RailRow({ t, on, phone, pick }: { t: Thread; on: boolean; phone: boolean; pick: (id: string) => void }) {
  const row = useApp((st) => threadRow(t.id, st)) as AskingThread | undefined;
  const qs = useApp((st) => st.data?.questions);
  const lane = laneOf(t);
  const needs = lane === "needs";
  const files = t.stats?.files || 0;
  const sub = needs ? (
    <span className="wb-ask">{askLine(t, row, qs)}</span>
  ) : (
    <>
      {t.branch ? (
        <span className="wb-br">
          <Icon name="branch" />
          {t.branch}
        </span>
      ) : (
        <span>{threadName(t)}</span>
      )}
      {files ? <span className="wb-files">{plural(files, "file")}</span> : null}
    </>
  );
  const cls = `wb-row wb-row--${lane}${on ? " is-on" : ""}${t.unread ? " is-unread" : ""}`;
  const body = (
    <>
      <i className={`wb-st wb-st--${t.offline && lane !== "done" ? "off" : lane}`} aria-hidden="true" />
      <span className="wb-main">
        <b>
          {t.pinned && <Icon name="pin" />}
          <Hl text={t.title || t.label || "Untitled thread"} />
        </b>
        <small>{sub}</small>
      </span>
      <span className="wb-meta">
        <PrMark t={t} />
        <time>{ago(latest(t))}</time>
      </span>
    </>
  );
  if (phone)
    return (
      <a className={cls} href={threadHref(t.id)} style={hueVars(t.agent)}>
        {body}
      </a>
    );
  return (
    <button className={cls} type="button" data-wb-row={t.id} aria-current={on ? "true" : undefined} style={hueVars(t.agent)} onClick={() => pick(t.id)}>
      {body}
    </button>
  );
}

function RailGroup({ g, open, phone, pick }: { g: Group; open: string; phone: boolean; pick: (id: string) => void }) {
  // Its done threads fold, unless the open one is among them.
  const [unfold, setUnfold] = useState(false);
  const showDone = unfold || g.done.some((t) => t.id === open);
  const needs = g.live.filter(needsYou).length;
  return (
    <section className="wb-group" aria-label={g.name}>
      <p className="wb-gh">
        <span>{g.name}</span>
        {needs ? <span className="wb-gn">{needs}</span> : null}
      </p>
      {g.live.map((t) => (
        <RailRow key={t.id} t={t} on={t.id === open} phone={phone} pick={pick} />
      ))}
      {g.done.length ? (
        showDone ? (
          g.done.map((t) => <RailRow key={t.id} t={t} on={t.id === open} phone={phone} pick={pick} />)
        ) : (
          <button className="wb-fold" type="button" onClick={() => setUnfold(true)}>
            {g.done.length} done
          </button>
        )
      ) : null}
    </section>
  );
}

// What the rail shows, in its order, for ↑ ↓: what's folded left out.
const shownOf = (groups: Group[], open: string) => groups.flatMap((g) => [...g.live, ...(g.done.some((t) => t.id === open) ? g.done : [])]);

export function Workbench({ feed: F, none }: { feed: FeedList | null; none: ReactNode }) {
  const phone = useMedia(NARROW);
  const [by, setBy] = usePref("wbGroup", "workspace");
  const [kept, setOpen] = usePref("wbOpen", "");
  useApp((st) => st.data?.workspaces); // its groups' names
  const groups = groupsOf(F, by);
  const all = groups.flatMap((g) => [...g.live, ...g.done]);
  const writing = kept === "new";
  const open = writing ? "" : all.some((t) => t.id === kept) ? kept : groups.flatMap((g) => g.live)[0]?.id || all[0]?.id || "";
  const shown = shownOf(groups, open);
  const pick = (id: string) => setOpen(id);
  // ↑ ↓ move through the rail, when you aren't typing.
  const at = useRef({ shown, open });
  at.current = { shown, open };
  useEffect(() => {
    if (phone) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable], .xterm, [role=menu]")) return;
      const { shown: list, open: now } = at.current;
      if (!list.length) return;
      e.preventDefault();
      const i = list.findIndex((t) => t.id === now);
      const next = list[Math.max(0, Math.min(list.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next) setOpen(next.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phone]);
  // The open thread's row stays in view: the rail scrolls to it, never the page (scrollIntoView would scroll both).
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = rail.current;
    const row = box?.querySelector<HTMLElement>(`[data-wb-row="${CSS.escape(open)}"]`);
    if (!box || !row) return;
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    if (top < box.scrollTop + 40) box.scrollTop = Math.max(0, top - 40);
    else if (top + row.offsetHeight > box.scrollTop + box.clientHeight - 8) box.scrollTop = top + row.offsetHeight - box.clientHeight + 8;
  }, [open, all.length]);
  const head = (
    <div className="wb-rail-h">
      <span className="seg" role="group" aria-label="Group by">
        <button type="button" className={by !== "status" ? "is-on" : undefined} onClick={() => setBy("workspace")}>
          Workspace
        </button>
        <button type="button" className={by === "status" ? "is-on" : undefined} onClick={() => setBy("status")}>
          Status
        </button>
      </span>
      {!phone && (
        <button className={`btn btn--sm${writing ? " is-on" : ""}`} type="button" title="Start a thread" onClick={() => setOpen("new")}>
          <Icon name="plus" />
          New
        </button>
      )}
    </div>
  );
  const list = (
    <div className="wb-rail" ref={rail}>
      {head}
      {groups.length ? groups.map((g) => <RailGroup key={g.key} g={g} open={open} phone={phone} pick={pick} />) : F ? none || <p className="wb-note muted">No threads here.</p> : <p className="wb-note muted">Loading…</p>}
      <FeedMore feed={F} />
    </div>
  );
  if (phone) return <div className="wb wb--phone">{list}</div>;
  return (
    <div className="wb">
      {list}
      {writing ? (
        <div className="wb-mid wb-new">
          <h2 className="wb-title">New thread</h2>
          <Composer onStarted={() => setOpen("")} />
        </div>
      ) : open ? (
        <WbOpen key={open} id={open} />
      ) : (
        <div className="wb-mid">
          <p className="wb-note muted">Pick a thread on the left.</p>
        </div>
      )}
    </div>
  );
}

// The open thread: its conversation in the middle, what it made on the right.
function WbOpen({ id }: { id: string }) {
  const o = useOpenThread(id);
  const detail = o?.detail || null;
  const rowUnread = useApp((st) => !!(st.rows[id]?.unread || st.more[id]?.unread));
  useReadInView(id, !!(detail?.unread || rowUnread));
  // Its whole conversation, not its last three.
  useLayoutEffect(() => {
    setThreadUi({ convoAll: true });
    return () => resetThreadUi();
  }, [id]);
  // Its terminal, as on its page.
  const mine = !!detail && detail.mine !== false && !detail.talk;
  useEffect(() => {
    if (!mine || !detail) return;
    preloadTerminal();
    resumeTerminal(detail);
  }, [mine, detail?.id]);
  useEffect(() => () => leaveTerminal(), [id]);
  if (!detail)
    return (
      <div className="wb-mid">
        <p className="wb-note muted">{o?.gone ? "This thread isn't on agentbook any more." : "Loading…"}</p>
      </div>
    );
  if (detail.talk)
    return (
      <div className="wb-mid">
        <p className="wb-note">
          <b>{detail.title}</b> is a thread of yours with several agents. <a href={threadHref(detail.id)}>Open it</a>
        </p>
      </div>
    );
  return (
    <>
      <WbChat detail={detail} />
      <WbSide detail={detail} />
      <TermDock />
    </>
  );
}

function WbChat({ detail }: { detail: ThreadDetail }) {
  const steps = useApp((st) => (st.open?.id === detail.id ? st.open.steps : null));
  const questions = useApp((st) => st.data?.questions);
  const said = detail.messages || [];
  const s: ThreadDetail = { ...detail, messages: said.filter((m) => !m.queued), files: detail.files || [] };
  const t = s as unknown as ThreadX;
  const queue = said.filter((m) => m.queued);
  const gone = useGoneFolder(t);
  const qs = threadQs(t, questions || []);
  const openQs = qs.filter((q) => !q.answered && q.post === s.id);
  const allSteps = steps?.steps || [];
  const canWrite = writable(t, !!gone);
  const waiting = !openQs.length && waitsElsewhere(t);
  // Scrolled to its end when it opens, and kept there as it goes on while you're at the end.
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  });
  return (
    <div className="wb-mid" style={hueVars(s.agent)}>
      <header className="wb-head">
        <h2 className="wb-title">
          <a href={threadHref(s.id)} title="Open its page">
            <Hl text={s.title || s.label} />
          </a>
        </h2>
        <p className="wb-sub">
          <StatusChip thread={t} />
          <span>{threadName(t)}</span>
          {s.branch && (
            <span className="wb-br">
              <Icon name="branch" />
              {s.branch}
            </span>
          )}
          <PrMark t={t} />
        </p>
      </header>
      <div
        className="wb-chat"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <article className="post post--full wb-post">
          <Convo s={s} detail={detail} steps={allSteps} turn={steps?.turn} qs={qs} canWrite={canWrite} />
          <div className="comments">
            <SubDock s={t} />
          </div>
          {showsLive(t) ? (
            <div className="comments">
              <LiveLine s={t} />
            </div>
          ) : waiting ? (
            <div className="comments">
              <InConvo thread={t}>
                <WaitingElsewhere thread={t} />
              </InConvo>
            </div>
          ) : null}
          {(queue.length > 0 || s.waiting?.length > 0) && (
            <div className="comments">
              <WaitTray s={t} list={s.waiting} />
              <QueueTray s={t} queue={queue} />
            </div>
          )}
        </article>
      </div>
      <div className="wb-reply comments">
        <ReplyBox s={t} wide />
        <SwitchChips s={t} />
      </div>
    </div>
  );
}

type Tab = "pr" | "changes" | "results" | "about";
function WbSide({ detail }: { detail: ThreadDetail }) {
  const chg = useApp((st) => (st.open?.id === detail.id ? st.open.chg : null));
  const steps = useApp((st) => (st.open?.id === detail.id ? st.open.steps : null));
  const [kept, setTab] = usePref<string>("wbTab", "");
  const t = { ...detail, files: detail.files || [] } as unknown as ThreadX;
  const prs = prsOf(t);
  const plan = detail.live?.plan || steps?.plan || detail.plan;
  const attachments = Object.values(t.attachments || {});
  const changed = !!chg && (chg.files.length > 0 || chg.commits.length > 0 || chg.totals.files > 0);
  const tabs: [Tab, string, ReactNode][] = [
    ...(prs.length ? ([["pr", "Pull request", null]] as [Tab, string, ReactNode][]) : []),
    ["changes", "Changes", chg?.totals.files ? <ChgSize add={chg.totals.add} del={chg.totals.del} /> : null],
    ["results", "Results", null],
    ["about", "About", null],
  ];
  // The tab you were on, when this thread has it; else its pull request, what it changed, or its results.
  const first: Tab = prs.length ? "pr" : changed ? "changes" : "results";
  const tab = (tabs.some(([k]) => k === kept) ? kept : first) as Tab;
  return (
    <aside className="wb-side" aria-label="What it made">
      <div className="wb-tabs" role="tablist">
        {tabs.map(([k, label, extra]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "is-on" : undefined} onClick={() => setTab(k)}>
            {label}
            {extra}
          </button>
        ))}
      </div>
      <div className="wb-pane">
        {tab === "pr" ? (
          <PrCards thread={t} />
        ) : tab === "changes" ? (
          <ChangesSection s={detail} bare />
        ) : tab === "results" ? (
          <>
            {plan?.length ? <PlanList plan={plan} /> : null}
            <PrLinkForm s={t} />
            <Updates thread={t} max={40} feed={false} />
            {attachments.map((a) => (
              <Attachment key={a.key} a={a} s={t} />
            ))}
            {!plan?.length && !t.updates?.length && !attachments.length ? <p className="wb-note muted">No results yet: what it posts, ships or attaches shows here.</p> : null}
          </>
        ) : (
          <ThreadSide s={t} />
        )}
      </div>
    </aside>
  );
}
