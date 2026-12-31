// Unified Inbox Card Deck view inside Feed's regular 3-column Shell (desktop) and full-bleed Swipe Deck (mobile).
// Supports unread/needs-you threads, failing routines, and what someone asks you, names you in or put you in
// (bar/invites.tsx), cycling kept-unread items to the back of the deck.
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { agentName, threadLabelled, threadName } from "../../lib/agents.ts";
import { feedMore } from "../../lib/feed.ts";
import { ago, agoText, hueVars, plural } from "../../lib/format.ts";
import { markRead, markUnread, useUnreadCounts } from "../../lib/read.ts";
import { threadHref } from "../../lib/route.ts";
import { saidShort } from "../../lib/said.ts";
import { useApp } from "../../lib/store.ts";
import { pickMode } from "../../components/bar/mode.ts";
import { toast } from "../../lib/toast.ts";
import type { FeedList, Message, Question, Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Markdown } from "../../components/Markdown.tsx";
import { FeedMore } from "../../components/ThreadCard.tsx";
import { RunGist } from "../../components/pipelines/RunCard.tsx";
import { isRun } from "../../components/pipelines/RunRow.tsx";
import { AskBlock, threadQs } from "../../components/post/Ask.tsx";
import { guestsOn } from "../../components/post/PostHead.tsx";
import { dismiss, failingWords, useBellLists } from "../../components/bar/bell.ts";
import type { AskingThread, BellLine, Failing } from "../../components/bar/bell.ts";
import { YoursLine } from "../../components/people/Sees.tsx";
import { InviteActs, dismissInvite, inviteHref, inviteIcon, inviteNote, inviteWhat, isAsk } from "../../components/bar/invites.tsx";
import { linked } from "../../components/thread/Plain.tsx";
import { peekOf } from "../../components/thread/Bubble.tsx";
import { hasShape, ShapedBody } from "../../components/thread/ReplyShape.tsx";
import { foldLabel, splitReply } from "../../components/thread/reply-split.ts";
import { toggleMsgOpen, useMsgOpen } from "../../components/thread/reply-state.ts";
import { Cover } from "../../components/thread/FileChip.tsx";
import { ReplyBox } from "../../components/thread/ReplyBox.tsx";
import { PrCards } from "../../components/thread/Results.tsx";
import { postPics } from "../../lib/markdown.ts";

export type InboxItem =
  | { kind: "thread"; key: string; id: string; needs: boolean; title: string; sub: string; time: string; thread: Thread }
  | { kind: "routine"; key: string; id: string; needs: true; title: string; sub: string; time: string; failing: Failing }
  | { kind: "invite"; key: string; id: string; needs: true; title: string; sub: string; time: string; line: BellLine };

interface InboxUiState {
  selected: string | null;
  // Keys cycled to the back of the deck via Keep unread (left swipe / ←).
  later: string[];
  undo: { label: string; run: () => void } | null;
}

export const useInboxUi = create<InboxUiState>(() => ({
  selected: null,
  later: [],
  undo: null,
}));

