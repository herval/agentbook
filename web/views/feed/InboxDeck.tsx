// Unified Inbox Card Deck view inside Feed's regular 3-column Shell (desktop) and full-bleed Swipe Deck (mobile).
// Supports both unread/needs-you threads and failing routines, cycling kept-unread items to the back of the deck.
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { agentName } from "../../lib/agents.ts";
import { ago, hueVars } from "../../lib/format.ts";
import { setPref } from "../../lib/hooks.ts";
import { markAllRead, markRead, markUnread, unreadReasonLabel, useUnreadCounts } from "../../lib/read.ts";
import { threadHref } from "../../lib/route.ts";
import { saidShort } from "../../lib/said.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { FeedList, Question, Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Markdown } from "../../components/Markdown.tsx";
import { AskBlock, askerOf, askSpot, InConvo, threadQs } from "../../components/post/Ask.tsx";
import { BranchChip, guestsOn } from "../../components/post/PostHead.tsx";
import { dismiss, useBellLists } from "../../components/bar/bell.ts";
import type { AskingThread, Failing } from "../../components/bar/bell.ts";
import { Bubble, peekOf, ROUTINE_HEAD, typedText } from "../../components/thread/Bubble.tsx";
import { Cover } from "../../components/thread/FileChip.tsx";
import { ReplyBox } from "../../components/thread/ReplyBox.tsx";
import { Attachment, PrCards } from "../../components/thread/Results.tsx";
import { postPics } from "../../lib/markdown.ts";

export type InboxFilter = "unread" | "needs";

export type InboxItem =
  | { kind: "thread"; key: string; id: string; needs: boolean; title: string; sub: string; time: string; thread: Thread }
  | { kind: "routine"; key: string; id: string; needs: true; title: string; sub: string; time: string; failing: Failing };

interface InboxUiState {
  filter: InboxFilter;
  selected: string | null;
  // Keys cycled to the back of the deck via Keep unread (left swipe / ←).
  later: string[];
  sheetOpen: boolean;
  undo: { label: string; run: () => void } | null;
}

export const useInboxUi = create<InboxUiState>(() => ({
  filter: "unread",
  selected: null,
  later: [],
  sheetOpen: false,
  undo: null,
}));

function buildInboxItems(F: FeedList | null, failed: Failing[], filter: InboxFilter, later: string[], status = "all"): InboxItem[] {
  const laterSet = new Set(later);
  const laterRank = new Map(later.map((k, i) => [k, i]));
  const raw: InboxItem[] = [];
  const customStatus = status !== "all" && status !== "unread" && status !== "needs";
  const effectiveFilter: InboxFilter = status === "needs" ? "needs" : status === "unread" ? "unread" : filter;

  for (const k of F?.list || []) {
    if (!k.startsWith("thread:")) continue;
    const t = F.records[k] as Thread | undefined;
    if (!t) continue;
    if (!customStatus && (t.archived || t.hidden)) continue;
    const isNeeds = t.effective === "needs" || (t.open_questions || 0) > 0;
    if (!customStatus) {
      if (effectiveFilter === "needs" && !isNeeds) continue;
      if (effectiveFilter === "unread" && !t.unread) continue;
    }
    const lastMsg = (t.last_messages || []).at(-1);
    const sub =
      (t as AskingThread).asking?.line ||
      (lastMsg?.shape?.verdict?.line ? String(lastMsg.shape.verdict.line) : "") ||
      (lastMsg?.text ? saidShort(lastMsg.text) : "") ||
      t.text ||
      agentName(t.agent);
    raw.push({
      kind: "thread",
      key: `thread:${t.id}`,
      id: t.id,
      needs: isNeeds,
      title: t.title || t.label || "Untitled thread",
      sub: String(sub || ""),
      time: ago(t.notable_at || t.updated || t.started),
      thread: t,
    });
  }

  if (!customStatus) {
    for (const f of failed) {
      raw.push({
        kind: "routine",
        key: `routine:${f.key}`,
        id: f.key,
        needs: true,
        title: f.name,
        sub: f.error || (f.times > 1 ? `Failed ${f.times} times in a row` : "Last routine run failed"),
        time: f.at ? ago(f.at) : "",
        failing: f,
      });
    }
  }

  // Float Needs you above passive updates; cycled Later items move to the back of their group.
  return raw.sort((a, b) => {
    const aNeeds = a.needs ? 0 : 1;
    const bNeeds = b.needs ? 0 : 1;
    if (aNeeds !== bNeeds) return aNeeds - bNeeds;
    const aLater = laterSet.has(a.key) ? 1 : 0;
    const bLater = laterSet.has(b.key) ? 1 : 0;
    if (aLater !== bLater) return aLater - bLater;
    if (aLater && bLater) return (laterRank.get(a.key) ?? 0) - (laterRank.get(b.key) ?? 0);
    return 0;
  });
}

