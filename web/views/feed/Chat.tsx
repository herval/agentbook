// The Chat mode (lib/app-mode.ts, mocked in mockups/chat-threads), as a messages app has one: your
// threads down the side, each by its title with the last thing said in it, the latest on top; and beside them one
// conversation (ChatConvo.tsx), whose box writes to it. With none open that side is a new thread's, as the pencil's is.
// On a phone there's the list, its pencil a round button over the bottom right as the Feed's is, and then the
// conversation in its place.
//
// Chat is for what was said. What a thread did (its branch, pull request, changes, steps, terminal) is in the Workbench,
// which shows the same threads by workspace and how they're going: the button in a conversation's head opens it there.
//
// The chips over the list are the Feed's filters (lib/chat.ts), so they're in the address and the new thread's box
// follows them; on a group's, a workspace's or an agent's page, they narrow its own threads. What's open is in the
// address too (&open=<thread>, launch:<id> while it starts, or new), and in this mode any thread's address opens it
// here (route.ts inMode). Opening one reads it.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { ReactNode, UIEvent } from "react";
import { hiddenAgent, threadName, workspaces } from "../../lib/agents.ts";
import { filtersOf, firstOpen, inOrder, lastLine, placeOf, samePlace } from "../../lib/chat.ts";
import type { ChatPlace, LastLine } from "../../lib/chat.ts";
import { NARROW, useMedia } from "../../lib/chrome.ts";
import { feedMore, feedMoreBusy } from "../../lib/feed.ts";
import { openInWorkbench } from "../../lib/feed-view.ts";
import { usePref } from "../../lib/hooks.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { copyShareLink } from "../../lib/links.ts";
import { markAllRead, markUnread, useReadInView, useUnreadCounts } from "../../lib/read.ts";
import { go, NO_SCOPE, openHref, openOn, pushHash, replaceHash, scopeHref, threadHref, threadPageHref, useRoute } from "../../lib/route.ts";
import { agentOf, getApp, useApp } from "../../lib/store.ts";
import type { AppState } from "../../lib/store.ts";
import { showsAsLive, showsAsNeeds } from "../../lib/sub-status.ts";
import { subsOf } from "../../lib/subs.ts";
import { useOpenThread } from "../../lib/thread.ts";
import { toast } from "../../lib/toast.ts";
import type { AgentRow, FeedList, LaunchRow as Launch, Question, Scope, Thread } from "../../lib/types.ts";
import { Avatar, ThingFace } from "../../components/Avatar.tsx";
import { ComposeFab, Composer } from "../../components/Composer.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { IconName } from "../../components/Icon.tsx";
import { Loading } from "../../components/Loading.tsx";
import { Menu } from "../../components/Menu.tsx";
import { ModePicker } from "../../components/ModePicker.tsx";
import type { StreamCompose } from "../../components/FeedStream.tsx";
import { useBarSet, useChipsSync } from "../../components/ScopeBar.tsx";
import { HERE, narrowHere } from "../../components/bar/scope.ts";
import type { HereName } from "../../components/bar/scope.ts";
import { LaunchState } from "../../components/ThreadCard.tsx";
import { Ago } from "../../components/Time.tsx";
import { fixedAgent } from "../../components/bar/presets.tsx";
import { ThreadShare } from "../../components/people/Share.tsx";
import { threadQs } from "../../components/post/Ask.tsx";
import { Hl } from "../../components/post/util.tsx";
import { watchRoutine } from "../../components/routines/routines.ts";
import { archivable, archiveThread, pinnable, pinThread } from "../../components/thread/Actions.tsx";
import type { ThreadX } from "../../components/thread/types.ts";
import { DoingNow, Dots, Face } from "./chat-parts.tsx";
import { ChatConvo, Said, whereIs } from "./ChatConvo.tsx";
import { OpenConvo } from "./Workbench.tsx";
import { isRun } from "../../components/pipelines/RunRow.tsx";

