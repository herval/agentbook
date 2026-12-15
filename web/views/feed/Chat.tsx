// The Feed as a chat (agentbook.feedView "chat", mocked in mockups/chat-mode), laid out as Discord is: down the
// side the channels, each a workspace, a group, or an agent with no workspace to pick as a direct message; the
// channel's threads, each one message, the one that moved last at the bottom; and on the right the thread you opened,
// or your agents by machine. The box at the foot starts a thread in the channel.
//
// A message is a thread: what you last said to it over it, its bird for a name with its agent as the tag, the verdict
// and the first of its reply, its pull request, what it asks you with its buttons, what it's doing, and the replies it
// suggests. Its subagents have a line each under it while they run; an agent you brought into it and a side thread,
// one with what they last said. One that needs you is yellow, as a mention is. Opened, its conversation is the
// Workbench's (OpenConvo), beside the chat, or in its place where there's no room for both.
//
// A channel is the Feed's filters (lib/chat.ts), so it's in the address, the filter bar says it, and the composer
// starts threads there. What's open is in the address too (&open=<thread>), and while the chat shows, a thread's
// address opens it here (route.ts followHash). A message you've had on screen a moment is read, and New marks where
// the unread ones began when you came in. This browser keeps whether the agents show (chatAgents).
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { agentName, hiddenAgent, offlineWhy, presence, pingFrom, startable, threadName, whereWords, workspaces } from "../../lib/agents.ts";
import { birdHue, chatMachines, chatRows, countIn, exchangeOf, filtersOf, helpersOf, latestOf, meanwhile, placeOf, samePlace, saysOf, speakersOf } from "../../lib/chat.ts";
import type { ChatCount, ChatPlace } from "../../lib/chat.ts";
import { NARROW, PHONE, useMedia } from "../../lib/chrome.ts";
import { feedMore, feedMoreBusy, nowOf } from "../../lib/feed.ts";
import { clock, hueVars, plural } from "../../lib/format.ts";
import { usePref } from "../../lib/hooks.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { useReadInView, useReadOnScreen } from "../../lib/read.ts";
import { NO_SCOPE, pushHash, scopeHref, threadHref, threadsOpenInWorkbench, toPage, useRoute } from "../../lib/route.ts";
import { agentOf, getApp, useApp } from "../../lib/store.ts";
import type { AppState } from "../../lib/store.ts";
import { showsAsLive, showsAsNeeds } from "../../lib/sub-status.ts";
import { subLine } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import { useOpenThread } from "../../lib/thread.ts";
import type { AgentRow, FeedList, LaunchRow as Launch, Message, Question, Scope, Thread } from "../../lib/types.ts";
import type { PrCard } from "../../../plugin/shared/types.ts";
import { Avatar, PersonAvatar, ThingFace, YouAvatar } from "../../components/Avatar.tsx";
import { StatusChip } from "../../components/Chips.tsx";
import { Composer } from "../../components/Composer.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { IconName } from "../../components/Icon.tsx";
import { Markdown } from "../../components/Markdown.tsx";
import { FeedViewOnly, useBarSet } from "../../components/ScopeBar.tsx";
import { LaunchState } from "../../components/ThreadCard.tsx";
import { Ago, Since } from "../../components/Time.tsx";
import { setCompose } from "../../components/bar/compose.ts";
import { fixedAgent } from "../../components/bar/presets.tsx";
import { AskBlock, threadQs, WaitingElsewhere, waitsElsewhere } from "../../components/post/Ask.tsx";
import { Hl } from "../../components/post/util.tsx";
import { archivable, ArchiveIcon, archiveThread, pinThread } from "../../components/thread/Actions.tsx";
import { peekOf, quickOk, routineOfMsg } from "../../components/thread/Bubble.tsx";
import { fileData, isPicFile, openOnClick } from "../../components/thread/FileChip.tsx";
import { showsLive, stoppable, StopButton } from "../../components/thread/Live.tsx";
import { resetThreadUi, setThreadUi } from "../../components/thread/page-ui.ts";
import { QuickRow } from "../../components/thread/ReplyShape.tsx";
import { prsOf } from "../../components/thread/Results.tsx";
import { StepWords } from "../../components/thread/StepName.tsx";
import { KIND_ICON, useSubs } from "../../components/thread/Subs.tsx";
import type { SaidMsg, ThreadX } from "../../components/thread/types.ts";
import { CheckDots } from "../../components/visual/CheckDots.tsx";
import { postPics } from "../../lib/markdown.ts";
import { OpenConvo } from "./Workbench.tsx";

// Below this the open thread is in the chat's place, not beside it.
const ONE_PANE = "(max-width: 1100px)";
// How many working threads a channel lists under it, and how many lines of subagents a message has.
const LIVE_UNDER = 5;
const HELPERS = 4;

const threadsOf = (F: FeedList | null) => (F?.list || []).filter((k) => k.startsWith("thread:")).map((k) => F.records[k] as Thread | undefined).filter((t): t is Thread => !!t);
const startingOf = (F: FeedList | null) => (F?.list || []).filter((k) => k.startsWith("launch:")).map((k) => F.records[k] as unknown as Launch | undefined).filter((l): l is Launch => !!l && !l.post);
const needsYou = (t: Thread, s: AppState = getApp()) => showsAsNeeds(t, s) || (t.open_questions || 0) > 0;

/* ---------- where you are ---------- */

