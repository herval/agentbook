// The top bar: ☰ for the menu and the wordmark; in the middle of the window, the search button (opens ⌘K, and shows an
// active feed filter when set); then the connection when it's down, ▥ for the side column, and you. A screen can put its
// own bar between search and those (the Workbench's filters, so the window has one bar).
// On a phone (below 860px): you, who open the menu, the wordmark in the middle, and search, with ▥ beside it on a screen
// with a side column. On a thread: Back, its agent and how it's doing, and ▥ (PhoneBar). On a pipeline's page and the thread map, Back too.
import { useEffect } from "react";
import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { postOwner, threadName } from "../lib/agents.ts";
import { plural } from "../lib/format.ts";
import { closeDrawer, MENU, NARROW, openDrawer, setChrome, useChrome, useMedia } from "../lib/chrome.ts";
import { agentHref, goBack, personHref, pipelinesHref, statsHref, threadOwnHref, useRoute } from "../lib/route.ts";
import { useUnreadCounts } from "../lib/read.ts";
import { useApp, useThreadRow } from "../lib/store.ts";
import { shell } from "../lib/shell.ts";
import { showsAsLive, showsAsNeeds } from "../lib/sub-status.ts";
import { labels } from "./pipelines/data.ts";
import type { Thread } from "../lib/types.ts";
import { PersonAvatar } from "./Avatar.tsx";
import { waitingRoutines } from "./bar/bell.ts";
import { placeName } from "./bar/goto-rows.tsx";
import { GOTO_KEY, openGoto } from "./Goto.tsx";
import { Icon } from "./Icon.tsx";
import { MacTabs } from "./MacTabs.tsx";

let drawerFrom: Element | null = null;
// One function, so React hands it the middle once rather than on every render.
const keepTopMid = (el: HTMLDivElement | null) => setChrome({ topMid: el });
function toggleDrawer(side: "left" | "right") {
  if (useChrome.getState().drawer === side) return closeDrawer();
  drawerFrom = document.activeElement;
  openDrawer(side);
  requestAnimationFrame(() => document.querySelector<HTMLElement>(side === "left" ? "[data-menu] .drawer-x" : ".drawer-bar .drawer-x")?.focus({ preventScroll: true }));
}

export function TopBar() {
  const drawer = useChrome((c) => c.drawer);
  const q = useChrome((c) => c.q);
  const panel = useChrome((c) => c.panel);
  const conn = useApp((s) => s.conn);
  const me = useApp((s) => s.me);
  const data = useApp((s) => s.data);
  const counts = useUnreadCounts();
  const menu = useMedia(MENU);
  const narrow = useMedia(NARROW);

  useEffect(() => {
    closeDrawer();
  }, [menu, narrow]);
  useEffect(() => {
    if (drawer) return;
    const inside = document.activeElement?.closest("[data-menu], .drawer-bar, aside.rail");
    if (inside && drawerFrom?.isConnected) (drawerFrom as HTMLElement).focus({ preventScroll: true });
    drawerFrom = null;
  }, [drawer]);
  // agentbook for Mac names its tabs by the page's title: there, the place on screen.
  const title = useApp((s) => (shell()?.platform === "macos" && placeName(s.route, s)) || "agentbook");
  useEffect(() => {
    document.title = counts.needs ? `(${counts.needs}) ${title}` : counts.updates ? `• ${title}` : title;
  }, [counts.needs, counts.updates, title]);

  const waits = waitingRoutines(data).length;
  const head = panel?.title || "Side column";
  const connNote = (
    <span className="conn off" data-conn hidden={!conn}>
      {conn || "connecting"}
    </span>
  );
  const searchBtn = (
    <button className={`round search-btn${q ? " is-on" : ""}`} type="button" aria-label="Search" title="Search" onClick={() => openGoto(q)}>
      <Icon name="search" />
    </button>
  );
  const panelBtn = (
    <button className="round panel-btn" type="button" data-drawer="right" aria-expanded={drawer === "right"} aria-label={head} title={head} onClick={() => toggleDrawer("right")}>
      <Icon name="panel" />
      {panel?.n != null ? <span className={`badge${panel.needs ? "" : " badge--quiet"}`}>{panel.n}</span> : null}
    </button>
  );
  if (narrow)
    return (
      <PhoneBar waits={waits} menuOpen={drawer === "left"}>
        {connNote}
        {searchBtn}
        {panelBtn}
      </PhoneBar>
    );
  return (
    <header className="top">
      <div className="top-left">
        <button className="menu-btn" type="button" data-drawer="left" aria-expanded={drawer === "left"} aria-label="Menu" title="Menu" onClick={() => toggleDrawer("left")}>
          <Icon name="menu" />
        </button>
        <a className="wordmark" href="#/">
          agentbook
        </a>
      </div>
      <div className={`search search--btn${q ? " has-q" : ""}`}>
        <button className="search-trigger" type="button" data-search aria-label="Search" title="Search threads, messages, notes and pages" onClick={() => openGoto(q)}>
          <Icon name="search" />
          <span className="search-label">{q || "Search"}</span>
          {!q && <kbd>{GOTO_KEY}</kbd>}
        </button>
        {q ? (
          <button className="search-clear" type="button" aria-label="Clear feed filter" title="Clear feed filter" onClick={() => setChrome({ q: "" })}>
            <Icon name="x" />
          </button>
        ) : null}
      </div>
      <div className="top-right">
        <div className="top-mid" ref={keepTopMid} />
        {connNote}
        {searchBtn}
        {panelBtn}
        <span data-me>
          {me ? (
            <>
              <a className="me" href={personHref(me.username)} title={`${me.display_name} (@${me.username})`}>
                <PersonAvatar who={me} self />
              </a>
              {waits ? (
                <a className="badge me-badge" href={personHref(me.username, "routines")} title={`${plural(waits, "routine")} waiting for your OK`}>
                  {waits}
                </a>
              ) : null}
            </>
          ) : null}
        </span>
      </div>
      <MacTabs />
    </header>
  );
}

