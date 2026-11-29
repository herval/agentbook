// Unified Inbox Card Deck view inside Feed's regular 3-column Shell (desktop) and full-bleed Swipe Deck (mobile).
// Supports both unread/needs-you threads and failing routines, cycling kept-unread items to the back of the deck.
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { agentName } from "../../lib/agents.ts";
import { ago, hueVars } from "../../lib/format.ts";
import { setPref } from "../../lib/hooks.ts";
import { markAllRead, markRead, markUnread, useUnreadCounts } from "../../lib/read.ts";
import { threadHref } from "../../lib/route.ts";
import { saidShort } from "../../lib/said.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { FeedList, Message, Question, Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Markdown } from "../../components/Markdown.tsx";
import { AskBlock, askerOf, InConvo, threadQs } from "../../components/post/Ask.tsx";
import { guestsOn } from "../../components/post/PostHead.tsx";
import { dismiss, useBellLists } from "../../components/bar/bell.ts";
import type { AskingThread, Failing } from "../../components/bar/bell.ts";
import { Bubble, peekOf } from "../../components/thread/Bubble.tsx";
import { Cover } from "../../components/thread/FileChip.tsx";
import { ReplyBox } from "../../components/thread/ReplyBox.tsx";
import { PrCards } from "../../components/thread/Results.tsx";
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