// The channel the Feed's filters are, and what the channels and your agents are listed from.
function useChat() {
  const { scope, status } = useBarSet("feed");
  const data = useApp((s) => s.data);
  const rows = useApp((s) => s.rows);
  const more = useApp((s) => s.more); // a subthread's state shows on its parent (sub-status.ts)
  const agents = (data?.agents || []) as AgentRow[];
  const machines = useMemo(() => chatMachines(agents, data?.machines || [], data?.machine || null), [agents, data?.machines, data?.machine]);
  const dms = useMemo(() => agents.filter((a) => a.mine !== false && fixedAgent(a) && !hiddenAgent(a) && !a.gone), [agents]);
  return { place: placeOf(scope, status, new Set(dms.map((a) => a.id))), machines, dms, rows, more, data };
}
type ChatAt = ReturnType<typeof useChat>;

// Go to a channel: its filters in the address, a step Back can undo, and kept in this browser as any filter is. The
// open thread shuts, as another channel's has its own.
function useGoTo() {
  const [, keepScope] = usePref<Scope>("feedScope", NO_SCOPE);
  const [, keepStatus] = usePref("feedFilter", "all");
  return useCallback(
    (p: ChatPlace) => {
      const { scope, status } = filtersOf(p);
      pushHash(scopeHref("feed", scope, status, getApp().route.sort ?? null));
      keepScope(scope);
      keepStatus(status);
    },
    [keepScope, keepStatus],
  );
}

const ALL: ChatPlace = { kind: "all", id: "" };
const NEEDS: ChatPlace = { kind: "needs", id: "" };
const nameOf = (p: ChatPlace, c: Pick<ChatAt, "data">): string => {
  if (p.kind === "ws") return workspaces().find((w) => w.id === p.id)?.name || "A workspace";
  if (p.kind === "group") return c.data?.groups?.find((g) => g.id === p.id)?.name || "A group";
  if (p.kind === "dm") return agentOf(p.id, c.data).name;
  return p.kind === "needs" ? "Needs you" : p.kind === "all" ? "All threads" : "Filtered threads";
};
function PlaceMark({ p }: { p: ChatPlace }) {
  const group = useApp((s) => (p.kind === "group" ? s.data?.groups?.find((g) => g.id === p.id) : null));
  if (p.kind === "dm") return <Avatar agent={p.id} size="av--xs" />;
  if (group) return <ThingFace kind="group" of={group} className="cm-emo" />;
  const ico: IconName = p.kind === "needs" ? "bell" : p.kind === "ws" ? "folder" : p.kind === "mixed" ? "funnel" : "comment";
  return (
    <span className="cm-ico">
      <Icon name={ico} />
    </span>
  );
}
const Badge = ({ n }: { n: number }) => (n ? <em className="cm-n">{n}</em> : null);

/* ---------- the view ---------- */

// `barless`: the top bar has no room for the Feed's filters, so the chat's head has the view menu.
export function Chat({ feed: F, none, barless }: { feed: FeedList | null; none: ReactNode; barless: boolean }) {
  const c = useChat();
  const goTo = useGoTo();
  const route = useRoute();
  const asked = route.name === "feed" ? route.open || "" : "";
  // The Workbench's own (a start, or its New thread) isn't a thread to open here.
  const open = asked && asked !== "new" && !asked.startsWith("launch:") ? asked : "";
  const narrow = useMedia(NARROW);
  const onePane = useMedia(ONE_PANE);
  const [drawer, setDrawer] = useState(false);
  const [agentsOn, keepAgentsOn] = usePref("chatAgents", true);
  const [agentsOver, setAgentsOver] = useState(false);
  const close = useCallback(() => {
    const r = getApp().route;
    pushHash(scopeHref("feed", r.scope || NO_SCOPE, r.status ?? null, r.sort ?? null));
  }, []);
  useEffect(() => {
    threadsOpenInWorkbench(true);
    return () => threadsOpenInWorkbench(false);
  }, []);
  // Esc shuts what's over the chat, then the open thread, when you aren't typing and no menu is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable], ab-box, [role=menu], [role=dialog]") || document.querySelector(".fb-menu, [role=dialog]")) return;
      if (drawer || agentsOver) {
        setDrawer(false);
        setAgentsOver(false);
      } else if (open) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer, agentsOver, open, close]);
  const to = (p: ChatPlace) => {
    setDrawer(false);
    goTo(p);
  };
  const agents = onePane ? agentsOver : agentsOn && !open;
  const cls = ["cm", open ? "has-thread" : "", narrow ? "cm--drawer" : ""].filter(Boolean).join(" ");
  const shut = narrow && !drawer;
  return (
    <div className={cls}>
      <div className={`cm-places${drawer ? " is-open" : ""}`} inert={shut} aria-hidden={shut || undefined}>
        <Channels c={c} open={open} to={to} onOpen={() => setDrawer(false)} />
      </div>
      {(drawer && narrow) || (agentsOver && onePane) ? (
        <div
          className="wb-scrim"
          aria-hidden="true"
          onClick={() => {
            setDrawer(false);
            setAgentsOver(false);
          }}
        />
      ) : null}
      {open && onePane ? null : (
        <main className="cm-chat">
          <ChatHead c={c} feed={F} barless={barless} menu={narrow ? () => setDrawer(true) : null} agents={agents} toggle={() => (onePane ? setAgentsOver(!agentsOver) : open ? (close(), keepAgentsOn(true)) : keepAgentsOn(!agentsOn))} />
          <Stream c={c} feed={F} none={none} open={open} />
          <Foot c={c} />
        </main>
      )}
      {open ? <ChatThread key={open} id={open} close={close} /> : agents ? <Agents c={c} to={to} /> : null}
    </div>
  );
}