const threadsOf = (F: FeedList | null) => (F?.list || []).filter((k) => k.startsWith("thread:")).map((k) => F.records[k] as Thread | undefined).filter((t): t is Thread => !!t);
const startingOf = (F: FeedList | null) => (F?.list || []).filter((k) => k.startsWith("launch:")).map((k) => F.records[k] as unknown as Launch | undefined).filter((l): l is Launch => !!l && !l.post);
const needsYou = (t: Thread, s: AppState = getApp()) => showsAsNeeds(t, s) || (t.open_questions || 0) > 0;
const NONE: Question[] = [];
// The question a thread waits on: its own come with its record, a guest's are the page's.
const askOf = (t: Thread, all: Question[]): Question | null => {
  const own = (t as Thread & { questions?: Question[] }).questions;
  return firstOpen(threadQs(t, Array.isArray(own) ? own : all));
};
const firstLine = (l: Launch) => plainMentions((l.prompt || "").split("\n")[0]) || "New thread";

// Open a thread in the chat (or "new", or nothing): a step Back can undo, unless it only follows what was there.
// From any other screen, in the Feed's.
function openHere(id: string, replace = false) {
  const href = openHref(getApp().route, id);
  if (replace) replaceHash(href);
  else pushHash(href);
}
const close = () => openHere("");

// What each thread starting here came from, for it to show as that until its conversation is in.
const startOf = new Map<string, Launch>();

export function Chat({ name, feed: F, compose }: { name: "feed" | HereName; feed: FeedList | null; compose: StreamCompose | null }) {
  const open = openOn(useRoute());
  const narrow = useMedia(NARROW);
  const launch = open.startsWith("launch:") ? open.slice(7) : "";
  const thread = open === "new" || launch ? "" : open;
  useChipsSync(name, F);
  // Esc shuts what's open, when you aren't typing and no menu is open.
  useEffect(() => {
    if (!open) return;
    // Looked for before anyone hears the key: an open menu is gone by the time it gets here.
    let menu = false;
    const before = () => void (menu = !!document.querySelector(".fb-menu, .pk-menu, .mp-list, [role=dialog]"));
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || menu) return;
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable], ab-box, [role=menu], [role=dialog]")) return;
      close();
    };
    window.addEventListener("keydown", before, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", before, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className={`cm${narrow ? " cm--one" : ""}`}>
      {narrow && open ? null : <List name={name} feed={F} open={open} narrow={narrow} compose={compose} />}
      {thread ? <ChatThread key={thread} id={thread} /> : launch ? <ChatLaunch key={launch} id={launch} feed={F} /> : narrow && !open ? null : compose ? <NewThread asked={open === "new"} compose={compose} /> : <section className="cm-pane" />}
    </div>
  );
}

/* ---------- the list ---------- */

// Beside another screen (SideColumn.tsx).
export const ChatSide = ({ feed }: { feed: FeedList | null }) => <List name="feed" feed={feed} open="" narrow={false} compose={{}} />;

function List({ name, feed: F, open, narrow, compose }: { name: "feed" | HereName; feed: FeedList | null; open: string; narrow: boolean; compose: StreamCompose | null }) {
  const all = useApp((s) => s.data?.questions) || NONE;
  const threads = threadsOf(F);
  // A subthread's state shows on its parent (sub-status.ts).
  useApp((s) => threads.map((t) => `${needsYou(t, s) ? "n" : ""}${showsAsLive(t, s) ? "l" : ""}`).join());
  const rows = inOrder(
    threads.map((t) => {
      const ask = askOf(t, all);
      return { t, ask, last: lastLine(t, ask, subsOf(t)) };
    }),
  );
  const starting = startingOf(F).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 600 && F?.next && !feedMoreBusy()) feedMore();
  };
  // The open one's row is in view: the list scrolls to it, never the page (scrollIntoView would scroll both).
  const box = useRef<HTMLDivElement>(null);
  const listed = rows.some((r) => r.t.id === open);
  useEffect(() => {
    const row = box.current?.querySelector<HTMLElement>("[aria-current]");
    if (!row) return;
    const b = box.current.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    if (r.top < b.top) box.current.scrollTop -= b.top - r.top + 8;
    else if (r.bottom > b.bottom) box.current.scrollTop += r.bottom - b.bottom + 8;
  }, [open, listed]);
  return (
    <aside className="cm-list" aria-label="Threads">
      <header className="cm-list-h">
        {narrow ? (
          <div className="lh-title">
            <ModePicker />
          </div>
        ) : (
          <ModePicker />
        )}
        <ReadAll name={name} />
        {narrow || !compose ? null : (
          <button className="icon-btn" type="button" title="New thread" aria-label="New thread" data-chat-new="" onClick={() => openHere("new")}>
            <Icon name="pencil" />
          </button>
        )}
      </header>
      <Chips name={name} />
      <div className="cm-rows" ref={box} onScroll={onScroll}>
        {starting.map((l) => (
          <StartingRow key={l.id} l={l} on={open === `launch:${l.id}`} />
        ))}
        {rows.map(({ t, last }) => (
          <Row key={t.id} t={t} who={last.who} text={last.text} at={last.at} on={t.id === open} />
        ))}
        {!F ? <p className="cm-none">Loading…</p> : rows.length || starting.length ? null : <NoRows name={name} />}
        {F?.next ? (
          <button className="cm-more" type="button" onClick={feedMore}>
            {feedMoreBusy() ? "Loading…" : "Show older"}
          </button>
        ) : null}
      </div>
      {narrow && compose ? <ComposeFab data-chat-new="" onClick={() => openHere("new")} /> : null}
    </aside>
  );
}
const isIn = (name: "feed" | HereName, id: string, r: Thread) => (name === "group" ? r.group === id : name === "workspace" ? (r.workspaces || []).includes(id) : r.agent === id);