function useInboxItems(F: FeedList | null, status = "all"): { items: InboxItem[]; current: InboxItem | null; index: number } {
  const filter = useInboxUi((s) => s.filter);
  const selected = useInboxUi((s) => s.selected);
  const later = useInboxUi((s) => s.later);
  const { failed } = useBellLists();
  const items = useMemo(() => buildInboxItems(F, failed, filter, later, status), [F, failed, filter, later, status]);
  const idx = selected ? items.findIndex((x) => x.key === selected) : -1;
  const index = idx >= 0 ? idx : 0;
  return { items, current: items[index] || null, index };
}

function promptRecapOf(s: Thread): string | null {
  if (!s.prompt) return null;
  const cleaned = s.routine ? s.prompt.replace(ROUTINE_HEAD, "") : s.prompt;
  const short = saidShort(typedText(cleaned));
  return short ? short.slice(0, 180) : null;
}

function DeckCardBody({ item, back }: { item: InboxItem; back: boolean }) {
  const allQs = useApp((st) => st.data?.questions);
  const laterSet = useInboxUi((u) => u.later);

  if (item.kind === "routine") {
    const f = item.failing;
    return (
      <>
        <div className="inbox-card-head">
          <div className="inbox-who">
            <span className="inbox-rt-ico">
              <Icon name="repeat" />
            </span>
            <div className="inbox-who-txt">
              <div className="inbox-who-l1">
                <b>{f.name}</b>
                <span className="chip chip--sun">{f.times > 1 ? `Failed ${f.times}×` : "Routine failed"}</span>
              </div>
              <div className="inbox-who-l2">{f.at ? `Last failed ${ago(f.at)} ago` : "Needs attention"}</div>
            </div>
          </div>
          <a className="btn btn--sm" href={f.href} title="Open routine">
            Open
          </a>
        </div>
        <div className="inbox-card-scroll">
          <div className="inbox-recap">
            <span>Routine</span>
            <p>Stopped succeeding on schedule. Review the error or pause it to silence alerts.</p>
          </div>
          <h2 className="inbox-title">{f.name}</h2>
          {f.error ? <pre className="cmd">{f.error}</pre> : <p className="muted">No error text recorded on the last run.</p>}
        </div>
        {!back && (
          <div className="inbox-card-dock">
            <div className="inbox-rt-acts">
              <a className="btn btn--dark" href={f.href}>
                Open routine
              </a>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void dismiss(f.key, f.at);
                  toast(`Dismissed failure · ${f.name}`);
                }}
              >
                Dismiss failure
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  const s = item.thread;
  const own = (s as Thread & { questions?: Question[] }).questions;
  const qs = threadQs(s, Array.isArray(own) ? own : allQs || []).filter((q) => !q.answered);
  const msgs = (s.last_messages || []).slice(-2);
  const recap = promptRecapOf(s);
  const isNeeds = item.needs;
  const convo = [
    ...msgs.map((m, i) => ({ at: m.at, key: `m:${m.id}`, el: <Bubble m={m} s={s} quick={i === msgs.length - 1} /> })),
    ...qs.map((q) => ({
      at: askSpot(q, msgs),
      key: `q:${q.id}`,
      el: (
        <InConvo thread={askerOf(q, s)}>
          <AskBlock q={q} />
        </InConvo>
      ),
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const isTalk = !!s.talk;
  const gs = isTalk ? guestsOn(s) : [];
  const headName = isTalk ? (s.mine === false ? `@${s.owner}'s thread` : "Your thread") : s.label || agentName(s.agent);
  const headSub = isTalk
    ? [gs.length ? `with ${gs.map((g) => agentName(g.agent)).join(", ")}` : "", item.time === "now" ? "just now" : `${item.time} ago`].filter(Boolean).join(" · ")
    : `${agentName(s.agent)} · ${item.time === "now" ? "just now" : `${item.time} ago`}`;

  return (
    <>
      <div className="inbox-card-head">
        <div className="inbox-who">
          {isTalk ? (
            s.mine === false ? <PersonAvatar who={s.owner} /> : <YouAvatar />
          ) : (
            <Avatar agent={s.agent} size="av--sm" on={s.effective === "working"} />
          )}
          <div className="inbox-who-txt">
            <div className="inbox-who-l1">
              <b>{headName}</b>
              {s.repo ? <span className="chip">{s.repo}</span> : null}
              {s.branch && s.branch !== "HEAD" ? <BranchChip thread={s} /> : null}
            </div>
            <div className="inbox-who-l2">{headSub}</div>
          </div>
        </div>
        <a className="btn btn--sm" href={threadHref(s.id)} title="Open full thread">
          Open ↗
        </a>
      </div>
      <div className="inbox-card-scroll">
        {recap ? (
          <div className="inbox-recap">
            <span>Asked</span>
            <p>{recap}</p>
          </div>
        ) : null}
        <div className="inbox-badges">
          <span className={`chip ${isNeeds ? "chip--sun" : "chip--done"}`}>{unreadReasonLabel(s.unread_reason, isNeeds)}</span>
          {laterSet.includes(item.key) ? <span className="chip chip--later">Kept unread</span> : null}
        </div>
        <h2 className="inbox-title">
          <a href={threadHref(s.id)}>{s.title || s.label}</a>
        </h2>
        {s.text ? <Markdown text={s.text} peek={peekOf(s)} pics={postPics(s)} from={s.id} className="post-text md" /> : null}
        <Cover pics={s.last_pictures} count={s.pictures} />
        <PrCards thread={s} feed />
        {Object.entries(s.attachments || {}).map(([k, a]) => (
          <Attachment key={k} a={a} s={s} />
        ))}
        {convo.length > 0 && (
          <div className="comments inbox-convo">
            {convo.map((c) => (
              <div key={c.key}>{c.el}</div>
            ))}
          </div>
        )}
      </div>
      {!back && (
        <div className="inbox-card-dock">
          <ReplyBox s={s} />
        </div>
      )}
    </>
  );
}

export function InboxQueueCard({ feed, status = "all" }: { feed: FeedList | null; status?: string }) {
  const { items, current } = useInboxItems(feed, status);
  const later = useInboxUi((s) => s.later);
  const counts = useUnreadCounts();
  return (
    <section className="card rail-card" aria-label="Up next in Inbox">
      <div className="rail-h-row">
        <h3 className="rail-h">
          Up next in Inbox <span className="muted" style={{ fontWeight: 500, marginLeft: 4 }}>{items.length}</span>
        </h3>
        {counts.updates > 0 && (
          <button type="button" className="rail-h-act" title="Mark unread updates read (keeps Needs you)" onClick={() => void markAllRead()}>
            Mark all read
          </button>
        )}
      </div>
      {!items.length ? (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          Inbox zero.
        </p>
      ) : (
        <div className="inbox-rail-q">
          {items.slice(0, 12).map((it) => (
            <button
              key={it.key}
              type="button"
              className={`inbox-rail-row${current?.key === it.key ? " is-on" : ""}${it.needs ? " is-needs" : ""}`}
              onClick={() => useInboxUi.setState({ selected: it.key, sheetOpen: false })}
            >
              <i className={`u-dot ${it.needs ? "u-dot--sun" : "u-dot--blue"}`} />
              <span className="inbox-rail-txt">
                <b>{it.title}</b>
                <small>
                  {it.kind === "thread"
                    ? it.thread.talk
                      ? it.thread.mine === false
                        ? `@${it.thread.owner}`
                        : "Yours"
                      : it.thread.label || agentName(it.thread.agent)
                    : "Routine"}
                  {it.time ? ` · ${it.time}` : ""}
                </small>
              </span>
              {later.includes(it.key) ? <span className="chip chip--later">Later</span> : null}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export function InboxDeck({ feed, status = "all", onClearStatus }: { feed: FeedList | null; status?: string; onClearStatus?: () => void }) {
  const { items, current, index } = useInboxItems(feed, status);
  const filter = useInboxUi((s) => s.filter);
  const undo = useInboxUi((s) => s.undo);
  const sheetOpen = useInboxUi((s) => s.sheetOpen);
  const counts = useUnreadCounts();
  const activeUnread = status === "unread" || (status === "all" && filter === "unread");
  const activeNeeds = status === "needs" || (status === "all" && filter === "needs");
  const topRef = useRef<HTMLElement | null>(null);
  const backRef = useRef<HTMLElement | null>(null);
  const [dragState, setDragState] = useState<{ dx: number; dir: "read" | "later" | null }>({ dx: 0, dir: null });

  const advanceAfter = (key: string) => {
    const next = items.find((x, i) => i > index && x.key !== key) || items.find((x) => x.key !== key) || null;
    useInboxUi.setState({ selected: next?.key || null });
  };

  const handleMarkRead = (it: InboxItem) => {
    advanceAfter(it.key);
    if (it.kind === "routine") {
      const f = it.failing;
      void dismiss(f.key, f.at);
      useInboxUi.setState({ undo: null });
      toast(`Dismissed failure · ${f.name}`);
      return;
    }
    const id = it.id;
    const prevLater = useInboxUi.getState().later;
    useInboxUi.setState({
      later: prevLater.filter((k) => k !== it.key),
      undo: {
        label: it.title,
        run: () => {
          void markUnread(id, { silent: true });
          useInboxUi.setState({ selected: it.key, undo: null });
        },
      },
    });
    void markRead(id, { label: it.thread.label || it.title });
  };

  const handleKeepUnread = (it: InboxItem) => {
    const prevLater = useInboxUi.getState().later;
    const nextLater = [...prevLater.filter((k) => k !== it.key), it.key];
    const next = items.find((x) => x.key !== it.key) || it;
    if (it.kind === "thread" && !it.thread.unread) void markUnread(it.id, { silent: true });
    useInboxUi.setState({
      later: nextLater,
      selected: next.key,
      undo: {
        label: it.title,
        run: () => {
          useInboxUi.setState({ later: prevLater, selected: it.key, undo: null });
        },
      },
    });
    toast(`Kept unread · moved to back of deck`, {
      label: "Undo",
      run: () => useInboxUi.setState({ later: prevLater, selected: it.key, undo: null }),
    });
  };

  // Desktop keyboard triage: ←/U keep unread, →/E mark read, R focus reply, Z undo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key.toLowerCase() === "z" && undo) {
        e.preventDefault();
        undo.run();
        return;
      }
      if (!current) return;
      if (e.key === "ArrowRight" || e.key.toLowerCase() === "e") {
        e.preventDefault();
        handleMarkRead(current);
      } else if (e.key === "ArrowLeft" || e.key.toLowerCase() === "u") {
        e.preventDefault();
        handleKeepUnread(current);
      } else if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        topRef.current?.querySelector<HTMLElement>(".inbox-card-dock textarea, .inbox-card-dock input")?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [current, undo, items, index]);

  // Mobile-only touch swipe with directional lock so vertical card scroll never fights horizontal triage.
  useEffect(() => {
    const card = topRef.current;
    if (!card || !current) return;
    let drag: { id: number; x: number; y: number; dx: number; locked: boolean } | null = null;
    const isNarrow = () => window.matchMedia("(max-width: 720px)").matches || window.matchMedia("(pointer: coarse)").matches;

    const onDown = (e: PointerEvent) => {
      if (!isNarrow() || !e.isPrimary || e.button !== 0) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("form, input, textarea, button, a, pre, code")) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, locked: false };
    };
    const onMove = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.locked) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx) * 0.9) {
          drag = null;
          return;
        }
        if (Math.abs(dx) < 10) return;
        drag.locked = true;
        card.setPointerCapture(e.pointerId);
      }
      e.preventDefault();
      drag.dx = dx;
      const ratio = Math.min(1, Math.abs(dx) / 105);
      card.style.transform = `translate3d(${dx}px, ${Math.abs(dx) * 0.05}px, 0) rotate(${Math.max(-10, Math.min(10, dx / 22))}deg)`;
      if (backRef.current) {
        backRef.current.style.transform = `translateY(${(11 - ratio * 11).toFixed(1)}px) scale(${(0.962 + ratio * 0.038).toFixed(3)})`;
      }
      setDragState({ dx, dir: dx > 0 ? "read" : "later" });
    };
    const onEnd = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      const { dx, locked } = drag;
      drag = null;
      if (!locked) return;
      if (Math.abs(dx) >= 74) {
        const dir = dx > 0 ? 1 : -1;
        card.style.transition = "transform 160ms ease-out, opacity 160ms ease-out";
        card.style.transform = `translate3d(${dir * 420}px, 20px, 0) rotate(${dir * 14}deg)`;
        card.style.opacity = "0";
        setTimeout(() => {
          card.style.transition = "";
          card.style.transform = "";
          card.style.opacity = "";
          if (backRef.current) backRef.current.style.transform = "";
          setDragState({ dx: 0, dir: null });
          if (dir > 0) handleMarkRead(current);
          else handleKeepUnread(current);
        }, 150);
      } else {
        card.style.transition = "transform 160ms ease-out";
        card.style.transform = "";
        if (backRef.current) backRef.current.style.transform = "";
        setDragState({ dx: 0, dir: null });
        setTimeout(() => {
          card.style.transition = "";
        }, 170);
      }
    };
    card.addEventListener("pointerdown", onDown);
    card.addEventListener("pointermove", onMove);
    card.addEventListener("pointerup", onEnd);
    card.addEventListener("pointercancel", onEnd);
    return () => {
      card.removeEventListener("pointerdown", onDown);
      card.removeEventListener("pointermove", onMove);
      card.removeEventListener("pointerup", onEnd);
      card.removeEventListener("pointercancel", onEnd);
    };
  }, [current, items, index]);

  const next1 = items.length > 1 ? items[(index + 1) % items.length] : null;
  const next2 = items.length > 2 ? items[(index + 2) % items.length] : null;
  const stampOpacity = Math.min(1, Math.max(0, (Math.abs(dragState.dx) - 8) / 48));
  const stampScale = 0.88 + stampOpacity * 0.14;

  return (
    <div className="inbox-deck">
      <div className="inbox-meta-bar">
        <div className="inbox-filter-pills">
          <button
            type="button"
            className={`inbox-fpill${activeUnread ? " is-on" : ""}`}
            onClick={() => {
              onClearStatus?.();
              useInboxUi.setState({ filter: "unread", selected: null });
            }}
          >
            Unread {counts.total ? <span className="inbox-pill inbox-pill--muted">{counts.total}</span> : null}
          </button>
          <button
            type="button"
            className={`inbox-fpill${activeNeeds ? " is-on" : ""}`}
            onClick={() => {
              onClearStatus?.();
              useInboxUi.setState({ filter: "needs", selected: null });
            }}
          >
            Needs you {counts.needs ? <span className="inbox-pill inbox-pill--sun">{counts.needs}</span> : null}
          </button>
        </div>
        <div className="inbox-progress">
          {items.length > 0 && (
            <>
              <span>
                {index + 1} of {items.length}
              </span>
              <span className="inbox-dots">
                {items.slice(0, 8).map((x, i) => (
                  <button
                    key={x.key}
                    type="button"
                    className={`inbox-dot${i === index ? " is-cur" : ""}${x.needs ? " is-needs" : ""}`}
                    aria-label={x.title}
                    title={x.title}
                    onClick={() => useInboxUi.setState({ selected: x.key })}
                  />
                ))}
              </span>
            </>
          )}
          <button type="button" className="inbox-sheet-btn" onClick={() => useInboxUi.setState({ sheetOpen: true })} aria-label="Open Inbox queue">
            <Icon name="steps" /> {items.length}
          </button>
        </div>
      </div>

      {!current ? (
        <section className="card inbox-empty">
          <div className="inbox-empty-ico">
            <Icon name="check" />
          </div>
          <h2>{filter === "needs" ? "All caught up on Needs you" : "Inbox zero"}</h2>
          <p>{filter === "unread" && counts.needs ? `${counts.needs} marked-read item still waits under Needs you.` : "Running threads will appear here once a turn finishes or asks for input."}</p>
          <div className="inbox-empty-acts">
            {filter === "unread" && counts.needs > 0 && (
              <button type="button" className="btn btn--sun" onClick={() => useInboxUi.setState({ filter: "needs", selected: null })}>
                View Needs you ({counts.needs})
              </button>
            )}
            <button type="button" className="btn btn--line" onClick={() => setPref("feedView", "cards")}>
              Back to Cards
            </button>
            {undo && (
              <button type="button" className="btn btn--line" onClick={undo.run}>
                <Icon name="undo" /> Undo
              </button>
            )}
          </div>
        </section>
      ) : (
        <>
          <div className="inbox-stack-wrap">
            <div className="inbox-stack">
              {next2 && (
                <article className="inbox-card inbox-card--back2" aria-hidden="true">
                  <DeckCardBody item={next2} back />
                </article>
              )}
              {next1 && (
                <article ref={backRef} className="inbox-card inbox-card--back" aria-hidden="true">
                  <DeckCardBody item={next1} back />
                </article>
              )}
              <article
                ref={topRef}
                className={`inbox-card inbox-card--top${current.needs ? " is-needs" : ""}`}
                style={current.kind === "thread" ? hueVars(current.thread.agent) : undefined}
              >
                {dragState.dir && stampOpacity > 0 && (
                  <div
                    className={`inbox-swipe-overlay inbox-swipe-overlay--${dragState.dir}`}
                    style={{ opacity: stampOpacity }}
                    aria-hidden="true"
                  >
                    <span
                      className={`inbox-stamp inbox-stamp--${dragState.dir}`}
                      style={{ transform: `scale(${stampScale.toFixed(3)}) rotate(${dragState.dir === "read" ? "-5deg" : "5deg"})` }}
                    >
                      {dragState.dir === "read" ? "Mark read ✓" : "Keep unread ↺"}
                    </span>
                  </div>
                )}
                <DeckCardBody item={current} back={false} />
              </article>
            </div>
          </div>

          <div className="inbox-triage">
            <button type="button" className="triage-btn triage-btn--later" onClick={() => handleKeepUnread(current)}>
              <Icon name="later" /> Keep unread <kbd className="triage-kbd">←</kbd>
            </button>
            <button type="button" className="triage-btn triage-btn--undo" disabled={!undo} title="Undo (Z)" aria-label="Undo" onClick={() => undo?.run()}>
              <Icon name="undo" />
            </button>
            <button type="button" className="triage-btn triage-btn--read" onClick={() => handleMarkRead(current)}>
              <Icon name="check" /> Mark read <kbd className="triage-kbd">→</kbd>
            </button>
          </div>
        </>
      )}

      {sheetOpen && (
        <div className="inbox-sheet-bg" onClick={() => useInboxUi.setState({ sheetOpen: false })}>
          <div className="inbox-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="inbox-sheet-h">
              <span>Up next in Inbox ({items.length})</span>
              <button type="button" className="btn btn--sm" onClick={() => useInboxUi.setState({ sheetOpen: false })} aria-label="Close">
                <Icon name="x" />
              </button>
            </div>
            <div className="inbox-sheet-body">
              <InboxQueueCard feed={feed} status={status} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