function Channels({ c, open, to, onOpen }: { c: ChatAt; open: string; to: (p: ChatPlace) => void; onOpen: () => void }) {
  const rows = chatRows(c.rows);
  const count = (p: ChatPlace) => countIn(rows, p, { live: (t) => showsAsLive(t), needs: (t) => needsYou(t) });
  const here = (p: ChatPlace) => samePlace(p, c.place);
  // The ones with a thread in them, and the one you're in. A direct message always: it's how you start one.
  const listed = (kind: "ws" | "group", list: { id: string; name?: string | null }[]) =>
    list
      .map((x) => ({ p: { kind, id: x.id } as ChatPlace, name: x.name || "Untitled" }))
      .filter((x) => here(x.p) || rows.some((r) => (kind === "ws" ? (r.workspaces || []).includes(x.p.id) : r.group === x.p.id)))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
  const ws = listed("ws", workspaces());
  const groups = listed("group", (c.data?.groups || []).filter((g) => !g.archived));
  const dms = c.dms.map((a) => ({ p: { kind: "dm", id: a.id } as ChatPlace, name: a.name }));
  const all = count(ALL);
  const live = all.live.length;
  const list = (title: string, xs: { p: ChatPlace; name: string }[]) =>
    xs.length ? (
      <section aria-label={title}>
        <h3 className="cm-cat">{title}</h3>
        {xs.map((x) => (
          <Channel key={`${x.p.kind}:${x.p.id}`} p={x.p} name={x.name} n={count(x.p)} on={here(x.p)} open={open} to={to} onOpen={onOpen} nest={x.p.kind !== "group"} />
        ))}
      </section>
    ) : null;
  return (
    <div className="cm-side">
      <h2 className="cm-side-h">Threads</h2>
      <nav className="cm-chans" aria-label="Channels">
        <Channel p={ALL} name="All threads" n={all} on={here(ALL)} open={open} to={to} onOpen={onOpen} />
        <Channel p={NEEDS} name="Needs you" n={{ ...all, unread: false }} on={here(NEEDS)} open={open} to={to} onOpen={onOpen} />
        {list("Workspaces", ws)}
        {list("Groups", groups)}
        {list("Direct messages", dms)}
      </nav>
      <p className="cm-me">
        <YouAvatar />
        <span>
          <b>You</b>
          <small>{[live ? `${live} working` : "", all.needs ? `${all.needs} need${all.needs === 1 ? "s" : ""} you` : ""].filter(Boolean).join(", ") || "Nothing waits for you"}</small>
        </span>
      </p>
    </div>
  );
}
// A channel, bold with something unread in it, with how many of its threads need you; and under it (`nest`) those
// working now, and the open one, as Discord lists a channel's threads.
function Channel({ p, name, n, on, open, to, onOpen, nest = false }: { p: ChatPlace; name: string; n: ChatCount<Thread>; on: boolean; open: string; to: (p: ChatPlace) => void; onOpen: () => void; nest?: boolean }) {
  const openRow = useApp((s) => (nest && on && open ? s.rows[open] || s.more[open] : null));
  const live = nest ? n.live.slice(0, LIVE_UNDER) : [];
  const under = openRow && !live.some((t) => t.id === openRow.id) ? [openRow, ...live] : live;
  return (
    <>
      <button type="button" className={`cm-ch${on ? " is-on" : ""}${n.unread ? " is-unread" : ""}`} data-chat-place={`${p.kind}:${p.id}`} aria-current={on ? "true" : undefined} onClick={() => to(p)}>
        <PlaceMark p={p} />
        <span className="cm-cut">{name}</span>
        <Badge n={n.needs} />
      </button>
      {under.length ? (
        <div className="cm-subs">
          {under.map((t) => (
            <a key={t.id} className={`cm-sub${t.id === open ? " is-on" : ""}`} href={threadHref(t.id)} title={t.title || threadName(t)} onClick={onOpen}>
              <span className="cm-cut">{t.title || threadName(t)}</span>
              {showsAsLive(t) ? <i className="pulse" /> : null}
            </a>
          ))}
          {nest && n.live.length > LIVE_UNDER ? <span className="cm-sub cm-sub--more">{n.live.length - LIVE_UNDER} more working</span> : null}
        </div>
      ) : null}
    </>
  );
}