// The unread ones read at once, while there are any (what needs you stays).
function ReadAll({ name }: { name: "feed" | HereName }) {
  const { updates } = useUnreadCounts();
  const id = useRoute().id || "";
  // On a group's, a workspace's or an agent's page, its own.
  const own = useApp((s) => (name === "feed" ? "" : Object.values(s.rows).filter((r) => r.mine !== false && r.unread && r.effective !== "needs" && !r.archived && !r.hidden && isIn(name, id, r)).map((r) => r.id).join()));
  if (name === "feed" ? !updates : !own) return null;
  return (
    <button className="icon-btn" type="button" title="Mark all read" aria-label="Mark all read" data-chat-read="" onClick={() => void markAllRead(own ? own.split(",") : undefined)}>
      <Icon name="check" />
    </button>
  );
}
function NoRows({ name }: { name: "feed" | HereName }) {
  const { scope, status } = useBarSet(name);
  const q = new URLSearchParams(useApp((s) => s.feed?.ask) || "").get("q");
  return <p className="cm-none">{q ? "No threads match." : status === "needs" ? "Nothing needs you." : name !== "feed" || Object.values(scope).some((x) => x.length) || status !== "all" ? "No threads here yet." : "No threads yet."}</p>;
}

// What the list is narrowed to: what needs you, or a workspace, a group or an agent with no workspace to pick, each
// with a thread in it. Filters picked in another view that no one chip is have a chip while they're on. On a group's, a
// workspace's or an agent's page the chips are what its bar narrows by (HERE), each kind once there are two to tell
// apart, and any agent with a thread there is one.
function Chips({ name }: { name: "feed" | HereName }) {
  const { scope, status } = useBarSet(name);
  const id = useRoute().id || "";
  const data = useApp((s) => s.data);
  const rows = useApp((s) => s.rows);
  const more = useApp((s) => s.more);
  const [, keepScope] = usePref<Scope>("feedScope", NO_SCOPE);
  const [, keepStatus] = usePref("feedFilter", "all");
  const by = name === "feed" ? null : HERE[name];
  const dms = useMemo(() => ((data?.agents || []) as AgentRow[]).filter((a) => (by || (a.mine !== false && fixedAgent(a) && !a.gone)) && !hiddenAgent(a)), [data?.agents, by]);
  const here = placeOf(scope, status, new Set(dms.map((a) => a.id)));
  const mine = useMemo(() => {
    return Object.values(rows).filter((r) => (by ? isIn(name, id, r) : r.mine !== false) && !r.archived && !r.hidden);
  }, [rows, name, id, by]);
  const needs = useMemo(() => mine.filter((t) => t.mine !== false && !t.started_from && !t.guest_of && needsYou(t)).length, [mine, more]);
  const named = (kind: ChatPlace["kind"], list: { id: string; name?: string | null }[], has: (r: Thread, id: string) => boolean) => {
    if (by && !by.includes(({ ws: "workspace", group: "group", dm: "agent" } as const)[kind as "ws" | "group" | "dm"])) return [];
    const chips = list
      .filter((x) => samePlace({ kind, id: x.id }, here) || mine.some((r) => has(r, x.id)))
      .map((x) => ({ p: { kind, id: x.id } as ChatPlace, name: x.name || "Untitled", of: x }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
    return by && chips.length < 2 && !chips.some((x) => samePlace(x.p, here)) ? [] : chips;
  };
  const chips = [
    ...named("ws", workspaces(), (r, id) => (r.workspaces || []).includes(id)),
    ...named("group", (data?.groups || []).filter((g) => !g.archived), (r, id) => r.group === id),
    ...named("dm", dms, (r, id) => r.agent === id),
  ];
  // The filters in the address, as a step Back can undo, and kept in this browser as any are. What's open stays.
  const goTo = useCallback(
    (p: ChatPlace) => {
      const to = filtersOf(p);
      const r = getApp().route;
      if (name !== "feed") return narrowHere(r, to.scope, to.status);
      // Beside another screen the list narrows, and the screen stays.
      if (r.name === "feed") pushHash(scopeHref("feed", to.scope, to.status, r.sort ?? null, r.open ?? null));
      keepScope(to.scope);
      keepStatus(to.status);
    },
    [name, keepScope, keepStatus],
  );
  const chip = (p: ChatPlace, name: string, face: React.ReactNode = null, n = 0) => (
    <button key={`${p.kind}:${p.id}`} className="cm-chip" type="button" data-chat-place={`${p.kind}:${p.id}`} aria-pressed={samePlace(p, here)} onClick={() => goTo(p)}>
      {face}
      {name}
      {n ? <em className="cm-n">{n}</em> : null}
    </button>
  );
  // The one that's on is in view.
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const on = box.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!on) return;
    const b = box.current;
    if (on.offsetLeft < b.scrollLeft + 12) b.scrollLeft = on.offsetLeft - 12;
    else if (on.offsetLeft + on.offsetWidth > b.scrollLeft + b.clientWidth - 12) b.scrollLeft = on.offsetLeft + on.offsetWidth - b.clientWidth + 12;
  }, [here.kind, here.id]);
  return (
    <div className="cm-chips" role="group" aria-label="Show" ref={box}>
      {chip({ kind: "all", id: "" }, "All")}
      {here.kind === "mixed" ? chip(here, "Filtered", <Icon name="funnel" />) : null}
      {chip({ kind: "needs", id: "" }, "Needs you", null, needs)}
      {chips.map((x) => chip(x.p, x.name, x.p.kind === "group" ? <ThingFace kind="group" of={x.of as { id: string }} className="cm-emo" /> : x.p.kind === "dm" ? <Avatar agent={x.p.id} size="av--xs" /> : null))}
    </div>
  );
}

