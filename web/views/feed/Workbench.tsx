// The Feed as a workbench (agentbook.feedView "workbench"), laid out as an IDE lays out a project (VS Code, Zed,
// Cursor; mockups/workbench-ide): on the left the feed's threads, grouped by workspace, by how they're going or by
// machine; in the middle the editor, its tabs over it (WbIde.tsx: the threads you opened, and a thread's files, commits
// and preview), the open thread's conversation in it with the box to write to it, and under it the panel (its terminal,
// its steps); on the right a sidebar with tabs of its own (WbIde.tsx WbViews): Details (About this thread, its pull
// requests first, and its assets), the open thread's changes, and the threads that need you; along the foot the status
// bar (its branch, machine, checks, changes, context, model and how it's going, yellow while it needs you). In the list
// a thread that needs you comes first, with what it asks under its title; then those working, those unread, the rest,
// and those done last; a group folds under its name. The list, the sidebar and the panel are dragged wider or taller by
// their edges; at the ends of the open thread's head, a button hides the list (▤) and one the sidebar (▥), and the
// terminal button the panel.
// The open thread is in the address (#/?open=<thread>), and while the Workbench shows, a thread's address (⌘K, the
// bell, a link) opens the thread in it (route.ts followHash); a thread started from its New thread opens in it at
// once, as launch:<id> until it has its thread. This browser keeps the open thread too (agentbook.wbOpen), for a
// bare #/, and the sidebar's tab (wbView), whether the list, the sidebar and the panel show (wbBar, wbSide, wbPanel),
// the widths (wbRailW, wbSideW, wbPanelH) and the folded groups (wbFolded); ↑ ↓ move through the list.
// A narrower window has the sidebar as a drawer over the editor (SIDE_DRAWER), and a phone the list too, with the panel
// as a sheet from the bottom (NARROW): the same buttons open them, and each shuts when you pick something in it, tap
// beside it or press Esc.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { agentName, agentWhere, inCloud, postOwner, threadLabelled, threadName, workspaces } from "../../lib/agents.ts";
import { ago, hueVars, plural, tokens } from "../../lib/format.ts";
import { NARROW, useMedia } from "../../lib/chrome.ts";
import { useDismiss, usePref } from "../../lib/hooks.ts";
import { dragBy } from "../../lib/drag.ts";
import { newOn, useReadInView } from "../../lib/read.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { Coded } from "../../components/thread/Plain.tsx";
import { agentHref, BY_ITSELF, go, openHref, openOn, replaceHash, threadHref, threadPageHref, useRoute } from "../../lib/route.ts";
import { keyboardRoom } from "../../lib/screen.ts";
import { getApp, threadRow, useApp } from "../../lib/store.ts";
import { modelName } from "../../components/bar/compose-state.ts";
import { showsAsLive, showsAsNeeds, statusSubOf } from "../../lib/sub-status.ts";
import { dockView, leaveTerminal, onDock } from "../../lib/terminal.ts";
import { useOpenThread } from "../../lib/thread.ts";
import type { FeedList, LaunchRow as Launch, Message, Question, Thread, ThreadDetail } from "../../lib/types.ts";
import type { PrCard } from "../../../plugin/shared/types.ts";
import { Composer } from "../../components/Composer.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { IconName } from "../../components/Icon.tsx";
import { Loading } from "../../components/Loading.tsx";
import { ModePicker } from "../../components/ModePicker.tsx";
import type { StreamCompose } from "../../components/FeedStream.tsx";
import { setBar, useBar } from "../../components/bar/scope.ts";
import { FeedMore, LaunchState } from "../../components/ThreadCard.tsx";
import type { AskingThread } from "../../components/bar/bell.ts";
import { InConvo, WaitingElsewhere, threadQs, waitsElsewhere } from "../../components/post/Ask.tsx";
import { FallbackLive, showsFallback } from "../../components/post/Fallback.tsx";
import { Hl } from "../../components/post/util.tsx";
import "../../components/thread/card-parts.tsx";
import { ArchiveIcon, archivable, archiveThread } from "../../components/thread/Actions.tsx";
import { Bubble } from "../../components/thread/Bubble.tsx";
import { EditFold } from "../../components/thread/Changes.tsx";
import { Convo, ConvoOpts, useThinking } from "../../components/thread/Convo.tsx";
import { ChgSize, writable } from "../../components/thread/diff-view.tsx";
import { EdTabs, LANES, startOf, startTitle, WbChanges, WbCommit, WbFile, WbPanel, WbViews, closeEd, edKey, keepEd, laneOf, needsYou, openEd, showEd, syncEd, useEdOn, useWbView } from "./WbIde.tsx";
import type { EdTab, PTab, WbView } from "./WbIde.tsx";
import { GoalBar } from "../../components/thread/GoalBar.tsx";
import { LiveLine, showsLive } from "../../components/thread/Live.tsx";
import { resetThreadUi, setThreadUi } from "../../components/thread/page-ui.ts";
import { QueueTray, ReplyBox, ReplyCard, WaitTray, useGoneFolder } from "../../components/thread/ReplyBox.tsx";
import { prsOf, useThreadPrs } from "../../components/thread/Results.tsx";
import { ThreadSide, WhereRows, wsOfThread } from "../../components/thread/Side.tsx";
import { BgTasks } from "../../components/thread/BgTasks.tsx";
import { RunBody, RunFoot } from "../../components/pipelines/RunConvo.tsx";
import { isRun } from "../../components/pipelines/RunRow.tsx";
import { SubBody, SubFoot, SubHead } from "../../components/thread/SubPane.tsx";
import { useSubs } from "../../components/thread/Subs.tsx";
import { SubTabs, leaveTabs, useSubTabs } from "../../components/thread/SubTabs.tsx";
import type { TabsOn } from "../../components/thread/SubTabs.tsx";
import { AssetsPane } from "../../components/thread/Assets.tsx";
import { PreviewPane } from "../../components/thread/Preview.tsx";
import type { ThreadX } from "../../components/thread/types.ts";