function ChatHead({ c, feed, barless, menu, agents, toggle }: { c: ChatAt; feed: FeedList | null; barless: boolean; menu: (() => void) | null; agents: boolean; toggle: () => void }) {
  const p = c.place;
  const ws = p.kind === "ws" ? workspaces().find((w) => w.id === p.id) : null;
  const group = p.kind === "group" ? c.data?.groups?.find((g) => g.id === p.id) : null;
  const topic = ws ? ws.repo || "" : group ? "A group" : p.kind === "dm" ? whereWords(p.id) : p.kind === "needs" ? "What's waiting for an answer from you" : p.kind === "mixed" ? "What the filters you picked show" : "";
  const needs = chatRows(c.rows).filter((t) => needsYou(t)).length;
  return (
    <header className="cm-head">
      {menu ? (
        <button className="icon-btn cm-menu" type="button" title="Channels" aria-label="Channels" onClick={menu}>
          <Icon name="sidebar" />
          <Badge n={needs} />
        </button>
      ) : null}
      <h1 className="cm-title">
        <PlaceMark p={p} />
        <span className="cm-cut">{nameOf(p, c)}</span>
      </h1>
      {topic ? <span className="cm-topic cm-cut">{topic}</span> : null}
      <span className="cm-acts">
        <button className={`icon-btn${agents ? " is-on" : ""}`} type="button" aria-pressed={agents} title={agents ? "Hide your agents" : "Your agents"} aria-label="Your agents" onClick={toggle}>
          <Icon name="agents" />
        </button>
        {barless ? <FeedViewOnly feed={feed} /> : null}
      </span>
    </header>
  );
}

// The box at the foot, starting threads in the channel: the composer follows the filters, as it does in any feed. On a
// phone it's a box that opens the composer's sheet. What needs you has none: it isn't somewhere a thread goes.
function Foot({ c }: { c: ChatAt }) {
  const phone = useMedia(PHONE);
  if (c.place.kind === "needs") return null;
  const name = c.place.kind === "all" || c.place.kind === "mixed" ? "" : nameOf(c.place, c);
  return (
    <div className="cm-foot">
      <Composer sheet={phone} bar={phone} box={name ? `Message ${name}` : phone ? "What should your agents work on?" : undefined} />
    </div>
  );
}

// Your agents, by machine, with what each is doing. One with direct messages opens them; another is picked to answer
// what you write next.
function Agents({ c, to }: { c: ChatAt; to: (p: ChatPlace) => void }) {
  const rows = Object.values(c.rows).filter((r) => r.mine !== false && !r.archived && !r.hidden);
  return (
    <aside className="cm-agents" aria-label="Your agents">
      {c.machines.map((m) => (
        <section key={m.name} aria-label={m.name}>
          <h3 className="cm-cat">
            {m.name}
            {m.off ? ", off" : ""}
          </h3>
          {m.agents.map((id) => {
            const a = agentOf(id, c.data) as AgentRow;
            const its = rows.filter((r) => r.agent === id);
            const live = its.filter((r) => r.effective === "working");
            const needs = its.filter((r) => r.effective === "needs" || r.open_questions).length;
            const off = !!a.offline || m.off;
            const said = off ? offlineWhy(a) || "Starts when it's back" : live.length === 1 ? live[0].title || "Working" : live.length ? `Working on ${live.length} threads` : needs ? `${needs} need${needs === 1 ? "s" : ""} you` : "Idle";
            const dm = c.dms.some((x) => x.id === id);
            return (
              <button key={id} type="button" className={`cm-mem${off ? " is-off" : ""}`} data-chat-agent={id} disabled={!dm && !startable(a)} title={dm ? `Open ${a.name}'s messages` : `Have ${agentName(id)} answer what you write`} onClick={() => (dm ? to({ kind: "dm", id }) : setCompose({ agentPick: id }))}>
                <Avatar agent={id} on={off ? "offline" : presence(a)} />
                <span>
                  <b className="cm-cut">{a.name}</b>
                  <small className="cm-cut">{said}</small>
                </span>
              </button>
            );
          })}
        </section>
      ))}
    </aside>
  );
}

/* ---------- the messages ---------- */