// Memoized, as the feed's cards are: an update of the page changes a thread or two, and only those draw again.
const Row = memo(function Row({ t, who, text, at, on }: { t: Thread; who: LastLine["who"]; text: string; at: string; on: boolean }) {
  const needs = useApp((s) => needsYou(t, s));
  const live = useApp((s) => showsAsLive(t, s)) && !needs;
  const unread = !!t.unread && !on;
  return (
    <a
      className={`cm-row${on ? " is-on" : ""}${unread || needs ? " is-unread" : ""}`}
      href={threadHref(t.id)}
      data-chat-thread={t.id}
      data-chat-at={at}
      aria-current={on ? "true" : undefined}
    >
      <Face t={t} />
      <span className="cm-row-t">
        <b className="cm-cut">
          <Hl text={t.title || threadName(t)} />
        </b>
        {live ? (
          <small className="is-live">
            <Dots />
            <DoingNow t={t} />
          </small>
        ) : (
          <small>
            <span className="cm-cut">
              {who === "you" ? (t.mine === false ? `@${t.owner}: ` : "You: ") : ""}
              {plainMentions(text) || whereIs(t)}
            </span>
          </small>
        )}
      </span>
      <span className="cm-row-r">
        <span>
          {t.pinned ? <Icon name="pin" /> : null}
          <Ago at={at} />
        </span>
        {needs ? (
          <em className="cm-n" title="Needs you">
            {Math.max(1, t.open_questions || 0)}
          </em>
        ) : unread ? (
          <i className="cm-dot" title="Unread" />
        ) : null}
      </span>
    </a>
  );
});

