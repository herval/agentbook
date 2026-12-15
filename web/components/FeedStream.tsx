// A feed (q/feed), as every page with one shows it: the Feed, People, and an agent's, a workspace's and a group's
// page. Its filter bar (ScopeBar.tsx: its Status menu, and the other menus the page has, its sort and how it shows)
// with "N new" in it as more comes in; then the list as cards, compact rows in one card, or pictures (agentbook.feedView,
// one for every feed; the Feed has its board, inbox, workbench and chat too); more as you scroll. The Workbench's and the chat's bar is in
// the top bar's middle, so the window has one bar above its rail, and with no title there ("Feed" by the wordmark says
// nothing: its page menu is a ⌂ among the others); a phone's top bar has no room, and it's a row under it. `empty`:
// what it says with nothing in it, which is each page's to say. `always`: the bar shows with nothing listed too; else
// once something is (or it narrows).
import { useRef } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { agentName, threadName } from "../lib/agents.ts";
import { NARROW, useChrome, useMedia } from "../lib/chrome.ts";
import { FEED_N, showFresh, useFeedList } from "../lib/feed.ts";
import { ago, hueVars, pageStyle } from "../lib/format.ts";
import { usePref } from "../lib/hooks.ts";
import { pageHref, threadHref, useRoute } from "../lib/route.ts";
import type { FeedList, FPostRow, LaunchRow as Launch, PageRow, TaskRow, TheirCard, Thread } from "../lib/types.ts";
import { Avatar, ThingFace } from "./Avatar.tsx";
import { Icon } from "./Icon.tsx";
import { Keyed } from "./Keyed.tsx";
import { ScopeBar, useBarSet } from "./ScopeBar.tsx";
import { FeedCards, FeedMore } from "./ThreadCard.tsx";
import { LaunchRow, PageRowLine } from "./ThreadRow.tsx";
import { feedSort, feedViewOf, hereSort, useStreamAsk } from "./bar/scope.ts";
import type { FeedSort, HereName } from "./bar/scope.ts";
import { FeedBoard } from "../views/feed/Board.tsx";
import { Chat } from "../views/feed/Chat.tsx";
import { CompactThread } from "../views/feed/CompactThread.tsx";
import { InboxDeck } from "../views/feed/InboxDeck.tsx";
import { WbGroupBy, Workbench } from "../views/feed/Workbench.tsx";
import { TheirRowLine } from "./people/TheirCard.tsx";
import { TaskRowLine } from "./post/TaskFeedCard.tsx";
import { PostRowLine, postHref } from "./post/FeedPostCard.tsx";
import { fileData, isPicFile, openOnClick } from "./thread/FileChip.tsx";
import { Attachment } from "./thread/Results.tsx";
import { PageThumb } from "./visual/PageThumb.tsx";

function By({ r }: { r: Thread }) {
  return (
    <a className="gal-c" href={threadHref(r.id)}>
      <Avatar agent={r.agent} size="av--xs" />
      <span>
        <b>{r.title || threadName(r)}</b>
        <small>{agentName(r.agent, r.title ? r.label : null)}</small>
      </span>
    </a>
  );
}
// The feed as pictures: every picture its threads posted, their charts and diagrams,
// and the pages it lists, newest first, a tile each saying whose it is. A picture opens in the viewer, its arrows
// going through all of them; its caption opens its thread.
function galleryTiles(F: FeedList | null, sort: FeedSort): ReactNode[] {
  const tiles: { at: string; el: ReactNode }[] = [];
  for (const k of F?.list || []) {
    const rec = F.records[k];
    if (!rec) continue;
    if (k.startsWith("thread:")) {
      const r = rec as Thread;
      for (const f of (r.last_pictures || []).filter(isPicFile)) {
        const url = `/api/files/${encodeURIComponent(f.id)}`;
        const at = f.at || r.updated;
        tiles.push({
          at,
          el: (
            <figure key={`p:${f.id}`} className="gal-t" style={hueVars(r.agent)}>
              <a className="gal-pic" href={url} target="_blank" rel="noopener" title={f.title || f.name} {...fileData(f)} onClick={openOnClick}>
                <img src={url} alt={f.title || f.name} loading="lazy" decoding="async" />
              </a>
              <figcaption>
                <By r={r} />
                <time>{ago(at)}</time>
              </figcaption>
            </figure>
          ),
        });
      }
      for (const [id, a] of Object.entries(r.attachments || {})) {
        if (a.type !== "chart" && a.type !== "diagram") continue;
        const at = a.updated || r.updated;
        tiles.push({
          at,
          el: (
            <figure key={`a:${r.id}:${id}`} className="gal-t gal-t--w" style={hueVars(r.agent)}>
              <div className="gal-w">
                <Attachment a={a} s={r} />
              </div>
              <figcaption>
                <By r={r} />
                <time>{ago(at)}</time>
              </figcaption>
            </figure>
          ),
        });
      }
    } else if (k.startsWith("fpost:")) {
      const r = rec as unknown as FPostRow;
      r.images.forEach((m, i) =>
        tiles.push({
          at: r.moved,
          el: (
            <figure key={`${k}:${i}`} className="gal-t" style={r.poster.agent ? hueVars(r.poster.agent) : undefined}>
              <a className="gal-pic" href={m.url} target="_blank" rel="noopener" title={m.caption || r.title}>
                <img src={m.url} alt={m.caption || r.title} loading="lazy" decoding="async" />
              </a>
              <figcaption>
                <a className="gal-c" href={postHref(r.id)}>
                  <span>
                    <b>{m.caption || r.title}</b>
                    <small>{r.poster.name}</small>
                  </span>
                </a>
                <time>{ago(r.moved)}</time>
              </figcaption>
            </figure>
          ),
        }),
      );
    } else if (k.startsWith("page:")) {
      const r = rec as unknown as PageRow;
      tiles.push({
        at: r.moved || r.updated,
        el: (
          <figure key={k} className="gal-t" style={pageStyle(r)}>
            <a className="gal-pg" href={pageHref(r)}>
              <PageThumb p={r} changed={new Set((r.last?.changes || []).map((c) => c.id).filter(Boolean))} />
            </a>
            <figcaption>
              <a className="gal-c" href={pageHref(r)}>
                <ThingFace kind="page" of={r} className="pg-ico" />
                <span>
                  <b>{r.title}</b>
                  <small>
                    v{r.version}
                    {r.last?.summary ? `: ${r.last.summary}` : ""}
                  </small>
                </span>
              </a>
              <time>{ago(r.updated)}</time>
            </figcaption>
          </figure>
        ),
      });
    }
  }
  if (sort === "needs") return tiles.map((t) => t.el);
  if (sort === "oldest") return tiles.sort((a, b) => String(a.at).localeCompare(String(b.at))).map((t) => t.el);
  return tiles.sort((a, b) => String(b.at).localeCompare(String(a.at))).map((t) => t.el);
}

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

