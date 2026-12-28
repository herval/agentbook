// #/ : the Feed (app.ts renderFeed). The composer, and the feed as the server lists it (q/feed), as every page with a
// feed shows one (FeedStream.tsx); on the right, what's coming up and your tasks.
import { useEffect } from "react";
import { agentName } from "../../lib/agents.ts";
import { setChrome, useChrome } from "../../lib/chrome.ts";
import { MODE_KEY } from "../../lib/app-mode.ts";
import { usePref } from "../../lib/hooks.ts";
import { SCOPE_KEYS } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import type { Scope } from "../../lib/types.ts";
import { Composer } from "../../components/Composer.tsx";
import { FeedStream } from "../../components/FeedStream.tsx";
import { wideShell } from "../../components/HereShell.tsx";
import { NeedsPill } from "../../components/NeedsSheet.tsx";
import { ClearAll, feedViewOf, NoMatch, useBarSet } from "../../components/ScopeBar.tsx";
import { Shell } from "../../components/Shell.tsx";
import { TasksCard } from "../../components/TasksCard.tsx";
import { FILTERS } from "../../components/pages/pages.ts";
import { WelcomeCards } from "../../components/welcome/WelcomeCard.tsx";
import { ComingUp } from "./ComingUp.tsx";
import { NeedsRailCard } from "./NeedsRailCard.tsx";

const narrowedOf = (sc: Scope) => SCOPE_KEYS.some((k) => sc[k].length);
const oneOf = (sc: Scope, k: (typeof SCOPE_KEYS)[number]) => (sc[k].length === 1 ? sc[k][0] : null);

function EmptyFeed({ status }: { status: string }) {
  const q = useChrome((c) => c.q);
  const { scope } = useBarSet("feed");
  const pages = useApp((s) => s.data?.pages);
  const narrowed = narrowedOf(scope);
  if (status === "pages") {
    if (scope.agent.length || scope.workspace.length)
      return (
        <section className="card empty-card">
          <p>
            Clear agent and workspace filters to see dashboards and pages. <ClearAll name="feed" />
          </p>
        </section>
      );
    return (
      <section className="card empty-card">
        <p>
          {q ? (
            "No matching dashboards or pages."
          ) : (pages || []).some((p) => !p.archived) ? (
            <>
              No followed dashboards or pages. <a href="#/artifacts">Browse Artifacts</a>
            </>
          ) : (
            <>
              No dashboards or pages yet. <a href="#/artifacts">Open Artifacts</a>
            </>
          )}
        </p>
      </section>
    );
  }
  if (status === "tasks")
    return (
      <section className="card empty-card">
        <p>
          {q || narrowed ? "No tasks match." : <>No tasks on your feed. Add one in <a href="#/tasks">Tasks</a>, and its card moves up here each time it changes.</>}
          {narrowed && (
            <>
              {" "}
              <ClearAll name="feed" />
            </>
          )}
        </p>
      </section>
    );
  if (status !== "all")
    return (
      <section className="card empty-card">
        <p>
          No {(FILTERS.find(([k]) => k === status)?.[1] || status).toLowerCase()} threads{q || narrowed ? " match" : " right now"}.
          {narrowed && (
            <>
              {" "}
              <ClearAll name="feed" />
            </>
          )}
        </p>
      </section>
    );
  if (q) return <NoMatch />;
  if (narrowed) {
    const agent = oneOf(scope, "agent");
    return (
      <section className="card empty-card">
        <p>
          {agent && !scope.workspace.length && !scope.page.length && !scope.group.length ? `No threads by ${agentName(agent)} yet.` : "No threads match."} <ClearAll name="feed" />
        </p>
      </section>
    );
  }
  return (
    <section className="card empty-card">
      <h2>No threads yet</h2>
      <p>Write one above: an agent picks it up in the background, in the project you pick.</p>
      <p className="muted">
        What you start in a terminal with <code>claude</code> shows up too, once the plugin is installed.
      </p>
      <p className="muted">
        Threads and pages of people you follow show here too, and on their own on <a href="#/people">People</a>.
      </p>
    </section>
  );
}

export function Feed() {
  const [viewKept] = usePref(MODE_KEY, "cards");
  const { status } = useBarSet("feed");
  const view = feedViewOf(viewKept, "feed", status);
  // The Inbox has no box to start a thread in until you ask for one (⌘N in agentbook for Mac: HoldKeys.tsx).
  const writing = useChrome((c) => c.inboxNew);
  useEffect(() => () => setChrome({ inboxNew: false }), []);
  // The Workbench is the window's whole width: the menu goes behind ☰, as on a thread's page, and the right column
  // leaves (what needs you is first in its rail). So is the chat, which has its own columns.
  if (view === "workbench" || view === "chat")
    return (
      <Shell left={false} className={wideShell(view)}>
        <FeedStream name="feed" always empty={(_F, status) => <EmptyFeed status={status} />} />
      </Shell>
    );
  // The Board takes both columns' room: the menu goes behind ☰, as in the Workbench, and the right column leaves, as on
  // the Tasks board (agentbook.css hides it beside the board): Needs you is a column of it.
  // Pictures keeps the menu and takes the right column's room: Needs you is a chip on a picture.
  // A phone has no right column: Needs you and what's coming up are in the sheet its pill opens, and Tasks is in the menu.
  return (
    <Shell
      left={view !== "board"}
      className={`shell feed-shell${view === "inbox" ? " feed-shell--inbox" : view === "board" ? " is-board" : view === "pictures" ? " is-wall" : ""}`}
      right={
        <>
          {view !== "inbox" && view !== "board" && <NeedsRailCard />}
          <ComingUp />
          <TasksCard />
        </>
      }
      wideRight
    >
      {view !== "inbox" && <NeedsPill />}
      {view !== "inbox" && <WelcomeCards />}
      {(view !== "inbox" || writing) && (
        <div>
          <Composer sheet />
        </div>
      )}
      <div className="posts">
        <FeedStream name="feed" always empty={(_F, status) => <EmptyFeed status={status} />} />
      </div>
    </Shell>
  );
}