function latestNotableMessage(s: Thread): Message | null {
  const msgs = (s.last_messages || []).filter((m) => !m.queued);
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.from !== "human") return m;
  }
  return msgs.at(-1) || null;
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
                <a className="inbox-head-title" href={f.href}>
                  {f.name}
                </a>
              </div>
              <div className="inbox-who-l2">
                {f.times > 1 ? `Failed ${f.times}×` : "Routine failed"}
                {f.at ? ` · ${ago(f.at)} ago` : ""}
              </div>
            </div>
          </div>
          <a className="btn btn--sm" href={f.href} title="Open routine">
            Open ↗
          </a>
        </div>
        <div className="inbox-card-scroll">
          {f.error ? <pre className="cmd">{f.error}</pre> : <p className="muted">Stopped succeeding on schedule. No error output was recorded on the last run.</p>}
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
  const latestMsg = latestNotableMessage(s);
  const askingLine = !qs.length ? (s as AskingThread).asking?.line : null;
  const isTalk = !!s.talk;
  const gs = isTalk ? guestsOn(s) : [];
  const whoLabel = isTalk
    ? gs.length
      ? `with ${gs.map((g) => agentName(g.agent)).join(", ")}`
      : s.mine === false
        ? `@${s.owner}`
        : "Your thread"
    : agentName(s.agent);
  const ageLabel = item.time === "now" ? "just now" : `${item.time} ago`;
  const headSub = [whoLabel, s.repo || "", ageLabel].filter(Boolean).join(" · ");
  const msgCount = typeof s.messages === "number" ? s.messages : Array.isArray(s.messages) ? s.messages.length : 0;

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
              <a className="inbox-head-title" href={threadHref(s.id)}>
                {s.title || s.label || "Untitled thread"}
              </a>
              {laterSet.includes(item.key) ? <span className="chip chip--later">Kept unread</span> : null}
            </div>
            <div className="inbox-who-l2">{headSub}</div>
          </div>
        </div>
        <a className="btn btn--sm" href={threadHref(s.id)} title="Open full thread">
          Open ↗
        </a>
      </div>
      <div className="inbox-card-scroll">
        {qs.length > 0 && (
          <div className="comments inbox-lead-asks">
            {qs.map((q) => (
              <div key={`q:${q.id}`}>
                <InConvo thread={askerOf(q, s)}>
                  <AskBlock q={q} />
                </InConvo>
              </div>
            ))}
          </div>
        )}
        {askingLine && (
          <div className="inbox-asking-note">
            <span className="chip chip--sun">Needs you</span>
            <p>{askingLine}</p>
          </div>
        )}
        {latestMsg ? (
          <div className="comments inbox-latest">
            <Bubble m={latestMsg} s={s} quick={qs.length === 0} />
          </div>
        ) : (
          <>
            {s.text ? <Markdown text={s.text} peek={peekOf(s)} pics={postPics(s)} from={s.id} className="post-text md" /> : null}
            <Cover pics={s.last_pictures} count={s.pictures} />
          </>
        )}
        <PrCards thread={s} feed />
        {msgCount > 1 && (
          <a className="inbox-full-link" href={threadHref(s.id)}>
            View full thread ({msgCount} messages) →
          </a>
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

  const actionsRef = useRef({ current, handleMarkRead, handleKeepUnread });
  actionsRef.current = { current, handleMarkRead, handleKeepUnread };

  // Touch swipe with non-passive touchmove preventDefault() so mobile browsers never pan the page sideways.
  useEffect(() => {
    const card = topRef.current;
    if (!card || !current) return;
    let drag: { id: number; x: number; y: number; dx: number; locked: boolean } | null = null;

    const resetCard = (animate: boolean) => {
      if (animate) card.style.transition = "transform 160ms ease-out";
      card.style.transform = "";
      card.style.opacity = "";
      if (backRef.current) backRef.current.style.transform = "";
      setDragState({ dx: 0, dir: null });
      if (animate) {
        setTimeout(() => {
          card.style.transition = "";
        }, 170);
      }
    };

    const commitSwipe = (dx: number) => {
      const target = actionsRef.current.current;
      if (!target) return resetCard(true);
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
        if (dir > 0) actionsRef.current.handleMarkRead(target);
        else actionsRef.current.handleKeepUnread(target);
      }, 150);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      // Leave the far-left edge free for iOS Safari's back-swipe gesture.
      if (touch.clientX < 20) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("form, input, textarea, select, button, a, pre, code")) return;
      drag = { id: touch.identifier, x: touch.clientX, y: touch.clientY, dx: 0, locked: false };
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!drag) return;
      let touch: Touch | null = null;
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i].identifier === drag.id) {
          touch = e.touches[i];
          break;
        }
      }
      if (!touch) return;
      const dx = touch.clientX - drag.x;
      const dy = touch.clientY - drag.y;
      if (!drag.locked) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
          drag = null;
          return;
        }
        if (Math.abs(dx) < 10) return;
        drag.locked = true;
      }
      e.preventDefault();
      drag.dx = dx;
      const ratio = Math.min(1, Math.abs(dx) / 105);
      card.style.transform = `translate3d(${dx}px, ${Math.abs(dx) * 0.04}px, 0) rotate(${Math.max(-10, Math.min(10, dx / 22))}deg)`;
      if (backRef.current) {
        backRef.current.style.transform = `translateY(${(11 - ratio * 11).toFixed(1)}px) scale(${(0.962 + ratio * 0.038).toFixed(3)})`;
      }
      setDragState({ dx, dir: dx > 0 ? "read" : "later" });
    };
    const onTouchEnd = () => {
      if (!drag) return;
      const { dx, locked } = drag;
      drag = null;
      if (!locked) return;
      if (Math.abs(dx) >= 70) commitSwipe(dx);
      else resetCard(true);
    };
    const onTouchCancel = () => {
      if (!drag) return;
      const locked = drag.locked;
      drag = null;
      if (locked) resetCard(true);
    };

    card.addEventListener("touchstart", onTouchStart, { passive: true });
    card.addEventListener("touchmove", onTouchMove, { passive: false });
    card.addEventListener("touchend", onTouchEnd, { passive: true });
    card.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      card.removeEventListener("touchstart", onTouchStart);
      card.removeEventListener("touchmove", onTouchMove);
      card.removeEventListener("touchend", onTouchEnd);
      card.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [current?.key]);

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