// How many it lists in every status: the bar shows once there's any.
const listedOf = (F: FeedList | null) => (F ? (F.counts.states.all || 0) + (F.counts.states.hidden || 0) + (F.counts.states.archived || 0) : 0);

export function FeedStream({ name, id = "", title, acts, empty, always = false }: { name: "feed" | HereName; id?: string; title?: string; acts?: ReactNode; empty: (F: FeedList, status: string) => ReactNode; always?: boolean }) {
  const route = useRoute();
  const q = useChrome((c) => c.q);
  const topMid = useChrome((c) => c.topMid);
  const narrow = useMedia(NARROW);
  const [viewKept] = usePref("feedView", "cards");
  const [sortKept] = usePref("feedSort", "started");
  const bar = useBarSet(name);
  const view = feedViewOf(viewKept, name === "feed", bar.status);
  const sort: FeedSort = name === "feed" ? feedSort(route, sortKept) : hereSort(sortKept);
  const ask = useStreamAsk(name, id, view, q);
  // Compact, Board, Pictures, Inbox, Workbench and Chat ask for 100 at a time, Cards 20.
  const nAt = useRef<{ ask: string; n: number } | null>(null);
  if (nAt.current?.ask !== ask) nAt.current = { ask, n: view !== "cards" ? 100 : FEED_N };
  const n = nAt.current.n;
  const F = useFeedList(ask, n);
  const fresh = F?.fresh.length ? (
    <button className="feed-new" type="button" onClick={() => showFresh(n)}>
      <Icon name="up" />
      {F.fresh.length} new
    </button>
  ) : null;
  // The filters head the list: inside Compact's one card, and on the page's background above cards, pictures, or
  // what it says when there's nothing.
  const showBar = always || listedOf(F) > 0 || bar.statusSet || bar.narrowed || !!q;
  const head = (bare: boolean) => (showBar ? <ScopeBar name={name} feed={F} title={title} acts={acts} bare={bare} sticky after={fresh} /> : null);
  const none = F && !F.list.some((k) => F.records[k]) ? empty(F, bar.status) : null;
  if (view === "inbox")
    return (
      <>
        {head(true)}
        <InboxDeck feed={F} status={bar.status} />
      </>
    );
  if (view === "workbench")
    return (
      <>
        {showBar ? (topMid && !narrow ? createPortal(<ScopeBar name={name} feed={F} acts={<WbGroupBy />} bare untitled after={fresh} />, topMid) : <ScopeBar name={name} feed={F} title={title} acts={<WbGroupBy />} bare sticky after={fresh} />) : null}
        <Workbench feed={F} none={none} />
      </>
    );
  // The chat's head has the view menu where the top bar has no room for the filters: its channels are the filters there.
  if (view === "chat") {
    const wide = !!topMid && !narrow;
    return (
      <>
        {wide && showBar ? createPortal(<ScopeBar name={name} feed={F} bare untitled unsorted after={fresh} />, topMid) : null}
        <Chat feed={F} none={none} barless={!wide} />
      </>
    );
  }
  if (view === "board")
    return (
      <>
        {head(true)}
        {none || <FeedBoard feed={F} />}
      </>
    );
  if (view === "pictures") {
    const tiles = galleryTiles(F, sort);
    return (
      <>
        {head(true)}
        {tiles.length ? (
          <section className="gal" data-file-set aria-label="Pictures">
            {tiles}
          </section>
        ) : F ? (
          none || (
            <section className="card empty-card">
              <p>{F.next ? "No pictures in these yet." : `No pictures${q || bar.narrowed || bar.statusSet ? " match" : " yet"}. Agents post screenshots, charts and diagrams as they work; they show here.`}</p>
            </section>
          )
        ) : null}
        <FeedMore feed={F} />
      </>
    );
  }
  if (view === "compact") {
    const rows = compactRows(F);
    if (rows.length)
      return (
        <>
          <section className="card feed-rows" aria-label="Threads">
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