const dayOf = (iso: string) => new Date(iso).toDateString();
function dayName(iso: string): string {
  const now = new Date();
  if (dayOf(iso) === now.toDateString()) return "Today";
  if (dayOf(iso) === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return "Yesterday";
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

function Stream({ c, feed: F, none, open }: { c: ChatAt; feed: FeedList | null; none: ReactNode; open: string }) {
  const threads = threadsOf(F).sort((a, b) => latestOf(a).localeCompare(latestOf(b)));
  const starting = startingOf(F).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  useApp((st) => threads.map((t) => `${needsYou(t) ? "n" : ""}${showsAsLive(t, st) ? "l" : ""}`).join()); // a subthread's state
  const key = F ? F.ask || "" : "";
  // Where the unread ones began when you came in: it stays there as you read them.
  const mark = useRef<{ key: string; since: string }>({ key: "-", since: "" });
  if (F && mark.current.key !== key) {
    const first = threads.find((t) => t.unread && !needsYou(t));
    mark.current = { key, since: first ? latestOf(first) : "" };
  }
  const { since } = mark.current;

  // At its end when you come in, and kept there as it goes on while you're at it; what comes in above (older ones) moves
  // nothing you're reading.
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const was = useRef({ key: "", first: "", height: 0 });
  const firstId = threads[0]?.id || "";
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (was.current.key !== key) atEnd.current = true;
    if (atEnd.current) el.scrollTop = el.scrollHeight;
    else if (was.current.first && was.current.first !== firstId) el.scrollTop += el.scrollHeight - was.current.height;
    was.current = { key, first: firstId, height: el.scrollHeight };
  });
  useEffect(() => {
    const el = scroller.current;
    if (!el || !inner.current) return;
    // A picture that loads, or a fold that opens, at the end.
    const ro = new ResizeObserver(() => {
      if (atEnd.current) el.scrollTop = el.scrollHeight;
      was.current.height = el.scrollHeight;
    });
    ro.observe(inner.current);
    return () => ro.disconnect();
  }, []);
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (el.scrollTop < 500 && F?.next && !feedMoreBusy()) feedMore();
  };

  // Where each is, said on it where the channel doesn't say.
  const placed = c.place.kind !== "ws" && c.place.kind !== "dm";
  let day = "";
  let marked = !since;
  const out: ReactNode[] = [];
  for (const t of threads) {
    const at = latestOf(t);
    if (at && dayOf(at) !== day) {
      day = dayOf(at);
      out.push(
        <p className="cm-day" key={`d:${day}`}>
          <span>{dayName(at)}</span>
        </p>,
      );
    }
    if (!marked && at >= since) {
      marked = true;
      out.push(
        <p className="cm-day is-new" key="new">
          <span>New</span>
        </p>,
      );
    }
    out.push(<ThreadMessage key={t.id} t={t} on={t.id === open} placed={placed} />);
  }
  const live = threads.filter((t) => showsAsLive(t) && t.label).map((t) => t.label!);
  return (
    <>
      <div className="cm-stream" ref={scroller} onScroll={onScroll} tabIndex={-1} aria-label={`Threads in ${nameOf(c.place, c)}`}>
        <div className="cm-in" ref={inner}>
          {F ? (
            F.next ? (
              <button className="cm-more" type="button" onClick={feedMore}>
                {feedMoreBusy() ? "Loading…" : "Show older"}
              </button>
            ) : threads.length || starting.length ? (
              <Hello c={c} />
            ) : c.place.kind === "mixed" || !none ? (
              none
            ) : (
              <Hello c={c} empty />
            )
          ) : (
            <p className="wb-note muted">Loading…</p>
          )}
          {out}
          {starting.map((l) => (
            <StartingMessage key={l.id} l={l} />
          ))}
        </div>
      </div>
      <p className="cm-typing" aria-live="off">
        {live.length ? (
          <>
            <span className="cm-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className="cm-cut">{live.length > 3 ? `${live.length} agents are working` : `${live.length < 3 ? live.join(" and ") : `${live.slice(0, 2).join(", ")} and ${live[2]}`} ${live.length === 1 ? "is" : "are"} working`}</span>
          </>
        ) : null}
      </p>
    </>
  );
}
// The channel's beginning, over its first message.
function Hello({ c, empty = false }: { c: ChatAt; empty?: boolean }) {
  const p = c.place;
  return (
    <div className="cm-hello">
      <span className="cm-big">{p.kind === "dm" ? <Avatar agent={p.id} size="av--lg" /> : <PlaceMark p={p} />}</span>
      <h2>{nameOf(p, c)}</h2>
      <p>{empty ? (p.kind === "needs" ? `Nothing waits for you.` : `No threads here yet. Write one below.`) : p.kind === "needs" ? `What waits for an answer from you.` : `The first of its threads. Each one is a message: open it for its conversation.`}</p>
    </div>
  );
}

// Who a thread is in the chat: its bird in a colour of its own, so a channel of one agent's threads is told apart; an
// agent with direct messages by its own face; a thread of a person's own, that person.
function Face({ t, size = "" }: { t: Pick<Thread, "agent" | "label" | "talk" | "mine" | "owner">; size?: string }) {
  const plain = useApp((s) => !t.label || (!!t.agent && fixedAgent(agentOf(t.agent, s.data))));
  if (t.talk) return t.mine !== false ? <YouAvatar size={size} /> : <PersonAvatar who={t.owner} size={size} />;
  if (plain) return <Avatar agent={t.agent} size={size} />;
  return (
    <span className={`av cm-bird ${size}`} style={{ "--h": birdHue(t.label) } as React.CSSProperties} aria-hidden="true">
      {t.label![0].toUpperCase()}
    </span>
  );
}
const hueOf = (t: Pick<Thread, "label">) => ({ "--h": birdHue(t.label) }) as React.CSSProperties;
const Tag = ({ agent }: { agent: string | null | undefined }) => {
  const a = useApp((s) => agentOf(agent, s.data));
  return (
    <span className="cm-tag" title={agent ? agentName(agent) : undefined}>
      {a.name}
    </span>
  );
};

