// A feed (q/feed), as every page with one shows it: the Feed, People, and an agent's, a workspace's and a group's
// page. Its bar (ScopeBar.tsx: the app's mode, then its Status menu and the other menus the page has, and its sort)
// with "N new" in it as more comes in; then the list in the app's mode (lib/app-mode.ts): cards, compact rows in one
// card, a wall of pictures, one a post, a board, the inbox, the workbench or the chat (People has the first three); more
// as you scroll. The Workbench's bar is in the top bar's middle, so the window has one bar above its rail, and with no
// title there (its rail has the mode, and its page menu is a ⌂); a phone's top bar has no room, and it's a row under
// it. `empty`: what it says with nothing in it, which is each page's to say. `always`: the bar's menus and `acts` show
// with nothing listed too; else once something is (or it narrows), and until then the bar is the mode alone. `compose`:
// what a thread started in the Workbench or the chat goes with (the page's group, or its agent), null where none can
// start.
import { useEffect, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { NARROW, useChrome, useMedia } from "../lib/chrome.ts";
import { MODE_KEY } from "../lib/app-mode.ts";
import { FEED_N, loadFeed, showFresh, useFeedList } from "../lib/feed.ts";
import { usePref } from "../lib/hooks.ts";
import { openOver, overOf } from "../lib/route.ts";
import type { FeedList, FPostRow, LaunchRow as Launch, PageRow, TaskRow, TheirCard, Thread } from "../lib/types.ts";
import { Icon } from "./Icon.tsx";
import { Keyed } from "./Keyed.tsx";
import { ScopeBar, useBarSet } from "./ScopeBar.tsx";
import { FeedCards, FeedMore } from "./ThreadCard.tsx";
import { LaunchRow, PageRowLine } from "./ThreadRow.tsx";
import { feedViewOf, useStreamAsk } from "./bar/scope.ts";
import type { HereName } from "./bar/scope.ts";
import { ArchivedToggle, BoardOpen, FeedBoard } from "../views/feed/Board.tsx";
import { Chat } from "../views/feed/Chat.tsx";
import { CompactOpen, CompactThread } from "../views/feed/CompactThread.tsx";
import { InboxDeck } from "../views/feed/InboxDeck.tsx";
import { PictureWall } from "../views/feed/Wall.tsx";
import { WbGroupBy, Workbench } from "../views/feed/Workbench.tsx";
import { TheirRowLine } from "./people/TheirCard.tsx";
import { TaskRowLine } from "./post/TaskFeedCard.tsx";
import { PostRowLine } from "./post/FeedPostCard.tsx";
import { CodeResultCard } from "./ThreadCard.tsx";
import type { FlowCard } from "../../plugin/shared/api.ts";

// The feed, compact: one row each, in one card, in the server's sorted order (q/feed: 100 at a time when compact,
// more as it scrolls). What a thread needs from you is in a box under its row.
function compactRows(F: FeedList | null): ReactNode[] {
  const recs = (F?.list || []).map((k) => [k, F.records[k]] as const).filter(([, r]) => r);
  const rows = recs
    .filter(([k]) => !k.startsWith("launch:"))
    .map(([k, rec]) => {
      if (k.startsWith("page:")) return { key: k, el: <PageRowLine page={rec as unknown as PageRow} /> };
      if (k.startsWith("their:")) return { key: k, el: <TheirRowLine card={rec as TheirCard} /> };
      if (k.startsWith("task:")) return { key: k, el: <TaskRowLine task={rec as TaskRow} /> };
      if (k.startsWith("fpost:")) return { key: k, el: <PostRowLine fpost={rec as FPostRow} /> };
      if (k.startsWith("result:")) return { key: k, el: <CodeResultCard row={rec as FlowCard} compact /> };
      return { key: k, el: <CompactThread thread={rec as Thread} /> };
    });
  // Each in a box of its own (Keyed), as the stylesheet rules a line between them.
  return [
    ...recs
      .filter(([k]) => k.startsWith("launch:"))
      .map(([k, l]) => (
        <Keyed key={k} k={k}>
          <LaunchRow launch={l as unknown as Launch} />
        </Keyed>
      )),
    ...rows.map((r) => (
      <Keyed key={r.key} k={r.key}>
        {r.el}
      </Keyed>
    )),
  ];
}

// On a phone a row's thread opens over the list (CompactOpen), with nothing to load again as it shuts. The link stays its
// page's, for a new tab.
function openRow(e: MouseEvent) {
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const id = overOf((e.target as Element).closest("a[href]")?.getAttribute("href") || "");
  if (!id) return;
  e.preventDefault();
  openOver(id);
}

// How many it lists in every status: the bar's menus show once there's any.
const listedOf = (F: FeedList | null) => (F ? (F.counts.states.all || 0) + (F.counts.states.hidden || 0) + (F.counts.states.archived || 0) : 0);

export interface StreamCompose {
  group?: string;
  agent?: string;
}
interface StreamProps {
  name: "feed" | HereName;
  id?: string;
  acts?: ReactNode;
  empty: (F: FeedList, status: string) => ReactNode;
  always?: boolean;
  compose?: StreamCompose | null;
}
export function FeedStream(props: StreamProps) {
  const [mode] = usePref(MODE_KEY, "cards");
  return (
    <>
      <Stream {...props} />
      {mode === "board" && props.name !== "people" ? <BoardOpen /> : null}
      {mode === "compact" && props.name !== "people" ? <CompactOpen /> : null}
    </>
  );
}
function Stream({ name, id = "", acts, empty, always = false, compose = {} }: StreamProps) {
  const q = useChrome((c) => c.q);
  const topMid = useChrome((c) => c.topMid);
  const narrow = useMedia(NARROW);
  const [viewKept] = usePref(MODE_KEY, "cards");
  const bar = useBarSet(name);
  const view = feedViewOf(viewKept, name);
  const [archived, setArchived] = useState(false); // the board's Archived column
  const ask = useStreamAsk(name, id, view, q);
  // Compact, Board, Pictures, Inbox, Workbench and Chat ask for 100 at a time, Cards 20.
  const nAt = useRef<{ ask: string; n: number } | null>(null);
  if (nAt.current?.ask !== ask) nAt.current = { ask, n: view !== "cards" ? 100 : FEED_N };
  const n = nAt.current.n;
  const F = useFeedList(ask, n);
  // Out of Cards with the same ask, the rest of the first hundred come.
  const was = useRef(view);
  useEffect(() => {
    if (was.current === view) return;
    was.current = view;
    if (view !== "cards" && F?.ask === ask && F.next && F.list.length < 100) loadFeed(ask, { more: true, n: 100 - F.list.length });
  }, [view, ask, F]);
  const fresh = F?.fresh.length ? (
    <button className="feed-new" type="button" onClick={() => showFresh(n)}>
      <Icon name="up" />
      {F.fresh.length} new
    </button>
  ) : null;
  // The bar heads the list: inside Compact's one card, and on the page's background above cards, pictures, or what it
  // says when there's nothing.
  const menus = always || listedOf(F) > 0 || bar.statusSet || bar.narrowed || !!q;
  const head = (bare: boolean, more: ReactNode = null) => (
    <ScopeBar
      name={name}
      feed={F}
      acts={
        menus ? (
          <>
            {more}
            {acts}
          </>
        ) : null
      }
      bare={bare}
      sticky
      after={fresh}
      empty={!menus}
    />
  );
  // The board lists only threads: with something else on the feed, its columns are empty, not the feed.
  const elsewhere = view === "board" && F ? F.counts.threads + F.counts.pages + F.counts.tasks + F.counts.posts : 0;
  const none = F && !elsewhere && !F.list.some((k) => F.records[k]) ? empty(F, bar.status) : null;
  if (view === "inbox")
    return (
      <>
        {head(true)}
        <InboxDeck feed={F} status={bar.status} here={name !== "feed"} />
      </>
    );
  if (view === "workbench") {
    const more = menus ? (
      <>
        {acts}
        <WbGroupBy />
      </>
    ) : null;
    return (
      <>
        {topMid && !narrow ? createPortal(<ScopeBar name={name} feed={F} acts={more} bare untitled after={fresh} empty={!menus} />, topMid) : <ScopeBar name={name} feed={F} acts={more} bare sticky after={fresh} empty={!menus} />}
        <Workbench feed={F} none={none} compose={compose} />
      </>
    );
  }
  // The chat has no bar: its chips are the filters.
  if (view === "chat") return <Chat name={name} feed={F} compose={compose} />;
  if (view === "board")
    return (
      <>
        {head(true, <ArchivedToggle feed={F} on={archived} set={setArchived} />)}
        <FeedBoard name={name} id={id} feed={F} none={none} archived={archived} />
      </>
    );
  if (view === "pictures")
    return (
      <>
        {head(true)}
        {none || (F && <PictureWall feed={F} />)}
        <FeedMore feed={F} />
      </>
    );
  if (view === "compact") {
    const rows = compactRows(F);
    if (rows.length)
      return (
        <>
          <section className="card feed-rows" aria-label="Threads" onClick={openRow}>
            {head(false)}
            {rows}
          </section>
          <FeedMore feed={F} />
        </>
      );
    return (
      <>
        {head(true)}
        {none}
      </>
    );
  }
  return (
    <>
      {head(true)}
      {none || <FeedCards feed={F} />}
    </>
  );
}