// How the rail groups its threads, by workspace (the default), by how they're going or by the machine they run on: a
// menu in the feed's bar, as Sort is beside it (FeedStream.tsx), saying "Group" until it groups another way.
type GroupKind = "workspace" | "status" | "machine";
const GROUP_BY: [GroupKind, string, string, IconName][] = [
  ["workspace", "By workspace", "Group", "folder"],
  ["status", "By status", "By status", "status"],
  ["machine", "By machine", "By machine", "laptop"],
];
function useGroupBy(): [GroupKind, (by: GroupKind) => void] {
  const [kept, setBy] = usePref<string>("wbGroup", "workspace");
  return [GROUP_BY.find(([k]) => k === kept)?.[0] || "workspace", setBy];
}
export function WbGroupBy() {
  const [by, setBy] = useGroupBy();
  const open = useBar((s) => s.open === "group");
  const close = useCallback(() => setBar({ open: null }), []);
  const ref = useDismiss<HTMLDivElement>(open, close);
  const [, label, short] = GROUP_BY.find(([k]) => k === by) || GROUP_BY[0];
  const set = by !== "workspace";
  return (
    <div className={`fb-f fb-group${set ? " is-set" : ""}`} ref={ref}>
      <button className="fb-opt" type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`Group: ${label}`} title={`Group ${label.toLowerCase()}`} onClick={() => setBar({ open: open ? null : "group", find: "" })}>
        <Icon name="cards" />
        <span className={set ? "fb-v" : undefined}>{short}</span>
      </button>
      {open && (
        <div className="fb-menu" role="menu" aria-label="Group by">
          <div className="fb-list">
            {GROUP_BY.map(([k, l, , icon]) => (
              <button
                key={k}
                className={`fb-row fb-row--one${by === k ? " is-on" : ""}`}
                type="button"
                role="menuitemradio"
                aria-checked={by === k}
                onClick={() => {
                  setBy(k);
                  close();
                }}
              >
                <span className="fb-mark">
                  <Icon name={icon} />
                </span>
                <span className="fb-nm">{l}</span>
                <span className="fb-on">{by === k && <Icon name="check" />}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// An edit in the conversation shows its first this many lines, with Show all for the rest.
const WB_FOLD = 12;

// Needs you, then working, then unread, then the rest; within each, the latest first.
const rankOf = (t: Thread) => (needsYou(t) ? 0 : showsAsLive(t) ? 1 : t.unread ? 2 : laneOf(t) === "done" ? 4 : 3);
const latest = (t: Thread) => t.notable_at || t.updated || t.started || "";
const byRank = (a: Thread, b: Thread) => rankOf(a) - rankOf(b) || latest(b).localeCompare(latest(a));

interface Group {
  key: string;
  name: string;
  icon: IconName;
  at: number;
  live: Thread[];
  done: Thread[];
}
// The machine a thread runs on, as its pill says it (Chips.tsx MachineChip): yours first, then your contacts', then
// those in a cloud, which has none.
function machineGroup(t: Thread): Pick<Group, "key" | "name" | "icon" | "at"> {
  if (inCloud(t)) return { key: "cloud", name: "Cloud", icon: "cloud", at: 2 };
  const name = agentWhere(t.agent).machine || t.machine;
  if (!name) return { key: "no-machine", name: "No machine", icon: "file", at: 3 };
  const owner = t.mine === false ? postOwner(t) : "";
  return { key: `machine:${owner}:${name}`, name: owner ? `@${owner}'s ${name}` : name, icon: "laptop", at: owner ? 1 : 0 };
}
// The feed's threads (not its pages, tasks or launches), in their groups: by workspace (by name, those in none last),
// by lane, or by machine.
const threadsOf = (F: FeedList | null) => (F?.list || []).filter((k) => k.startsWith("thread:")).map((k) => F.records[k] as Thread | undefined).filter((t): t is Thread => !!t);
function groupsOf(F: FeedList | null, by: GroupKind): Group[] {
  const threads = threadsOf(F);
  const groups = new Map<string, Group>();
  const add = (to: Pick<Group, "key" | "name" | "icon" | "at">, t: Thread) => {
    if (!groups.has(to.key)) groups.set(to.key, { ...to, live: [], done: [] });
    const g = groups.get(to.key);
    (by !== "status" && laneOf(t) === "done" ? g.done : g.live).push(t);
  };
  if (by === "status") {
    for (const [lane, name] of LANES) for (const t of threads) if (laneOf(t) === lane) add({ key: lane, name, icon: "status", at: 0 }, t);
  } else if (by === "machine") {
    for (const t of threads) add(machineGroup(t), t);
  } else {
    const names = new Map(workspaces().map((w) => [w.id, w.name]));
    for (const t of threads) {
      const ws = (t.workspaces || []).find((id) => names.has(id));
      add(ws ? { key: `ws:${ws}`, name: names.get(ws), icon: "folder", at: 0 } : { key: "", name: "No workspace", icon: "file", at: 1 }, t);
    }
  }
  const list = [...groups.values()];
  for (const g of list) {
    g.live.sort(byRank);
    g.done.sort(byRank);
  }
  // Workspaces and machines by name, so they stay where they are as their threads change; No workspace last.
  if (by !== "status") list.sort((a, b) => a.at - b.at || a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
  return list;
}

// Threads still starting from the feed's launches: on top of the rail, until each has its thread.
function startingOf(F: FeedList | null): Launch[] {
  return (F?.list || []).filter((k) => k.startsWith("launch:")).map((k) => F.records[k] as unknown as Launch | undefined).filter((l): l is Launch => !!l && !l.post);
}
function StartingRow({ l, on, pick }: { l: Launch; on: boolean; pick: (id: string) => void }) {
  const key = `launch:${l.id}`;
  return (
    <button className={`wb-row wb-row--live${on ? " is-on" : ""}`} type="button" data-wb-row={key} aria-current={on ? "true" : undefined} style={hueVars(l.agent)} onClick={() => pick(key)}>
      <i className={`wb-st wb-st--${l.error ? "needs" : "live"}`} aria-hidden="true" />
      <span className="wb-main">
        <b>{plainMentions(l.prompt.split("\n")[0])}</b>
        <small>
          <span className={l.error ? "wb-ask" : undefined}>{l.error ? "Couldn't start" : l.waiting ? `Waits for ${l.waiting}` : `${agentName(l.agent) || "The agent"} is starting`}</span>
        </small>
      </span>
      <span className="wb-meta">
        <time>{ago(l.at)}</time>
      </span>
    </button>
  );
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

function RailRow({ t, on, pick, archive }: { t: Thread; on: boolean; pick: (id: string) => void; archive: (t: Thread) => void }) {
  const row = useApp((st) => threadRow(t.id, st)) as AskingThread | undefined;
  const qs = useApp((st) => st.data?.questions);
  const lane = laneOf(t);
  const needs = lane === "needs";
  const files = t.stats?.files || 0;
  const sub = needs ? (
    <span className="wb-ask">
      <Coded text={plainMentions(askLine(t, row, qs))} />
    </span>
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
          <Hl text={t.title || threadLabelled(t) || "Untitled thread"} />
        </b>
        <small>{sub}</small>
      </span>
      <span className="wb-meta">
        <PrMark t={t} />
        <time>{ago(latest(t))}</time>
      </span>
    </>
  );
  // Archive shows on the row you point at, over its time, as Conductor's rows do.
  const label = t.archived ? "Unarchive" : "Archive";
  return (
    <div className="wb-rowbox">
      <button className={cls} type="button" data-wb-row={t.id} aria-current={on ? "true" : undefined} style={hueVars(t.agent)} onClick={() => pick(t.id)} onDoubleClick={() => keepEd(`t:${t.id}`)}>
        {body}
      </button>
      {archivable(t) && (
        <button className="wb-arch" type="button" data-wb-archive={t.id} title={label} aria-label={`${label} ${t.title || threadLabelled(t) || "this thread"}`} onClick={() => archive(t)}>
          <Icon name="archive" />
        </button>
      )}
    </div>
  );
}

function RailGroup({ g, open, pick, archive, folded, fold }: { g: Group; open: string; pick: (id: string) => void; archive: (t: Thread) => void; folded: boolean; fold: (key: string, on: boolean) => void }) {
  // The whole group folds under its name, as Conductor's repositories do.
  const needs = g.live.filter(needsYou).length;
  const shut = folded;
  return (
    <section className="wb-group" aria-label={g.name}>
      <button className={`wb-gh${shut ? " is-shut" : ""}`} type="button" aria-expanded={!shut} onClick={() => fold(g.key, !shut)}>
        <Icon name={g.icon} />
        <span className="wb-gname">{g.name}</span>
        {needs ? <span className="wb-gn">{needs}</span> : null}
        {shut ? <span className="wb-gcount">{g.live.length + g.done.length}</span> : null}
        <Icon name="caret" />
      </button>
      {shut ? null : [...g.live, ...g.done].map((t) => <RailRow key={t.id} t={t} on={t.id === open} pick={pick} archive={archive} />)}
    </section>
  );
}

// What the rail shows, in its order, for ↑ ↓: what's folded left out.
const shownOf = (groups: Group[], folded: string[]) => groups.flatMap((g) => (folded.includes(g.key) ? [] : [...g.live, ...g.done]));

// The rail's and the right pane's widths, dragged by their edges as in Conductor; a double click puts one back.
const RAIL = { min: 200, max: 460, base: 272 };
const SIDE = { min: 300, max: 900, base: 440 };
const clampW = (w: number, b: typeof RAIL) => Math.round(Math.max(b.min, Math.min(b.max, w)));
function Grip({ which, box, width, setWidth }: { which: "rail" | "side"; box: React.RefObject<HTMLDivElement | null>; width: number; setWidth: (w: number) => void }) {
  const b = which === "rail" ? RAIL : SIDE;
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX;
    let w = width;
    document.body.classList.add("wb-dragging");
    dragBy(
      e.currentTarget,
      e.pointerId,
      (ev) => {
        w = clampW(width + (which === "rail" ? ev.clientX - x0 : x0 - ev.clientX), b);
        box.current?.style.setProperty(`--wb-${which}`, `${w}px`);
      },
      () => {
        document.body.classList.remove("wb-dragging");
        setWidth(w);
      },
    );
  };
  return (
    <div
      className={`wb-grip wb-grip--${which}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={which === "rail" ? "Resize the list" : "Resize the right pane"}
      title="Drag to resize, double-click to reset"
      onPointerDown={onDown}
      onDoubleClick={() => {
        box.current?.style.setProperty(`--wb-${which}`, `${b.base}px`);
        setWidth(b.base);
      }}
    />
  );
}

// Below this the right pane is a drawer over the conversation; below NARROW (a phone) the rail is one too.
export const SIDE_DRAWER = "(max-width: 1180px)";
// Which drawers are open, for now, and on a phone the panel's sheet: each starts shut.
let drawers = { rail: false, side: false, sheet: false };
const drawerSubs = new Set<() => void>();
const setDrawers = (d: Partial<typeof drawers>) => {
  drawers = { ...drawers, ...d };
  drawerSubs.forEach((f) => f());
};
const onDrawers = (f: () => void) => {
  drawerSubs.add(f);
  return () => void drawerSubs.delete(f);
};
const useDrawers = () => useSyncExternalStore(onDrawers, () => drawers);
// Whether the right sidebar shows, and showing or hiding it (▥ in the thread's head): this browser keeps it where it's a
// column, and a drawer is open only until you shut it or pick something in it.
export function useWbSide(): [boolean, (on: boolean) => void] {
  const [kept, keep] = usePref("wbSide", true);
  const drawn = useMedia(SIDE_DRAWER);
  const d = useDrawers();
  return drawn ? [d.side, (on) => setDrawers({ side: on })] : [kept, keep];
}
// Whether the list of threads shows, and showing or hiding it (▤ in the thread's head): the same, a drawer on a phone.
function useWbRail(): [boolean, (on: boolean) => void] {
  const [kept, keep] = usePref("wbBar", true);
  const drawn = useMedia(NARROW);
  const d = useDrawers();
  return drawn ? [d.rail, (on) => setDrawers({ rail: on, side: false })] : [kept, keep];
}
// Whether the panel shows under the editor: this browser keeps it on a computer, and on a phone it's a sheet from the
// bottom, open until you shut it.
export function useWbPanel(): [boolean, (on: boolean) => void] {
  const [kept, keep] = usePref("wbPanel", false);
  const phone = useMedia(NARROW);
  const d = useDrawers();
  return phone ? [d.sheet, (on) => setDrawers({ sheet: on, rail: false, side: false })] : [kept, keep];
}
// The editor's tabs, over each thing the middle shows: showing one opens its thread (Workbench's Nav).
const Nav = createContext<{ pick: (x: EdTab) => void; close: (k: string) => void } | null>(null);
function EdBar({ subs }: { subs?: { s: Thread; on: TabsOn } }) {
  const nav = useContext(Nav);
  return nav ? <EdTabs pick={nav.pick} close={nav.close} subs={subs} /> : null;
}
// The list, shown or hidden: the button at the start of the open thread's head.
function RailButton() {
  const [on, set] = useWbRail();
  return (
    <button className={`icon-btn wb-railbtn${on ? " is-on" : ""}`} type="button" aria-pressed={on} title="Threads" aria-label="Threads" onClick={() => set(!on)}>
      <Icon name="sidebar" />
    </button>
  );
}
// A head with just that button, for a pane with no thread in it (a new one, one loading): where the list is out of
// sight, on a phone or hidden.
function BareHead() {
  const phone = useMedia(NARROW);
  const [on] = useWbRail();
  if (on && !phone) return null;
  return (
    <header className="wb-head wb-head--bare">
      <RailButton />
    </header>
  );
}

// The rail beside another screen (SideColumn.tsx): a thread picked there opens in the Feed's Workbench.
export function WorkbenchSide({ feed: F }: { feed: FeedList | null }) {
  const [by] = useGroupBy();
  const [folded, setFolded] = usePref<string[]>("wbFolded", []);
  useApp((st) => st.data?.workspaces);
  useApp((st) => threadsOf(F).map((t) => (statusSubOf(t, st) ? `${t.id}:${showsAsNeeds(t, st)}` : "")).join());
  const pick = (id: string) => go(openHref(null, id));
  const fold = (key: string, on: boolean) => setFolded(on ? [...folded.filter((k) => k !== key), key] : folded.filter((k) => k !== key));
  return (
    <div className="wb-railbox">
      <ModePicker />
      <NewThreadBtn on={false} pick={pick} />
      <div className="wb-rail">
        {groupsOf(F, by).map((g) => (
          <RailGroup key={g.key} g={g} open="" pick={pick} archive={(t) => void archiveThread(t.id, !t.archived)} folded={folded.includes(g.key)} fold={fold} />
        ))}
        {F ? null : <p className="wb-note muted">Loading…</p>}
        <FeedMore feed={F} />
      </div>
    </div>
  );
}
const NewThreadBtn = ({ on, pick }: { on: boolean; pick: (id: string) => void }) => (
  <div className="wb-rail-h">
    <button className={`wb-newbtn${on ? " is-on" : ""}`} type="button" aria-current={on ? "true" : undefined} onClick={() => pick("new")}>
      <Icon name="pencil" />
      New thread
    </button>
  </div>
);

export function Workbench({ feed: F, none, compose }: { feed: FeedList | null; none: ReactNode; compose: StreamCompose | null }) {
  const [by] = useGroupBy();
  // What's open is in the address (&open=<thread>, launch:<id> while it starts, or new), and kept in this browser
  // for one that doesn't say.
  const [kept, keep] = usePref("wbOpen", "");
  const route = useRoute();
  const asked = openOn(route);
  const [folded, setFolded] = usePref<string[]>("wbFolded", []);
  const [railW, setRailW] = usePref("wbRailW", RAIL.base);
  const [sideW, setSideW] = usePref("wbSideW", SIDE.base);
  const [side, setSide] = useWbSide();
  const [view, setView] = useWbView();
  const [list] = useWbRail();
  const sideDrawn = useMedia(SIDE_DRAWER);
  const railDrawn = useMedia(NARROW);
  const drawn = useDrawers();
  useApp((st) => st.data?.workspaces); // its groups' names
  // A subthread needing you or working moves its parent to Needs you or Working, and back (statusSubOf).
  useApp((st) => threadsOf(F).map((t) => (statusSubOf(t, st) ? `${t.id}:${showsAsNeeds(t, st)}` : "")).join());
  const groups = groupsOf(F, by);
  const starting = startingOf(F);
  const all = groups.flatMap((g) => [...g.live, ...g.done]);
  // A group, a workspace or an agent opens the kept one only among its own.
  const want = asked || (route.name === "feed" || all.some((t) => t.id === kept) ? kept : "");
  const writing = want === "new";
  const launch = want.startsWith("launch:") ? want.slice(7) : "";
  // A thread the address names opens even when the rail doesn't list it (⌘K, a link); one this browser kept, only
  // while it's listed; else the first.
  const open = writing || launch ? "" : asked || (all.some((t) => t.id === kept) ? kept : groups.flatMap((g) => g.live)[0]?.id || all[0]?.id || "");
  const current = writing || launch ? want : open;
  const start = useStart(launch, F) || startOf.get(open) || null;
  // The open thread as its page has it, for the sidebar, and how many files it changed, for its Changes tab.
  const openDetail = useApp((st) => (open && st.open?.id === open ? st.open.detail : null));
  const files = useApp((st) => (open && st.open?.id === open ? st.open.chg?.totals.files || 0 : 0));
  const shown = [...starting.map((l) => `launch:${l.id}`), ...shownOf(groups, folded).map((t) => t.id)];
  // Open something: a click is a step Back can undo, ↑ ↓ and what follows by itself replace it.
  // `itself`: you didn't pick it, so another mode doesn't keep it (bar/mode.ts).
  const setOpen = (id: string, replace = false, itself = false) => {
    keep(id);
    const href = openHref(getApp().route, id);
    if (location.hash === href) return;
    if (!replace) return go(href);
    replaceHash(href, itself ? { [BY_ITSELF]: id } : {});
  };
  // Picking in a drawer shuts it, to show what you picked.
  const pick = (id: string) => {
    setOpen(id);
    setDrawers({ rail: false, side: false });
  };
  // A tab shows its thread; closing the one showing shows the next, and closing the last one the box for a new thread.
  const nav = {
    pick: (x: EdTab) => {
      showEd(edKey(x));
      if (x.id !== current) setOpen(x.id);
    },
    close: (k: string) => {
      const next = closeEd(k);
      if (next === null) {
        if (compose && current !== "new") setOpen("new", true);
      } else if (next && next.id !== current) setOpen(next.id, true);
    },
  };
  // Archiving a row takes it off the rail: the open one's, the row below it opens (else the one above), as in a mail
  // inbox.
  const archive = (t: Thread) => {
    const rows = shown.filter((id) => !id.startsWith("launch:"));
    const at = rows.indexOf(t.id);
    const next = rows[at + 1] || rows[at - 1] || "";
    void archiveThread(t.id, !t.archived);
    if (!t.archived && t.id === open) setOpen(next, true);
  };
  // The address says what's open once the rail has loaded (one that doesn't gets it written in), and this browser keeps
  // what the address says (Back, a link).
  const loaded = !!F;
  useEffect(() => {
    if (!loaded) return;
    if (current && current !== asked) setOpen(current, true, !asked);
    else if (asked && asked !== kept) keep(asked);
  }, [loaded, current, asked]);
  // What's open has its tab showing.
  useEffect(() => {
    if (loaded && current) syncEd(current);
  }, [loaded, current]);
  const fold = (key: string, on: boolean) => setFolded(on ? [...folded.filter((k) => k !== key), key] : folded.filter((k) => k !== key));
  const box = useRef<HTMLDivElement>(null);
  // ↑ ↓ move through the rail, when you aren't typing.
  const at = useRef({ shown, current, setOpen });
  at.current = { shown, current, setOpen };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (drawers.rail || drawers.side || drawers.sheet)) return setDrawers({ rail: false, side: false, sheet: false });
      if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable], .xterm, [role=menu]")) return;
      const { shown: list, current: now, setOpen: to } = at.current;
      if (!list.length) return;
      e.preventDefault();
      const i = list.indexOf(now);
      const next = list[Math.max(0, Math.min(list.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next) to(next, true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // The open thread's row stays in view: the rail scrolls to it, never the page (scrollIntoView would scroll both).
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = rail.current;
    const row = box?.querySelector<HTMLElement>(`[data-wb-row="${CSS.escape(current)}"]`);
    if (!box || !row) return;
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    if (top < box.scrollTop + 40) box.scrollTop = Math.max(0, top - 40);
    else if (top + row.offsetHeight > box.scrollTop + box.clientHeight - 8) box.scrollTop = top + row.offsetHeight - box.clientHeight + 8;
  }, [current, all.length]);
  const railShut = railDrawn && !list;
  const needs = all.filter(needsYou);
  const rows = (
    <div className={`wb-railbox${railDrawn && list ? " is-open" : ""}`} inert={railShut} aria-hidden={railShut || undefined}>
      {railDrawn ? null : <ModePicker />}
      {compose && <NewThreadBtn on={writing} pick={pick} />}
      <div className="wb-rail" ref={rail}>
        {starting.length ? (
          <section className="wb-group" aria-label="Starting">
            <p className="wb-gh wb-gh--still">
              <Icon name="clock" />
              <span className="wb-gname">Starting</span>
            </p>
            {starting.map((l) => (
              <StartingRow key={l.id} l={l} on={launch === l.id} pick={pick} />
            ))}
          </section>
        ) : null}
        {groups.length ? groups.map((g) => <RailGroup key={g.key} g={g} open={open} pick={pick} archive={archive} folded={folded.includes(g.key)} fold={fold} />) : F ? none || <p className="wb-note muted">No threads here.</p> : <p className="wb-note muted">Loading…</p>}
        <FeedMore feed={F} />
      </div>
      <Grip which="rail" box={box} width={railW} setWidth={setRailW} />
    </div>
  );
  const sized = { "--wb-rail": `${clampW(railW, RAIL)}px`, "--wb-side": `${clampW(sideW, SIDE)}px` } as React.CSSProperties;
  // A thread starting has the sidebar's room as its thread will, so nothing moves as it becomes that. One of yours with
  // several agents has none: it's read on its own page.
  const paned = !!(open || launch) && !openDetail?.talk;
  const scrim = (railDrawn && list) || (sideDrawn && side && paned) || (railDrawn && drawn.sheet && !!open);
  const cls = `wb${side && paned && !sideDrawn ? "" : " wb--noside"}${sideDrawn ? " wb--sidedrawer" : ""}${railDrawn ? " wb--raildrawer" : ""}${!railDrawn && !list ? " wb--nobar" : ""}`;
  // The sidebar at one of its tabs, from the status bar.
  const show = (v: WbView) => {
    setView(v);
    setDrawers({ rail: false, sheet: false });
    setSide(true);
  };
  return (
    <Nav.Provider value={nav}>
    <div className={cls} ref={box} style={sized}>
      {rows}
      {scrim ? <div className="wb-scrim" aria-hidden="true" onClick={() => setDrawers({ rail: false, side: false, sheet: false })} /> : null}
      {writing && compose ? (
        <div className="wb-mid wb-new">
          <EdBar />
          <BareHead />
          <div className="wb-new-sc">
            <div className="wb-new-in">
              <h2 className="wb-hello">Start a thread</h2>
              <Composer {...compose} onStarted={(lid) => setOpen(lid ? `launch:${lid}` : "")} />
            </div>
          </div>
        </div>
      ) : launch ? (
        <WbLaunch
          key={launch}
          id={launch}
          feed={F}
          onThread={(id, l) => {
            startOf.set(id, l);
            setOpen(id, true);
          }}
        />
      ) : open ? (
        <WbOpen key={open} id={open} start={startOf.get(open) || null} />
      ) : (
        <div className="wb-mid">
          <EdBar />
          <BareHead />
          <p className="wb-note muted">{railDrawn ? "Pick a thread from the list." : "Pick a thread on the left."}</p>
        </div>
      )}
      {side && paned ? (
        <aside className="wb-side" aria-label="Sidebar">
          <Grip which="side" box={box} width={sideW} setWidth={setSideW} />
          <WbViews view={view} pick={setView} files={files} needs={needs.length} close={() => setSide(false)} />
          {view === "needs" ? (
            <div className="wb-pane wb-pane--rows">{needs.length ? needs.map((t) => <RailRow key={t.id} t={t} on={t.id === open} pick={pick} archive={archive} />) : <p className="wb-note muted">Nothing needs you.</p>}</div>
          ) : view === "changes" ? (
            <div className="wb-pane wb-pane--rows">{openDetail ? <WbChanges s={openDetail} picked={() => setDrawers({ side: false })} /> : launch ? <p className="wb-note muted">Nothing changed.</p> : null}</div>
          ) : openDetail ? (
            <WbDetails detail={openDetail} />
          ) : start ? (
            <WbStartDetails l={start} />
          ) : null}
        </aside>
      ) : null}
      <WbStatus id={open} show={show} />
    </div>
    </Nav.Provider>
  );
}

// The status bar: the open thread's branch, its machine (or Cloud) and its pull request's checks; what it changed,
// the tokens in its context, its model and how it's going. Yellow while it needs you. Its checks open the sidebar at
// Details, its changes at Changes. A phone has room for the branch, the checks, the changes and how it's going.
function WbStatus({ id, show }: { id: string; show: (v: WbView) => void }) {
  const t = useApp((st) => (!id ? undefined : st.open?.id === id && st.open.detail ? (st.open.detail as Thread) : threadRow(id, st)));
  const chg = useApp((st) => (id && st.open?.id === id ? st.open.chg : null));
  const lane = useApp(() => (t ? laneOf(t) : ""));
  if (!t) return <footer className="wb-status" aria-label="Status" />;
  const g = (prsOf(t)[0]?.gh || null) as Partial<PrCard> | null;
  const ck = g?.checks;
  const files = chg?.totals.files || 0;
  const machine = agentWhere(t.agent).machine || t.machine || "";
  const name = (LANES.find(([k]) => k === lane) || LANES[2])[1];
  return (
    <footer className={`wb-status wb-status--${lane}`} aria-label="Status">
      {t.branch && t.branch !== "HEAD" ? (
        <span className="wb-sb wb-sb--br" title="Branch">
          <Icon name="branch" />
          <span>{t.branch}</span>
        </span>
      ) : null}
      {inCloud(t) ? (
        <span className="wb-sb wb-sb--more">
          <Icon name="cloud" />
          Cloud
        </span>
      ) : machine ? (
        <span className="wb-sb wb-sb--more" title="Machine">
          <Icon name="laptop" />
          {machine}
        </span>
      ) : null}
      {ck?.total ? (
        <button className="wb-sb" type="button" title="Checks" data-wb-checks onClick={() => show("details")}>
          <Icon name="check" />
          {ck.pass}
          {ck.fail ? (
            <>
              <Icon name="x" />
              {ck.fail}
            </>
          ) : null}
          {ck.pending ? (
            <>
              <Icon name="clock" />
              {ck.pending}
            </>
          ) : null}
        </button>
      ) : null}
      <span className="wb-sb-grow" />
      {files ? (
        <button className="wb-sb" type="button" title="Changes" data-wb-files onClick={() => show("changes")}>
          {plural(files, "file")}
          <ChgSize add={chg?.totals.add} del={chg?.totals.del} />
        </button>
      ) : null}
      {t.context ? (
        <span className="wb-sb wb-sb--more" title="Context">
          {tokens(t.context)} tokens
        </span>
      ) : null}
      {t.model ? (
        <span className="wb-sb wb-sb--more" title="Model">
          {modelName(t.agent, t.model)}
        </span>
      ) : null}
      <span className="wb-sb wb-sb--state" data-wb-state={lane}>
        {lane === "needs" ? <Icon name="bell" /> : lane === "done" ? <Icon name="check" /> : <i className={`wb-sdot wb-sdot--${lane}`} />}
        {name}
      </span>
    </footer>
  );
}

// A start by its id, "" for none: what the page has of it now, else as the feed listed it.
function useStart(id: string, F: FeedList | null): Launch | undefined {
  const now = useApp((st) => (id ? (st.data?.launches || []).find((x) => x.id === id) : undefined));
  return now || (id ? (F?.records[`launch:${id}`] as unknown as Launch | undefined) : undefined);
}
// A thread you just started, while it starts: what it's doing, or why it couldn't start. It becomes its thread here.
function WbLaunch({ id, feed: F, onThread }: { id: string; feed: FeedList | null; onThread: (thread: string, l: Launch) => void }) {
  const l = useStart(id, F);
  const seen = useRef(false);
  if (l) seen.current = true;
  useEffect(() => {
    if (l?.post) onThread(l.post, l);
  }, [l?.post]);
  if (!l)
    return (
      <div className="wb-mid wb-starting">
        <EdBar />
        <BareHead />
        <p className="wb-note muted">{seen.current ? "Thread not found." : "Starting…"}</p>
      </div>
    );
  return <WbStarting l={l} />;
}

// A start as its thread will show: your message first, and what it's doing (or why it couldn't start) under it. Its
// thread opens in its place (WbChat) with nothing moving, and the sidebar has what it is until then (WbStartDetails).
const startMsg = (l: Launch) => ({ id: `launch:${l.id}`, from: "human", text: l.prompt || "", at: l.at, ...(l.user ? { user: l.user } : {}) }) as unknown as Message;
const startThread = (l: Launch) => ({ id: `launch:${l.id}`, agent: l.agent, label: null, title: l.prompt, mine: true, files: [], messages: [] }) as unknown as Thread;
function StartBubble({ l }: { l: Launch }) {
  return <Bubble m={startMsg(l)} s={startThread(l)} />;
}
function WbStarting({ l }: { l: Launch }) {
  const title = startTitle(l);
  return (
    <div className="wb-mid" style={hueVars(l.agent)}>
      <EdBar />
      <header className="wb-head" title={title}>
        <RailButton />
        <p className="wb-sub">
          {l.error ? (
            <span className="chip chip--sun">Couldn't start</span>
          ) : (
            <span className="chip chip--live">
              <i className="pulse" />
              Starting
            </span>
          )}
        </p>
      </header>
      <div className="wb-chat">
        <article className="post post--full wb-post wb-starting">
          <div className="comments">
            <StartBubble l={l} />
          </div>
          <div className="comments">
            <LaunchState launch={l} />
          </div>
        </article>
      </div>
    </div>
  );
}
function WbStartDetails({ l }: { l: Launch }) {
  const where = (l.cwd || l.root || "").split("/").pop() || "";
  const machine = agentWhere(l.agent).machine;
  // The workspace whose checkout it starts in, on its machine where that's known.
  const ws = l.root ? workspaces().find((w) => w.checkouts.some((c) => c.root === l.root && (!machine || c.machine === machine))) || null : null;
  return (
    <div className="wb-pane wb-pane--about">
      <section className="card rail-card">
        <h3 className="rail-h">About this thread</h3>
        <dl className="kv">
          <dt>Agent</dt>
          <dd>
            <a href={agentHref(l.agent)}>
              <b>{threadName({ agent: l.agent })}</b>
            </a>
          </dd>
          <WhereRows ws={ws} folder={where} root={l.root} branch={l.branch && l.branch !== "HEAD" ? l.branch : null} />
          <dt>Started</dt>
          <dd>{new Date(l.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}, from agentbook</dd>
          {machine ? (
            <>
              <dt>Machine</dt>
              <dd>{machine}</dd>
            </>
          ) : null}
        </dl>
      </section>
    </div>
  );
}

// The open thread, in the editor. What it made is in the sidebar, which stays as another opens.
function WbOpen({ id, start }: { id: string; start: Launch | null }) {
  const o = useOpenThread(id);
  const detail = o?.detail || null;
  // Its whole conversation, not its last three.
  useLayoutEffect(() => {
    setThreadUi({ convoAll: true });
    return () => resetThreadUi();
  }, [id]);
  // Its terminal is in the panel (TermPane), off the page with the thread.
  useEffect(() => () => leaveTerminal(), [id]);
  if (!detail)
    return start && !o?.gone ? (
      <WbStarting l={start} />
    ) : (
      <div className="wb-mid">
        <EdBar />
        <BareHead />
        {o?.gone ? <p className="wb-note muted">Thread not found.</p> : <Loading />}
      </div>
    );
  if (detail.talk)
    return (
      <div className="wb-mid">
        <EdBar />
        <BareHead />
        <p className="wb-note">
          <b>{detail.title}</b> is a thread of yours with several agents. <a href={threadHref(detail.id)}>Open thread</a>
        </p>
      </div>
    );
  return <WbChat detail={detail} start={start} />;
}

// The open thread in the editor: over it, where it is (its workspace, its branch, a file's folders) and what you can do
// with it; in it, the tab showing (its conversation, a file, a commit or its preview); under it the panel.
function WbChat({ detail, start }: { detail: ThreadDetail; start: Launch | null }) {
  const [side, setSide] = useWbSide();
  const [panel, setPanel] = useWbPanel();
  const [ptab, setPtab] = usePref<PTab>("wbPtab", "terminal");
  const [big, setBig] = usePref("wbPanelBig", false);
  const steps = useApp((st) => (st.open?.id === detail.id ? st.open.steps : null));
  const t = { ...detail, files: detail.files || [] } as unknown as ThreadX;
  const ed = useEdOn(detail.id);
  // Its subthreads, as tabs after its own; which is open is their store's (SubTabs.tsx), which a line in the
  // conversation or one that needs you changes too. One you pick shows over a file, its preview or a commit; one that
  // needs you as the thread opens doesn't, and waits under its own tab.
  const subs = useSubTabs(detail as Thread, useSubs(detail as Thread));
  const x = ed.k === "t" ? subs.x : null;
  useEffect(() => {
    if (subs.picked) showEd(edKey({ k: "t", id: detail.id }));
  }, [detail.id, subs.picked]);
  useEffect(() => () => leaveTabs(detail.id), [detail.id]);
  useReadHere(detail, ed.k === "t" && !x);
  // A shell and its servers are its owner's, on its machine: not for one in the cloud, or one with no folder.
  const local = t.mine !== false && t.rt?.kind !== "cloud" && !!(t.cwd || t.root);
  // A terminal opened elsewhere (About's Open terminal, a block run with ▶) shows in the panel.
  const term = useSyncExternalStore(onDock, dockView);
  const termHere = term?.post === detail.id ? term.tid : "";
  useEffect(() => {
    if (!termHere) return;
    setPtab("terminal");
    setPanel(true);
  }, [termHere]);
  // Until its session has your first message, the one you started it with shows in its place.
  const first = start && !(detail.messages || []).length ? start : null;
  const ws = wsOfThread(detail);
  const branch = detail.branch && detail.branch !== "HEAD" ? detail.branch : "";
  return (
    <div className="wb-mid" style={hueVars(detail.agent)}>
      {/* A pipeline's run has its row of faces for them. */}
      <EdBar subs={{ s: detail as Thread, on: isRun(t) ? { ...subs, tabs: [], x: null } : subs }} />
      <header className="wb-head">
        <RailButton />
        <p className="wb-crumbs">
          {ws ? (
            <span>
              <Icon name="folder" />
              {ws.name}
            </span>
          ) : null}
          {branch ? (
            <span>
              <Icon name="branch" />
              {branch}
            </span>
          ) : null}
          {ed.k === "f" ? (ed.path || "").split("/").map((p, i) => <span key={i}>{p}</span>) : null}
          {x ? <span>{x.name}</span> : null}
        </p>
        <span className="wb-acts">
          {ed.k === "t" && !x ? <ConvoOpts s={{ ...detail, messages: (detail.messages || []).filter((m) => !m.queued), files: detail.files || [] }} steps={steps?.steps || []} /> : null}
          {local ? (
            <button className={`icon-btn${ed.k === "p" ? " is-on" : ""}`} type="button" title="Preview" aria-label="Preview" onClick={() => openEd({ k: "p", id: detail.id }, true)}>
              <Icon name="globe" />
            </button>
          ) : null}
          <ArchiveIcon s={t} />
          <a className="icon-btn" href={threadPageHref(detail.id)} title="Open page" aria-label="Open page">
            <Icon name="maximize" />
          </a>
          <button className={`icon-btn${panel ? " is-on" : ""}`} type="button" aria-pressed={panel} title="Panel" aria-label="Panel" onClick={() => setPanel(!panel)}>
            <Icon name="terminal" />
          </button>
          <button className={`icon-btn${side ? " is-on" : ""}`} type="button" aria-pressed={side} title="Sidebar" aria-label="Sidebar" onClick={() => setSide(!side)}>
            <Icon name="panel" />
          </button>
        </span>
      </header>
      {ed.k === "f" ? (
        <WbFile s={detail} tab={ed} />
      ) : ed.k === "c" ? (
        <WbCommit s={detail} tab={ed} />
      ) : ed.k === "p" ? (
        <div className="wb-doc wb-pv">
          <PreviewPane s={t} />
        </div>
      ) : (
        <ConvoIn key={detail.id} detail={detail} first={first} tabs={subs} />
      )}
      {panel ? <WbPanel s={detail} local={local} steps={steps?.steps || []} tab={ptab} setTab={setPtab} close={() => setPanel(false)} big={big} setBig={setBig} /> : null}
    </div>
  );
}
// The open thread is read once its own conversation has shown a moment (`shows`), not while a file, its preview or one of
// its subthreads does.
function useReadHere(detail: ThreadDetail, shows: boolean) {
  const unread = useApp((st) => !!detail.unread || newOn(st, detail.id));
  useReadInView(detail.id, shows && unread);
}
// The open thread's conversation, scrolled to its end and kept there as it goes on, and under it the box to write to
// it, or those of one of its subthreads, by the tabs over them: the board's open thread (BoardThread.tsx). The
// Workbench has the tabs among its editor's (ConvoIn). `first`: the start it shows until its session has your first
// message.
export function OpenConvo({ detail, first = null }: { detail: ThreadDetail; first?: Launch | null }) {
  const t = detail as unknown as ThreadX;
  const tabs = useSubTabs(t, useSubs(t));
  useEffect(() => () => leaveTabs(detail.id), [detail.id]);
  useReadHere(detail, !tabs.x);
  return <ConvoIn detail={detail} first={first} tabs={tabs} strip />;
}
// `tabs`: its subthreads' and which is open; `strip`: with their tabs over it.
function ConvoIn({ detail, first = null, tabs, strip = false }: { detail: ThreadDetail; first?: Launch | null; tabs: TabsOn; strip?: boolean }) {
  const [thinking] = useThinking();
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
  const x = tabs.x;
  const run = isRun(t);
  // Scrolled to its end when it opens, and kept there as it goes on while you're at the end.
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const room = useRef(0); // how tall it was when last put there
  const was = useRef(x?.id);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (was.current !== x?.id) atEnd.current = true;
    was.current = x?.id;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  });
  // And as its room changes: a phone's keyboard, or the box under it growing. The box in it you're typing in (a
  // question's) stays in view over the keyboard.
  useEffect(() => {
    const el = scroller.current;
    const ro = new ResizeObserver(() => {
      room.current = el.clientHeight;
      if (atEnd.current) el.scrollTop = el.scrollHeight;
      const box = document.activeElement;
      if (!el.contains(box) || !keyboardRoom()) return;
      const b = box.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      if (b.top < r.top) el.scrollTop -= r.top - b.top + 12;
      else if (b.bottom > r.bottom) el.scrollTop += b.bottom - r.bottom + 12;
    });
    ro.observe(el);
    // A step reply grows inside the conversation. Its scroll area stays
    // the same height while the box and Send move down towards the keyboard.
    const conversation = el.querySelector(".pw-convo");
    if (conversation) ro.observe(conversation);
    return () => ro.disconnect();
  }, [run]);
  return (
    <>
      {strip || run ? (
        <div className="wb-subtabs" data-tabs-of={s.id}>
          <SubTabs s={t} on={tabs} />
        </div>
      ) : null}
      {s.goal?.text ? (
        <div className="wb-goal">
          <GoalBar s={t} />
        </div>
      ) : null}
      <div
        className="wb-chat"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          // By the room it had, when that has just changed: iOS says it scrolled after the keyboard has come up over it.
          atEnd.current = el.scrollHeight - el.scrollTop - Math.max(el.clientHeight, room.current) < 80;
        }}
      >
        <article className="post post--full wb-post">
          {run ? (
            <div className="comments pw-convo">
              <RunBody detail={detail} on={tabs} layout="workbench" />
            </div>
          ) : x ? (
            <div className="comments spane" style={hueVars(x.thread?.agent || s.agent)} data-sub-pane={x.id}>
              <SubHead parent={t} x={x} />
              <SubBody parent={t} x={x} whole />
            </div>
          ) : (
            <>
              {first ? (
                <div className="comments">
                  <StartBubble l={first} />
                </div>
              ) : (
                <EditFold.Provider value={WB_FOLD}>
                  <Convo s={s} detail={detail} steps={allSteps} turn={steps?.turn} qs={qs} canWrite={canWrite} opts={false} />
                </EditFold.Provider>
              )}
              {showsLive(t) ? (
                <div className="comments">
                  <LiveLine s={t} said={thinking} />
                </div>
              ) : waiting ? (
                <div className="comments">
                  <InConvo thread={t}>
                    <WaitingElsewhere thread={t} />
                  </InConvo>
                </div>
              ) : showsFallback(t) ? (
                <div className="comments">
                  <FallbackLive s={t} />
                </div>
              ) : null}
              {(queue.length > 0 || s.waiting?.length > 0) && (
                <div className="comments">
                  <WaitTray s={t} list={s.waiting} />
                  <QueueTray s={t} queue={queue} />
                </div>
              )}
              <BgTasks s={t} />
            </>
          )}
        </article>
      </div>
      <div className="wb-reply">
        <ReplyCard>
          {run ? (
            <RunFoot detail={detail} on={tabs} />
          ) : x ? (
            <SubFoot parent={t} x={x} />
          ) : (
            <ReplyBox s={t} wide name={tabs.tabs.length ? threadName(s) : undefined} />
          )}
        </ReplyCard>
      </div>
    </>
  );
}

// The sidebar's Details: About this thread, with its pull requests (its own and its subthreads', under its subthreads),
// then its assets (what it sent you, what it made that isn't code, the pictures it saw).
function WbDetails({ detail }: { detail: ThreadDetail }) {
  const chg = useApp((st) => (st.open?.id === detail.id ? st.open.chg : null));
  const steps = useApp((st) => (st.open?.id === detail.id ? st.open.steps : null));
  const t = { ...detail, files: detail.files || [] } as unknown as ThreadX;
  const prs = useThreadPrs(t);
  const prCard =
    prs.n > 0 ? (
      <section className="card rail-card" data-prs-card>
        <h3 className="rail-h">
          Pull requests <span className="n">{prs.n}</span>
        </h3>
        {prs.rows}
      </section>
    ) : null;
  return (
    <div className="wb-pane wb-pane--about">
      <ThreadSide s={t} brief more={prCard} />
      <AssetsPane s={detail} chg={chg} steps={steps?.steps || []} fold="wb-assets" />
    </div>
  );
}