const startState = (l: Launch) => (l.error ? "Couldn't start" : l.waiting ? `Waits for ${l.waiting}` : "Starting");
function StartingRow({ l, on }: { l: Launch; on: boolean }) {
  return (
    <button className={`cm-row${on ? " is-on" : ""}${l.error ? " is-unread" : ""}`} type="button" data-chat-launch={l.id} aria-current={on ? "true" : undefined} onClick={() => openHere(`launch:${l.id}`)}>
      <Avatar agent={l.agent} />
      <span className="cm-row-t">
        <b className="cm-cut">{firstLine(l)}</b>
        <small className={l.error || l.waiting ? undefined : "is-live"}>
          {l.error || l.waiting ? null : <Dots />}
          <span className="cm-cut">{startState(l)}</span>
        </small>
      </span>
      <span className="cm-row-r">
        <span>
          <Ago at={l.at} />
        </span>
        {l.error ? (
          <em className="cm-n" title="Needs you">
            1
          </em>
        ) : null}
      </span>
    </button>
  );
}

/* ---------- beside it ---------- */

// The way back to the list, on a phone, with how many others need you.
function BackButton() {
  const narrow = useMedia(NARROW);
  if (!narrow) return null;
  return (
    <button className="icon-btn cm-back" type="button" title="Back" aria-label="Back" data-chat-close="" onClick={close}>
      <Icon name="back" />
    </button>
  );
}

// A thread to start. With nothing open it's what the chat shows beside the list.
function NewThread({ asked, compose }: { asked: boolean; compose: StreamCompose }) {
  const pane = useRef<HTMLElement>(null);
  useEffect(() => {
    if (asked) pane.current?.querySelector<HTMLElement>("[data-draft]")?.focus();
  }, [asked]);
  return (
    <section className="cm-pane cm-new" aria-label="New thread" ref={pane}>
      <header className="cm-head">
        <BackButton />
        <h2 className="cm-title">New thread</h2>
      </header>
      <div className="cm-convo" />
      <div className="cm-reply">
        <Composer {...compose} box="New message" onStarted={(lid) => openHere(lid ? `launch:${lid}` : "", true)} onOwn={(id) => openHere(id, true)} />
      </div>
    </section>
  );
}

// One you just started, until it has its thread: what you said, and what it's doing or why it couldn't start.
function Starting({ l }: { l: Launch }) {
  return (
    <>
      <header className="cm-head">
        <BackButton />
        <Avatar agent={l.agent} />
        <div className="cm-title">
          <h2 className="cm-cut">{firstLine(l)}</h2>
          <p className="cm-cut">{agentOf(l.agent).name}</p>
        </div>
      </header>
      <div className="cm-convo">
        <div className="cm-in">
          <Said who="you">{plainMentions(l.prompt || "")}</Said>
          {l.error || l.waiting ? (
            <div className="cm-say cm-card">
              <LaunchState launch={l} />
            </div>
          ) : (
            <div className="cm-say cm-typing">
              <span className="cm-bub">
                <Dots />
                Starting
              </span>
            </div>
          )}
        </div>
      </div>
      {/* Where its box will be, so nothing moves once it has its thread. */}
      <div className="cm-reply" aria-hidden="true">
        <div className="wb-replycard cm-nobox" />
      </div>
    </>
  );
}
function ChatLaunch({ id, feed: F }: { id: string; feed: FeedList | null }) {
  const l = useApp((s) => (s.data?.launches || []).find((x) => x.id === id)) || (F?.records[`launch:${id}`] as unknown as Launch | undefined);
  useEffect(() => {
    if (!l?.post) return;
    startOf.set(l.post, l);
    openHere(l.post, true);
  }, [l?.post]);
  return (
    <section className="cm-pane cm-thread" aria-label="Thread">
      {l ? (
        <Starting l={l} />
      ) : (
        <header className="cm-head">
          <BackButton />
          <h2 className="cm-title">Starting…</h2>
        </header>
      )}
    </section>
  );
}