// Memoized, as the feed's cards are: an update of the page changes a thread or two, and only those draw again.
const ThreadMessage = memo(function ThreadMessage({ t, on, placed }: { t: Thread; on: boolean; placed: boolean }) {
  const box = useRef<HTMLElement>(null);
  const needs = useApp((s) => needsYou(t, s));
  useReadOnScreen(box, t.id, !!t.unread && !needs);
  const all = useApp((s) => s.data?.questions);
  const subs = useSubs(t);
  const said = exchangeOf(t, subs);
  const { ask, reply } = said;
  const own = (t as Thread & { questions?: Question[] }).questions;
  const qs = threadQs(t, Array.isArray(own) ? own : all || []).filter((q) => !q.answered);
  const mine = qs.filter((q) => q.post === t.id);
  const since = ask?.at || t.started || "";
  const helpers = helpersOf(subs, since);
  const speakers = speakersOf(subs, since);
  const { line, text: words } = saysOf(reply);
  const text = reply || t.talk ? words : meanwhile(t, said);
  const at = latestOf(t);
  const working = showsLive(t);
  const waits = !mine.length && !speakers.some((x) => x.state === "needs") && waitsElsewhere(t);
  const pics = (t.last_pictures || []).filter((f) => isPicFile(f) && String(f.at || "") >= since).slice(-2);
  const picks = reply && quickOk(reply as SaidMsg, t) ? (reply.shape?.replies || []).slice(0, 3) : [];
  const name = t.talk ? (t.mine !== false ? "You" : t.owner_name || t.owner || "Someone") : t.label || agentOf(t.agent).name;
  const asked = plainMentions((ask?.text || t.prompt || (t.talk ? t.text : "") || t.title || "").split("\n").find((l) => l.trim()) || "");
  const where = placed ? placeIn(t) : null;
  const openIt = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest("a, button, input, textarea, label, summary, details, form, video, audio, [role=button], .ask") || String(getSelection())) return;
    location.hash = threadHref(t.id);
  };
  const waitsFor = helpers.on.filter((x) => x.kind === "subagent" && x.state !== "done" && x.state !== "failed" && x.state !== "stopped").length;
  return (
    <article ref={box} className={`cm-msg${needs ? " is-needs" : ""}${t.unread ? " is-unread" : ""}${on ? " is-open" : ""}`} data-chat-thread={t.id} style={hueVars(t.agent)} onClick={openIt}>
      <AskedLine t={t} m={ask} said={asked} />
      <Face t={t} />
      <div className="cm-body" style={hueOf(t)}>
        <header>
          <b className={t.label && !t.talk ? "cm-nm" : undefined}>{name}</b>
          {t.talk ? null : <Tag agent={t.agent} />}
          {at ? (
            <time dateTime={at} title={new Date(at).toLocaleString()}>
              {clock(at)}
            </time>
          ) : null}
          {where ? <InPlace p={where} /> : null}
          {t.pinned ? <Icon name="pin" /> : null}
          {t.mine === false && !t.talk ? <span className="cm-of">@{t.owner}</span> : null}
        </header>
        {line ? <p className="cm-line">{plainMentions(line)}</p> : null}
        {text ? <Markdown text={text} peek={peekOf(t)} pics={postPics(t)} from={t.id} className="cm-text md" /> : null}
        {pics.length ? (
          <div className="cm-pics">
            {pics.map((f) => (
              <a key={f.id} href={`/api/files/${encodeURIComponent(f.id)}`} target="_blank" rel="noopener" title={f.title || f.name} {...fileData(f)} onClick={openOnClick}>
                <img src={`/api/files/${encodeURIComponent(f.id)}`} alt={f.title || f.name} loading="lazy" decoding="async" />
              </a>
            ))}
          </div>
        ) : null}
        <PrEmbed t={t} />
        {mine.length ? <AskBlock key={mine[0].id} q={mine[0]} /> : null}
        {mine.length > 1 ? (
          <a className="cm-asks" href={threadHref(t.id)}>
            {plural(mine.length - 1, "more question")} after this
          </a>
        ) : null}
        {waits ? <WaitingElsewhere thread={t} /> : null}
        {working ? <WorkingLine t={t} said={!!text || !!line} subagents={waitsFor} /> : null}
        {helpers.on.length || helpers.over || speakers.length ? (
          <div className="cm-kids">
            {helpers.on.slice(0, HELPERS).map((x) => (
              <HelperLine key={x.id} t={t} x={x} />
            ))}
            {helpers.on.length > HELPERS ? (
              <a className="cm-kid is-over" href={threadHref(t.id)}>
                {helpers.on.length - HELPERS} more
              </a>
            ) : null}
            {helpers.over ? (
              <a className="cm-kid is-over" href={threadHref(t.id)}>
                <b>{plural(helpers.over, "subagent")}</b> finished
              </a>
            ) : null}
            {speakers.map((x) => (
              <SpeakerLine key={x.id} t={t} x={x} qs={qs} />
            ))}
          </div>
        ) : null}
        {picks.length ? <QuickRow s={t} m={reply as Message} picks={picks} /> : null}
        <ThreadBox t={t} speakers={speakers} />
      </div>
      <Tools t={t} />
    </article>
  );
});
// The channel a thread is in, said on its message where the channel you're in isn't it.
function placeIn(t: Thread): ChatPlace | null {
  const names = new Set(workspaces().map((w) => w.id));
  const ws = (t.workspaces || []).find((id) => names.has(id));
  if (ws) return { kind: "ws", id: ws };
  return t.agent && fixedAgent(agentOf(t.agent)) ? { kind: "dm", id: t.agent } : null;
}
function InPlace({ p }: { p: ChatPlace }) {
  const goTo = useGoTo();
  const data = useApp((s) => s.data);
  return (
    <button className="cm-in-place" type="button" onClick={() => goTo(p)}>
      in {nameOf(p, { data })}
    </button>
  );
}

// What it answers, over it, as Discord's replies have it: what you last said to it, or what woke it (a routine's run, a
// hook of its own, another thread's ping).
function AskedLine({ t, m, said }: { t: Thread; m: Message | null; said: string }) {
  if (t.talk) return null;
  const rt = m ? routineOfMsg(m, t) : t.routine;
  const by: [IconName, string, string] | null = rt
    ? ["repeat", "Routine", rt.name]
    : m?.hook
      ? [m.hook.expired ? "clock" : "bell", m.hook.expired ? "What it waited for didn't happen in time" : "What it waited for happened", ""]
      : m?.ping
        ? ["send", pingFrom(m.ping), m.text?.split("\n").filter((l) => l.trim()).at(-1) || ""]
        : null;
  if (by)
    return (
      <p className="cm-ref">
        <Icon name={by[0]} />
        <b>{by[1]}</b>
        <span className="cm-cut">{by[2]}</span>
      </p>
    );
  if (!said) return null;
  return (
    <p className="cm-ref">
      {t.mine === false ? <PersonAvatar who={t.owner} size="av--xs" /> : <YouAvatar size="av--xs" />}
      <b>{t.mine === false ? `@${t.owner}` : "You"}</b>
      <span className="cm-cut">
        <Hl text={said} />
      </span>
    </p>
  );
}