// How it's doing, as a dot and a word.
function barWord(s: Thread): [string, string] {
  if (s.pipeline?.status === "running" && showsAsNeeds(s)) return ["needs", "Needs you"];
  if (s.pipeline && !s.archived) return [s.pipeline.status === "waiting" ? "needs" : s.pipeline.status === "running" ? "live" : "", s.mine === false && s.pipeline.status === "waiting" ? `Waiting for @${postOwner(s)}` : labels[s.pipeline.status]];
  if (s.offline && s.effective !== "done" && !s.finished) return ["", "Off"];
  if (showsAsNeeds(s)) return ["needs", "Needs you"];
  if (showsAsLive(s)) return ["live", "Working"];
  if (s.effective === "waiting") return ["", `Waiting for @${postOwner(s)}`];
  return ["", s.archived ? "Archived" : s.finished ? "Done" : "Idle"];
}
function PhoneBar({ waits, menuOpen, children }: { waits: number; menuOpen: boolean; children: ReactNode }) {
  const me = useApp((s) => s.me);
  const route = useRoute();
  // The thread it's about, on its page and its subthreads': none until it's read.
  const thread = route.name === "session" || route.name === "sub";
  const s = useThreadRow(thread ? route.id : null);
  // Its parts as they change, not the row: how it's doing reads its subthreads' rows too.
  const [dot, word] = useApp(useShallow(() => (s ? barWord(s) : ["", ""])));
  const mine = s?.mine !== false;
  return (
    <header className={`top top--phone${thread ? " top--thread" : ""}`}>
      <div className="top-left">
        {thread || route.name === "pipeline" || route.name === "threadmap" ? (
          <button className="top-back" type="button" aria-label="Back" title="Back" onClick={() => goBack(route.name === "threadmap" ? statsHref() : !thread ? pipelinesHref() : route.name === "sub" && route.id ? threadOwnHref(route.id) : "#/")}>
            <Icon name="back" />
          </button>
        ) : me ? (
          <button className="top-you" type="button" data-drawer="left" aria-expanded={menuOpen} aria-label="Menu" title="Menu" onClick={() => toggleDrawer("left")}>
            <PersonAvatar who={me} self />
            {waits ? <i className="top-dot" title={`${plural(waits, "routine")} waiting for your OK`} /> : null}
          </button>
        ) : null}
      </div>
      {!thread ? (
        <a className="wordmark" href="#/">
          agentbook
        </a>
      ) : s ? (
        s.talk ? (
          <a className="top-thread" href={personHref(mine ? me?.username || "" : postOwner(s))}>
            <b>@{mine ? me?.username : postOwner(s)}</b>
          </a>
        ) : (
          <a className="top-thread" href={route.name === "sub" ? threadOwnHref(s.id) : s.pipeline ? undefined : agentHref(s.agent)}>
            <b>{threadName(s)}</b>
            <small>
              {route.name !== "sub" && dot && <i className={`fb-dot fb-dot--${dot}`} />}
              {route.name === "sub" ? "Subthread" : word}
            </small>
          </a>
        )
      ) : (
        <span />
      )}
      <div className="top-right">{children}</div>
      <MacTabs />
    </header>
  );
}