// What else a conversation's head does: Pin, Mark unread and Copy link, in a menu. On a phone its other buttons are in
// there too, so its title has the room.
function HeadMenu({ t, children }: { t: Thread; children?: ReactNode }) {
  const routine = watchRoutine(t);
  const pin = async () => {
    const on = !t.pinned;
    if (await pinThread(t.id, on)) toast(on ? "Pinned." : "Unpinned.");
  };
  // It shows as unread in the list, so that's where this goes.
  const unread = async () => {
    if (await markUnread(t.id, { label: t.title || undefined })) close();
  };
  return (
    <Menu className="cm-menu" label="More" title="More" button={<Icon name="dots" />}>
      {(shut) => (
        <div onClick={shut}>
          {pinnable(t) ? <HeadItem icon="pin" name={t.pinned ? "Unpin" : "Pin"} id="pin" run={() => void pin()} /> : null}
          {t.archived || t.hidden ? null : <HeadItem icon="mail" name="Mark unread" id="unread" run={() => void unread()} />}
          {routine ? <HeadItem icon="eye" name={routine.label} id="routine" run={() => void routine.run()} /> : null}
          <HeadItem icon="link" name="Copy link" id="link" run={() => void copyShareLink("thread", t.id)} />
          {children}
        </div>
      )}
    </Menu>
  );
}
const HeadItem = ({ icon, name, id, run }: { icon: IconName; name: string; id: string; run: () => void }) => (
  <button className="fb-row" type="button" role="menuitem" data-chat-do={id} onClick={run}>
    <Icon name={icon} />
    <span className="fb-nm">{name}</span>
  </button>
);
// A conversation's buttons. One with several agents isn't in the Workbench: who's in it is on its page.
function HeadActs({ t }: { t: Thread }) {
  const narrow = useMedia(NARROW);
  const archive = async () => {
    if ((await archiveThread(t.id, !t.archived, true)) && !t.archived) close();
  };
  const acts: { icon: IconName; name: string; id: string; run: () => void }[] = [
    t.talk
      ? {
          icon: "maximize",
          name: "Open page",
          id: "page",
          run: () => go(threadPageHref(t.id)),
        }
      : { icon: "split", name: "Open in Workbench", id: "workbench", run: () => openInWorkbench(t.id) },
    ...(archivable(t) ? [{ icon: "archive" as const, name: t.archived ? "Unarchive" : "Archive", id: "archive", run: () => void archive() }] : []),
  ];
  return (
    <span className="cm-acts">
      <ThreadShare s={t} small />
      {narrow
        ? null
        : acts.map((a) => (
            <button key={a.id} className="icon-btn" type="button" title={a.name} aria-label={a.name} data-chat-do={a.id} onClick={a.run}>
              <Icon name={a.icon} />
            </button>
          ))}
      <HeadMenu t={t}>{narrow ? acts.map((a) => <HeadItem key={a.id} {...a} />) : null}</HeadMenu>
    </span>
  );
}

function ChatThread({ id }: { id: string }) {
  const o = useOpenThread(id);
  const detail = o?.detail || null;
  const rowUnread = useApp((s) => !!(s.rows[id]?.unread || s.more[id]?.unread));
  useReadInView(id, !!(detail?.unread || rowUnread));
  const t = detail as unknown as ThreadX | null;
  const start = startOf.get(id);
  if (!t && start && !o?.gone)
    return (
      <section className="cm-pane cm-thread" aria-label="Thread">
        <Starting l={start} />
      </section>
    );
  // Until its session has your first message, what you started it with is its title too.
  const first = t && start && !(detail.messages || []).length ? start : null;
  return (
    <section className="cm-pane cm-thread" aria-label="Thread">
      <header className="cm-head">
        <BackButton />
        {t ? <Face t={t} /> : null}
        <div className="cm-title">
          <h2 className="cm-cut" title={t?.title || undefined}>
            {first ? firstLine(first) : t ? <Hl text={t.title || threadName(t)} /> : o?.gone ? "Thread deleted" : null}
          </h2>
          {t ? <p className="cm-cut">{whereIs(t)}</p> : null}
        </div>
        {t ? <HeadActs t={t} /> : null}
      </header>
      {isRun(t) ? <OpenConvo key={id} detail={detail} /> : t ? <ChatConvo key={id} detail={detail} first={first?.prompt || ""} /> : o?.gone ? null : <Loading />}
    </section>
  );
}