// Its pull request while it's open, as a link's card. Once it's merged or closed it's a word in the thread's box.
const prOf = (t: Thread) => {
  const list = prsOf(t);
  const g = (p: (typeof list)[number]) => (p.gh || null) as Partial<PrCard> | null;
  const open = list.filter((p) => !["merged", "closed"].includes(g(p)?.state || ""));
  const p = open.at(-1) || list.at(-1) || null;
  return p ? { p, g: g(p), open: open.length > 0, n: list.length } : null;
};
function PrEmbed({ t }: { t: Thread }) {
  const x = prOf(t);
  if (!x?.open) return null;
  const { p, g } = x;
  const n = g?.number || p.url.match(/\/pull\/(\d+)/)?.[1] || "";
  const repo = p.url.match(/github\.com\/([^/]+\/[^/]+)\//)?.[1] || "";
  const ck = g?.checks;
  const said = !g ? "Pull request" : ck?.fail ? `${plural(ck.fail, "check")} failing` : ck?.pending ? "Checks running" : g.mergeable === "conflicts" ? "Has conflicts" : g.review === "changes" ? "Changes requested" : g.state === "draft" ? "Draft" : "Ready to merge";
  const bad = !!ck?.fail || g?.mergeable === "conflicts";
  return (
    <a className={`cm-embed${bad ? " is-red" : ""}`} href={p.url} target="_blank" rel="noopener">
      <small>
        {repo ? `${repo}, ` : ""}pull request {n ? `#${n}` : ""}
        {x.n > 1 ? `, and ${x.n - 1} more` : ""}
      </small>
      {g?.title ? <b>{g.title}</b> : null}
      <span className="cm-checks">
        <CheckDots c={ck} />
        {said}
      </span>
    </a>
  );
}

// What it's doing now: its step, and since when. What it's saying is over it already once it has a reply (`said`): then
// it waits for its subagents, or just works.
function WorkingLine({ t, said, subagents }: { t: Thread; said: boolean; subagents: number }) {
  const live = useApp(() => nowOf(t.id));
  const st = live?.step;
  const began = st && !st.done ? st.at : (t as ThreadX & { turn_started?: string }).turn_started;
  return (
    <p className="cm-working">
      <i className="pulse" />
      <span className="cm-cut">{!st || (st.kind === "say" && (said || subagents)) ? subagents ? `Waiting for ${plural(subagents, "subagent")}` : "Working" : st.kind === "say" ? plainMentions((st.text || "").split("\n")[0]) : <StepWords thread={t.id} st={st} plain />}</span>
      {began ? <Since since={began} /> : null}
    </p>
  );
}

// A subagent, a command or a monitor of its agent's: a square face in its colour, what it was given, and what it's on.
function HelperLine({ t, x }: { t: Thread; x: Sub }) {
  const on = x.state === "running" || x.state === "starting";
  const said = subLine(x);
  return (
    <a className={`cm-kid${on ? " is-on" : ""}`} href={threadHref(t.id)} data-chat-helper={x.id} title={x.title}>
      <span className={`cm-kf${on ? " is-on" : x.state === "failed" ? " is-bad" : ""}`} aria-hidden="true">
        <Icon name={on ? KIND_ICON[x.kind] : x.state === "done" ? "check" : x.state === "failed" ? "x" : "stop"} />
      </span>
      <b className="cm-cut">{x.title || x.name}</b>
      <span className="cm-cut">{plainMentions(said)}</span>
      {on && x.started ? <Since since={x.started} /> : <Ago at={x.ended || x.started} />}
    </a>
  );
}
// Someone else speaking in it: an agent you brought in, a side thread, a thread it started. Its bird and its agent, and
// what it last said; and what it asks you, with its buttons.
function SpeakerLine({ t, x, qs }: { t: Thread; x: Sub; qs: Question[] }) {
  const r = x.thread!;
  const on = x.state === "running" || x.state === "starting";
  const last = (x.said || []).filter((m) => m.from !== "human" && m.text).at(-1);
  const said = on ? "is working" : saysOf(last || null).line || (last ? saysOf(last).text.split("\n")[0] : "") || x.result || (x.state === "needs" ? "needs you" : r.title || "");
  const asks = qs.filter((q) => q.post === r.id);
  const own = useApp((s) => s.data?.questions);
  const open = asks.length ? asks : (own || []).filter((q) => q.post === r.id && !q.answered);
  return (
    <>
      <a className="cm-kid is-speaker" href={threadHref(t.id)} data-chat-speaker={r.id} title={r.title || x.name}>
        <Face t={r} size="av--xs" />
        <b className="cm-nm" style={hueOf(r)}>
          {r.label || x.name}
        </b>
        <Tag agent={r.agent} />
        <span className="cm-cut">{plainMentions(said.replace(/\*\*|`/g, ""))}</span>
        {on ? <i className="pulse" /> : <Ago at={x.at} />}
      </a>
      {open.map((q) => (
        <div className="cm-kid-ask" key={q.id}>
          <AskBlock q={q} />
        </div>
      ))}
    </>
  );
}

// The thread itself, under its message: its title and how long it is, its branch and how many files it changed.
function ThreadBox({ t, speakers }: { t: Thread; speakers: Sub[] }) {
  const n = typeof t.messages === "number" ? t.messages : (t.messages || []).length;
  const pr = prOf(t);
  const branch = t.branch && t.branch !== "main" && t.branch !== "master" ? t.branch : "";
  const size = t.stats?.files ? plural(t.stats.files, "file") : "";
  const done = pr && !pr.open ? `#${pr.g?.number || ""} ${pr.g?.state || "closed"}` : "";
  const small = [branch, size, done].filter(Boolean).join(", ");
  return (
    <a className="cm-box" href={threadHref(t.id)}>
      <span>
        <b className="cm-cut">
          <Hl text={t.title || t.label || "Untitled thread"} />
        </b>
        {n ? <em>{plural(n, "message")}</em> : null}
        {speakers.length ? (
          <span className="cm-faces">
            <Face t={t} size="av--xs" />
            {speakers.slice(0, 3).map((x) => (
              <Face key={x.id} t={x.thread!} size="av--xs" />
            ))}
          </span>
        ) : null}
      </span>
      {small ? <small className="cm-cut">{small}</small> : null}
    </a>
  );
}

// On the message you point at: open it, stop it, pin it, archive it.
function Tools({ t }: { t: Thread }) {
  const name = t.title || t.label || "this thread";
  return (
    <span className="cm-tools">
      <a className="icon-btn" href={threadHref(t.id)} title="Open the thread" aria-label={`Open ${name}`}>
        <Icon name="comment" />
      </a>
      {showsLive(t) && stoppable(t) ? <StopButton s={t} className="icon-btn" /> : null}
      <button className={`icon-btn${t.pinned ? " is-on" : ""}`} type="button" title={t.pinned ? "Unpin" : "Pin"} aria-label={`${t.pinned ? "Unpin" : "Pin"} ${name}`} onClick={() => void pinThread(t.id, !t.pinned)}>
        <Icon name="pin" />
      </button>
      {archivable(t) ? (
        <button className="icon-btn" type="button" title="Archive" aria-label={`Archive ${name}`} data-chat-archive={t.id} onClick={() => void archiveThread(t.id, true, true)}>
          <Icon name="archive" />
        </button>
      ) : null}
    </span>
  );
}

// A thread you just started, until it has its thread: what it's doing, or why it couldn't start.
function StartingMessage({ l }: { l: Launch }) {
  return (
    <article className="cm-msg" data-chat-launch={l.id}>
      <p className="cm-ref">
        <YouAvatar size="av--xs" />
        <b>You</b>
        <span className="cm-cut">{plainMentions(l.prompt.split("\n")[0])}</span>
      </p>
      <Avatar agent={l.agent} />
      <div className="cm-body">
        <header>
          <b>{agentOf(l.agent).name}</b>
          <time dateTime={l.at}>{clock(l.at)}</time>
        </header>
        <LaunchState launch={l} />
      </div>
    </article>
  );
}

/* ---------- the open thread ---------- */

function ChatThread({ id, close }: { id: string; close: () => void }) {
  const o = useOpenThread(id);
  const detail = o?.detail || null;
  const rowUnread = useApp((s) => !!(s.rows[id]?.unread || s.more[id]?.unread));
  useReadInView(id, !!(detail?.unread || rowUnread));
  // Its whole conversation, not its last three.
  useLayoutEffect(() => {
    setThreadUi({ convoAll: true });
    return () => resetThreadUi();
  }, [id]);
  const t = detail as unknown as ThreadX | null;
  const shut = (
    <button className="icon-btn" type="button" title="Close the thread" aria-label="Close the thread" data-chat-close onClick={close}>
      <Icon name="x" />
    </button>
  );
  return (
    <section className="cm-thread" aria-label="Thread">
      <header className="cm-head">
        <h2 className="cm-title" title={t?.title || undefined}>
          <span className="cm-ico">
            <Icon name="comment" />
          </span>
          <span className="cm-cut">{t ? <Hl text={t.title || t.label} /> : "Thread"}</span>
        </h2>
        {t ? <StatusChip thread={t} /> : null}
        <span className="cm-acts">
          {t ? (
            <>
              <ArchiveIcon s={t} />
              <a className="icon-btn" href={threadHref(id)} title="Open its page: its changes, files, terminal and the rest" aria-label="Open its page" onClick={(e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && toPage()}>
                <Icon name="maximize" />
              </a>
            </>
          ) : null}
          {shut}
        </span>
      </header>
      {!detail ? (
        <p className="wb-note muted">{o?.gone ? "This thread isn't on agentbook any more." : "Loading…"}</p>
      ) : detail.talk ? (
        <p className="wb-note">
          <b>{detail.title}</b> is a thread of yours with several agents.{" "}
          <a href={threadHref(id)} onClick={() => toPage()}>
            Open it
          </a>
        </p>
      ) : (
        <OpenConvo detail={detail} look="cm-convo" />
      )}
    </section>
  );
}