function buildInboxItems(F: FeedList | null, failed: Failing[], invites: BellLine[], later: string[], status = "all") {
  const laterSet = new Set(later);
  const laterRank = new Map(later.map((k, i) => [k, i]));
  const raw: InboxItem[] = [];
  const unreadOnly = status === "all" || status === "unread";
  const customStatus = !unreadOnly && status !== "needs";

  for (const k of F?.list || []) {
    if (!k.startsWith("thread:")) continue;
    const t = F.records[k] as Thread | undefined;
    if (!t) continue;
    if (!customStatus && (t.archived || t.hidden)) continue;
    const isNeeds = t.effective === "needs" || (t.open_questions || 0) > 0;
    if (!customStatus) {
      if (status === "needs" && !isNeeds) continue;
      if (unreadOnly && !t.unread) continue;
    }
    const lastMsg = (t.last_messages || []).at(-1);
    const sub =
      (t as AskingThread).asking?.line ||
      (lastMsg?.shape?.verdict?.line ? String(lastMsg.shape.verdict.line) : "") ||
      (lastMsg?.text ? saidShort(lastMsg.text) : "") ||
      t.text ||
      threadName(t);
    raw.push({
      kind: "thread",
      key: `thread:${t.id}`,
      id: t.id,
      needs: isNeeds,
      title: t.title || threadLabelled(t) || "Untitled thread",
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
    for (const x of invites) {
      raw.push({ kind: "invite", key: `invite:${x.kind}:${x.id}:${x.by || ""}`, id: x.id, needs: true, title: x.title, sub: inviteWhat(x), time: ago(x.at), line: x });
    }
  }

  // Float Needs you above passive updates; cycled Later items move to the back of their group.
  raw.sort((a, b) => {
    const aNeeds = a.needs ? 0 : 1;
    const bNeeds = b.needs ? 0 : 1;
    if (aNeeds !== bNeeds) return aNeeds - bNeeds;
    const aLater = laterSet.has(a.key) ? 1 : 0;
    const bLater = laterSet.has(b.key) ? 1 : 0;
    if (aLater !== bLater) return aLater - bLater;
    if (aLater && bLater) return (laterRank.get(a.key) ?? 0) - (laterRank.get(b.key) ?? 0);
    return 0;
  });
  // With more pages to come, count all matching threads plus the routine cards in this deck.
  const threads = unreadOnly ? F?.counts.states.unread : F?.counts.threads;
  const remaining = F?.next && threads != null ? threads + (customStatus ? 0 : failed.length + invites.length) : raw.length;
  return { items: raw, remaining };
}

const NO_FAILED: Failing[] = [];
const NO_INVITES: BellLine[] = [];
// `here`: a group's, a workspace's or an agent's, which has their threads alone: routines and invites are the Feed's.
function useInboxItems(F: FeedList | null, status = "all", here = false): { items: InboxItem[]; current: InboxItem | null; index: number; remaining: number } {
  const selected = useInboxUi((s) => s.selected);
  const later = useInboxUi((s) => s.later);
  const bell = useBellLists();
  const [failed, invites] = here ? [NO_FAILED, NO_INVITES] : [bell.failed, bell.invites];
  const { items, remaining } = useMemo(() => buildInboxItems(F, failed, invites, later, status), [F, failed, invites, later, status]);
  const idx = selected ? items.findIndex((x) => x.key === selected) : -1;
  const index = idx >= 0 ? idx : 0;
  return { items, current: items[index] || null, index, remaining };
}

function latestNotableMessage(s: Thread): Message | null {
  const msgs = (s.last_messages || []).filter((m) => !m.queued);
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.from !== "human") return m;
  }
  return msgs.at(-1) || null;
}

// Flat, full-width reply body for Inbox cards, and a compact row's box (no duplicate avatar or chat bubble chrome).
// Shaped turns render their verdict/summary headline first; a long plain reply folds as a shaped one does (reply-split.ts).
export function InboxReplyBody({ m, s, back }: { m: Message; s: Thread; back: boolean }) {
  const open = useMsgOpen(m.id);
  const text = String(m.text || "").trim();
  const canAct = !back && s.mine !== false;

  if (hasShape(m)) {
    return (
      <div className="inbox-body">
        <ShapedBody m={m} s={s} text={text} runs={null} act={canAct} />
      </div>
    );
  }

  const sp = splitReply(text);
  const lead = sp ? sp.lead : text;

  return (
    <div className="inbox-body">
      {lead ? <Markdown text={lead} peek={peekOf(s)} pics={postPics(s)} from={s.id} className="md" /> : null}
      {sp && open ? <Markdown text={sp.more} peek={peekOf(s)} pics={postPics(s)} from={s.id} className="md md-rest" /> : null}
      {sp && (
        <button className={`md-fold${open ? " is-open" : ""}`} type="button" aria-expanded={open} onClick={() => toggleMsgOpen(m.id)}>
          {open ? "See less" : foldLabel(sp)}
          <Icon name="down" />
        </button>
      )}
    </div>
  );
}

// What of yours a contact sees since, each opening where it is.
function NewToThem({ x }: { x: BellLine }) {
  const items = x.items || [];
  if (!items.length) return null;
  return (
    <ul className="act-list">
      {items.map((i) => (
        <YoursLine key={`${i.kind}:${i.id}`} x={i} />
      ))}
      {(x.count || 0) > items.length ? <li className="muted">and {(x.count || 0) - items.length} more</li> : null}
    </ul>
  );
}

// What a task whose day is here has for a body.
function DayNote({ id }: { id: string }) {
  const note = useApp((s) => s.data?.tasks?.find((t) => t.id === id)?.note)?.trim();
  return note ? <p className="post-text tkf-note">{linked(note)}</p> : null;
}

// Someone asking you something, naming you, or putting you in something of theirs: who, what, the note an ask came
// with; Accept and Decline (an ask) or Open, and Dismiss.
function InviteCardBody({ x, back }: { x: BellLine; back: boolean }) {
  const note = inviteNote(x);
  const icon = inviteIcon(x);
  // What the line under the title doesn't say: what an ask gives away, or what to do about a message held for you.
  const why = x.kind === "contact-ask" ? "Contacts see only what you share with them." : isAsk(x) ? `You see nothing in "${x.title}" until you accept.` : x.kind === "comment" ? "The agent hasn't seen the message. Reply or send the message on from the thread." : "";
  return (
    <>
      <div className="inbox-card-head" data-invite={x.kind}>
        <div className="inbox-who">
          {icon ? (
            <span className="inbox-rt-ico">
              <Icon name={icon} />
            </span>
          ) : (
            <PersonAvatar who={x.by} />
          )}
          <div className="inbox-who-txt">
            <div className="inbox-who-l1">
              <a className="inbox-head-title" href={inviteHref(x)}>
                {x.title}
              </a>
            </div>
            <div className="inbox-who-l2">
              {inviteWhat(x)} · {agoText(x.at)}
            </div>
          </div>
        </div>
      </div>
      <div className="inbox-card-scroll">
        {x.kind === "sees" ? (
          <NewToThem x={x} />
        ) : x.kind === "day" ? (
          <DayNote id={x.id} />
        ) : (
          <div className="inbox-asking-note">
            <span className="chip chip--sun">Needs you</span>
            {why && <p>{why}</p>}
          </div>
        )}
        {note ? <p className="inbox-invite-note">“{note}”</p> : null}
      </div>
      {!back && (
        <div className="inbox-card-dock">
          <div className="inbox-rt-acts">
            <InviteActs x={x} />
            <button
              type="button"
              className="btn"
              onClick={() => {
                void dismissInvite(x);
                toast(`Dismissed · ${x.title}`);
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function DeckCardBody({ item, back }: { item: InboxItem; back: boolean }) {
  const allQs = useApp((st) => st.data?.questions);
  const laterSet = useInboxUi((u) => u.later);

  if (item.kind === "routine") {
    const f = item.failing;
    const open = f.pipeline ? "Open pipeline" : "Open routine";
    return (
      <>
        <div className="inbox-card-head">
          <div className="inbox-who">
            <span className="inbox-rt-ico">
              <Icon name={f.pipeline ? "branch" : "repeat"} />
            </span>
            <div className="inbox-who-txt">
              <div className="inbox-who-l1">
                <a className="inbox-head-title" href={f.href}>
                  {f.name}
                </a>
              </div>
              <div className="inbox-who-l2">
                {failingWords(f)}
                {f.at ? ` · ${ago(f.at)} ago` : ""}
              </div>
            </div>
          </div>
          <a className="btn btn--sm" href={f.href} title={open}>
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
                {open}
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

  if (item.kind === "invite") return <InviteCardBody x={item.line} back={back} />;

  const s = item.thread;
  const own = (s as Thread & { questions?: Question[] }).questions;
  const qs = threadQs(s, Array.isArray(own) ? own : allQs || []).filter((q) => !q.answered);
  const latestMsg = latestNotableMessage(s);
  const askingLine = !qs.length ? (s as AskingThread).asking?.line : null;
  const isTalk = !!s.talk;
  const gs = isTalk ? guestsOn(s) : [];
  const whoLabel = isTalk
    ? gs.length
      ? `with ${gs.map((g) => agentName(g.agent, g.label)).join(", ")}`
      : s.mine === false
        ? `@${s.owner}`
        : "Your thread"
    : threadName(s);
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
                {s.title || threadLabelled(s) || "Untitled thread"}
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
        {isRun(s) && <RunGist s={s} />}
        {!isRun(s) && qs.length > 0 && (
          <div className="inbox-lead-asks">
            {qs.map((q) => (
              <AskBlock key={`q:${q.id}`} q={q} />
            ))}
          </div>
        )}
        {askingLine && !isRun(s) && (
          <div className="inbox-asking-note">
            <span className="chip chip--sun">Needs you</span>
            <p>{askingLine}</p>
          </div>
        )}
        {isRun(s) ? null : latestMsg ? (
          <InboxReplyBody m={latestMsg} s={s} back={back} />
        ) : (
          <>
            {s.text ? <Markdown text={s.text} peek={peekOf(s)} pics={postPics(s)} from={s.id} className="post-text md" /> : null}
            <Cover pics={s.last_pictures} count={s.pictures} />
          </>
        )}
        <PrCards thread={s} feed />
        {msgCount > 1 && !isRun(s) && (
          <a className="inbox-full-link" href={threadHref(s.id)}>
            View full thread ({msgCount} messages) →
          </a>
        )}
      </div>
      {!back && !isRun(s) && (
        <div className="inbox-card-dock">
          <ReplyBox s={s} />
        </div>
      )}
    </>
  );
}

export function InboxDeck({ feed, status = "all", here = false }: { feed: FeedList | null; status?: string; here?: boolean }) {
  const { items, current, index, remaining } = useInboxItems(feed, status, here);
  const undo = useInboxUi((s) => s.undo);
  const unread = useUnreadCounts();
  const waiting = here ? feed?.counts.states.needs || 0 : unread.needs;
  const topRef = useRef<HTMLElement | null>(null);
  const backRef = useRef<HTMLElement | null>(null);
  const [dragState, setDragState] = useState<{ dx: number; dir: "read" | "later" | null }>({ dx: 0, dir: null });

  // Keep the three-card stack filled even when triage never scrolls the page.
  const nextPage = items.length < 3 && items.length < remaining ? feed?.next : null;
  useEffect(() => {
    if (nextPage) feedMore();
  }, [nextPage, feed?.ask]);

  const advanceAfter = (key: string) => {
    const next = items.find((x, i) => i > index && x.key !== key) || items.find((x) => x.key !== key) || null;
    useInboxUi.setState({ selected: next?.key || null });
  };

  const handleMarkRead = (it: InboxItem) => {
    advanceAfter(it.key);
    if (it.kind === "invite") {
      void dismissInvite(it.line);
      useInboxUi.setState({ undo: null });
      toast(isAsk(it.line) ? `Off Needs you · answer it on @${it.line.by}'s profile` : `Dismissed · ${it.title}`);
      return;
    }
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
    void markRead(id, { label: threadLabelled(it.thread) || it.title });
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
      if (target?.closest("input, textarea, select, [contenteditable], [role=menu]")) return;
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
        topRef.current?.querySelector<HTMLElement>(".inbox-card-dock [data-draft]")?.focus();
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

  if (!feed && !current) return null;
  return (
    <div className="inbox-deck">
      {feed && (
        <div className="inbox-remaining" role="status">
          <span key={remaining}>{remaining}</span> left
        </div>
      )}
      {!current && nextPage ? (
        <FeedMore feed={feed} />
      ) : !current ? (
        <section className="card inbox-empty">
          <div className="inbox-empty-ico">
            <Icon name="check" />
          </div>
          <h2>{status === "needs" ? "All caught up on Needs you" : "Inbox zero"}</h2>
          {status !== "needs" && waiting ? <p>{`${plural(waiting, "read thread")} still need${waiting === 1 ? "s" : ""} you.`}</p> : null}
          <div className="inbox-empty-acts">
            <button type="button" className="btn btn--line" onClick={() => pickMode("cards")}>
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
    </div>
  );
}
