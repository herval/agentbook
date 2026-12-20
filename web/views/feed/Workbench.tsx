// The Feed as a workbench (agentbook.feedView "workbench"), laid out as Conductor lays out its workspaces: the feed's
// threads in a rail on the left, grouped by workspace (or by how they're going, or by machine), the one you opened in
// the middle as its conversation with the box to write to it, and on the right what it made: About this thread (its
// pull request first), its changes with their diffs and under them its assets (what it made that isn't code, what it
// sent you, the pictures it saw), each folding, its terminal (a shell in its folder), and a preview of the server it
// has running. In the rail a thread that needs you comes first, with what it asks under its title; then those working,
// those unread, the rest, and those done last; a group folds under its name. It looks the way Conductor
// and Claude's desktop app do: the conversation in a centred column with no avatars (yours in a bubble on the right,
// the agent's as plain text), its box a card floating at its foot, a new thread's box in the middle of the window.
// The rail and the right pane are dragged wider by their edges, and ▥ in the thread's head hides the pane.
// The open thread is in the address (#/?open=<thread>), and while the Workbench shows, a thread's address (⌘K, the
// bell, a link) opens the thread in it (route.ts followHash); a thread started from its New thread opens in it at
// once, as launch:<id> until it has its thread. This browser keeps the open thread too (agentbook.wbOpen), for a
// bare #/, and the right pane's tab (wbTab), whether it shows (wbSide), the widths (wbRailW, wbSideW) and the folded
// groups (wbFolded); ↑ ↓ move through the rail.
// A narrower window has the right pane as a drawer over the conversation (SIDE_DRAWER), and a phone the rail too
// (NARROW): ▥ opens the pane's, the list button at the head's start the rail's, and they shut when you pick something
// in them, tap beside them or press Esc.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { agentName, agentWhere, inCloud, postOwner, threadName, workspaces } from "../../lib/agents.ts";
import { ago, hueVars, plural } from "../../lib/format.ts";
import { NARROW, useMedia } from "../../lib/chrome.ts";
import { useDismiss, usePref } from "../../lib/hooks.ts";
import { useReadInView } from "../../lib/read.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { agentHref, BY_ITSELF, go, openHref, openOn, replaceHash, threadHref, threadPageHref, useRoute } from "../../lib/route.ts";
import { getApp, threadRow, useApp } from "../../lib/store.ts";
import { showsAsLive, showsAsNeeds, statusSubOf } from "../../lib/sub-status.ts";
import { dockView, leaveTerminal, onDock } from "../../lib/terminal.ts";
import { useOpenThread } from "../../lib/thread.ts";
import type { FeedList, LaunchRow as Launch, Message, Question, Thread, ThreadDetail } from "../../lib/types.ts";
import type { PrCard } from "../../../plugin/shared/types.ts";
import { StatusChip } from "../../components/Chips.tsx";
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
import { Hl } from "../../components/post/util.tsx";
import "../../components/thread/card-parts.tsx";
import { ArchiveIcon, archivable, archiveThread } from "../../components/thread/Actions.tsx";
import { Bubble } from "../../components/thread/Bubble.tsx";
import { ChangesSection, EditFold } from "../../components/thread/Changes.tsx";
import { Convo, ConvoOpts, useThinking } from "../../components/thread/Convo.tsx";
import { ChgSize, writable } from "../../components/thread/diff-view.tsx";
import { LiveLine, showsLive } from "../../components/thread/Live.tsx";
import { resetThreadUi, setThreadUi } from "../../components/thread/page-ui.ts";
import { QueueTray, ReplyBox, WaitTray, useGoneFolder } from "../../components/thread/ReplyBox.tsx";
import { prsOf, useThreadPrs } from "../../components/thread/Results.tsx";
import { ThreadSide, WhereRows } from "../../components/thread/Side.tsx";
import { BgTasks } from "../../components/thread/BgTasks.tsx";
import { SubBody, SubFoot, SubHead } from "../../components/thread/SubPane.tsx";
import { useSubs } from "../../components/thread/Subs.tsx";
import { SubTabs, leaveTabs, useSubTabs } from "../../components/thread/SubTabs.tsx";
import { AssetsPane } from "../../components/thread/Assets.tsx";
import { PreviewPane } from "../../components/thread/Preview.tsx";
import { TermPane } from "../../components/thread/TermDock.tsx";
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

type Lane = "needs" | "live" | "idle" | "done";
const LANES: [Lane, string][] = [
  ["needs", "Needs you"],
  ["live", "Working"],
  ["idle", "Idle"],
  ["done", "Done"],
];
const needsYou = (t: Thread) => showsAsNeeds(t) || (t.open_questions || 0) > 0;
const laneOf = (t: Thread): Lane => (needsYou(t) ? "needs" : showsAsLive(t) ? "live" : t.finished || t.archived || t.effective === "done" ? "done" : "idle");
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
    <span className="wb-ask">{askLine(t, row, qs)}</span>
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
          <Hl text={t.title || t.label || "Untitled thread"} />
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
      <button className={cls} type="button" data-wb-row={t.id} aria-current={on ? "true" : undefined} style={hueVars(t.agent)} onClick={() => pick(t.id)}>
        {body}
      </button>
      {archivable(t) && (
        <button className="wb-arch" type="button" data-wb-archive={t.id} title={label} aria-label={`${label} ${t.title || t.label || "this thread"}`} onClick={() => archive(t)}>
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
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    let w = width;
    document.body.classList.add("wb-dragging");
    const move = (ev: PointerEvent) => {
      w = clampW(width + (which === "rail" ? ev.clientX - x0 : x0 - ev.clientX), b);
      box.current?.style.setProperty(`--wb-${which}`, `${w}px`);
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      document.body.classList.remove("wb-dragging");
      setWidth(w);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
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
// Which drawers are open, for now: a drawer starts shut.
let drawers = { rail: false, side: false };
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
// Whether the right pane shows, and showing or hiding it (▥ in the thread's head): this browser keeps it where it's a
// column, and a drawer is open only until you shut it or pick a thread.
export function useWbSide(): [boolean, (on: boolean) => void] {
  const [kept, keep] = usePref("wbSide", true);
  const drawn = useMedia(SIDE_DRAWER);
  const d = useDrawers();
  return drawn ? [d.side, (on) => setDrawers({ side: on })] : [kept, keep];
}
// The rail's drawer, on a phone: the button at the start of the open thread's head.
function RailButton() {
  if (!useMedia(NARROW)) return null;
  return (
    <button className="icon-btn wb-railbtn" type="button" title="Threads" aria-label="Show the threads" onClick={() => setDrawers({ rail: true, side: false })}>
      <Icon name="sidebar" />
    </button>
  );
}
// A head with just that button, for a pane with no thread in it (a new one, one loading): on a phone only.
function BareHead() {
  if (!useMedia(NARROW)) return null;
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
  const [side] = useWbSide();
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
  // Picking in the rail's drawer shuts it, to show what you picked.
  const pick = (id: string) => {
    setOpen(id);
    setDrawers({ rail: false });
  };
  // Archiving a row takes it off the rail: the open one's, the row below it opens (else the one above), as in a mail
  // inbox.
  const archive = async (t: Thread) => {
    const rows = shown.filter((id) => !id.startsWith("launch:"));
    const at = rows.indexOf(t.id);
    const next = rows[at + 1] || rows[at - 1] || "";
    if ((await archiveThread(t.id, !t.archived)) && t.id === open) setOpen(next, true);
  };
  // The address says what's open once the rail has loaded (one that doesn't gets it written in), and this browser keeps
  // what the address says (Back, a link).
  const loaded = !!F;
  useEffect(() => {
    if (!loaded) return;
    if (current && current !== asked) setOpen(current, true, !asked);
    else if (asked && asked !== kept) keep(asked);
  }, [loaded, current, asked]);
  const fold = (key: string, on: boolean) => setFolded(on ? [...folded.filter((k) => k !== key), key] : folded.filter((k) => k !== key));
  const box = useRef<HTMLDivElement>(null);
  // ↑ ↓ move through the rail, when you aren't typing.
  const at = useRef({ shown, current, setOpen });
  at.current = { shown, current, setOpen };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (drawers.rail || drawers.side)) return setDrawers({ rail: false, side: false });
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
  const railShut = railDrawn && !drawn.rail;
  const list = (
    <div className={`wb-railbox${railDrawn && drawn.rail ? " is-open" : ""}`} inert={railShut} aria-hidden={railShut || undefined}>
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
  // A thread starting has the right pane's room as its thread will, so nothing moves as it becomes that.
  const paned = !!(open || launch);
  const scrim = (railDrawn && drawn.rail) || (sideDrawn && side && paned);
  const cls = `wb${side && paned && !sideDrawn ? "" : " wb--noside"}${sideDrawn ? " wb--sidedrawer" : ""}${railDrawn ? " wb--raildrawer" : ""}`;
  return (
    <div className={cls} ref={box} style={sized}>
      {list}
      {scrim ? <div className="wb-scrim" aria-hidden="true" onClick={() => setDrawers({ rail: false, side: false })} /> : null}
      {writing && compose ? (
        <div className="wb-mid wb-new">
          <BareHead />
          <div className="wb-new-in">
            <h2 className="wb-title wb-hello">Start a thread</h2>
            <Composer {...compose} onStarted={(lid) => setOpen(lid ? `launch:${lid}` : "")} />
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
        <WbOpen key={open} id={open} start={startOf.get(open) || null} grip={<Grip which="side" box={box} width={sideW} setWidth={setSideW} />} />
      ) : (
        <div className="wb-mid">
          <BareHead />
          <p className="wb-note muted">{railDrawn ? "Pick a thread from the list." : "Pick a thread on the left."}</p>
        </div>
      )}
    </div>
  );
}

// A thread you just started, while it starts: what it's doing, or why it couldn't start. It becomes its thread here.
function WbLaunch({ id, feed: F, onThread }: { id: string; feed: FeedList | null; onThread: (thread: string, l: Launch) => void }) {
  const l = useApp((st) => (st.data?.launches || []).find((x) => x.id === id)) || (F?.records[`launch:${id}`] as unknown as Launch | undefined);
  const seen = useRef(false);
  if (l) seen.current = true;
  useEffect(() => {
    if (l?.post) onThread(l.post, l);
  }, [l?.post]);
  if (!l)
    return (
      <div className="wb-mid wb-starting">
        <BareHead />
        <p className="wb-note muted">{seen.current ? "It was archived, or it's gone." : "Starting…"}</p>
      </div>
    );
  return <WbStarting l={l} />;
}

// Which start each thread opened here came from (WbLaunch), for it to show as that until its conversation is in.
const startOf = new Map<string, Launch>();
// A start as its thread will show: your message first, what it's doing (or why it couldn't start) under it, and its
// right pane, which has what it is until it has what it made. Its thread opens in its place (WbChat) with nothing
// moving.
const startMsg = (l: Launch) => ({ id: `launch:${l.id}`, from: "human", text: l.prompt || "", at: l.at, ...(l.user ? { user: l.user } : {}) }) as unknown as Message;
const startThread = (l: Launch) => ({ id: `launch:${l.id}`, agent: l.agent, label: null, title: l.prompt, mine: true, files: [], messages: [] }) as unknown as Thread;
function StartBubble({ l }: { l: Launch }) {
  return <Bubble m={startMsg(l)} s={startThread(l)} />;
}
const startTitle = (l: Launch) => plainMentions((l.prompt || "").split("\n")[0]) || "New thread";
function WbStarting({ l }: { l: Launch }) {
  const [side] = useWbSide();
  const title = startTitle(l);
  return (
    <>
      <div className="wb-mid" style={hueVars(l.agent)}>
        <header className="wb-head">
          <RailButton />
          <h2 className="wb-title" title={title}>
            {title}
          </h2>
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
      {side ? <WbStartSide l={l} /> : null}
    </>
  );
}
function WbStartSide({ l }: { l: Launch }) {
  const [, setSide] = useWbSide();
  const where = (l.cwd || l.root || "").split("/").pop() || "";
  const machine = agentWhere(l.agent).machine;
  // The workspace whose checkout it starts in, on its machine where that's known.
  const ws = l.root ? workspaces().find((w) => w.checkouts.some((c) => c.root === l.root && (!machine || c.machine === machine))) || null : null;
  return (
    <aside className="wb-side" aria-label="What it made">
      <div className="wb-tabs" role="tablist">
        <button type="button" role="tab" aria-selected="true" data-wb-tab="about" className="is-on">
          About
        </button>
        <button className="icon-btn wb-drawer-x" type="button" title="Close" aria-label="Close the pane" onClick={() => setSide(false)}>
          <Icon name="x" />
        </button>
      </div>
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
          <p className="muted wb-start-note">What it changes shows here once it's started.</p>
        </section>
      </div>
    </aside>
  );
}

// The open thread: its conversation in the middle, what it made on the right.
function WbOpen({ id, start, grip }: { id: string; start: Launch | null; grip: ReactNode }) {
  const o = useOpenThread(id);
  const detail = o?.detail || null;
  const [side] = useWbSide();
  const rowUnread = useApp((st) => !!(st.rows[id]?.unread || st.more[id]?.unread));
  useReadInView(id, !!(detail?.unread || rowUnread));
  // Its whole conversation, not its last three.
  useLayoutEffect(() => {
    setThreadUi({ convoAll: true });
    return () => resetThreadUi();
  }, [id]);
  // Its terminal is a tab of the right pane (TermPane), off the page with the thread.
  useEffect(() => () => leaveTerminal(), [id]);
  if (!detail)
    return start && !o?.gone ? (
      <WbStarting l={start} />
    ) : (
      <div className="wb-mid">
        <BareHead />
        {o?.gone ? <p className="wb-note muted">Thread not found.</p> : <Loading />}
      </div>
    );
  if (detail.talk)
    return (
      <div className="wb-mid">
        <BareHead />
        <p className="wb-note">
          <b>{detail.title}</b> is a thread of yours with several agents. <a href={threadHref(detail.id)}>Open it</a>
        </p>
      </div>
    );
  return (
    <>
      <WbChat detail={detail} start={start} />
      {side ? <WbSide detail={detail} grip={grip} /> : null}
    </>
  );
}

function WbChat({ detail, start }: { detail: ThreadDetail; start: Launch | null }) {
  const [side, setSide] = useWbSide();
  const steps = useApp((st) => (st.open?.id === detail.id ? st.open.steps : null));
  const t = { ...detail, files: detail.files || [] } as unknown as ThreadX;
  // Until its session has your first message, the one you started it with shows in its place.
  const first = start && !(detail.messages || []).length ? start : null;
  return (
    <div className="wb-mid" style={hueVars(detail.agent)}>
      <header className="wb-head">
        <RailButton />
        <h2 className="wb-title" title={first ? startTitle(first) : detail.title || detail.label}>
          {first ? startTitle(first) : <Hl text={detail.title || detail.label} />}
        </h2>
        <p className="wb-sub">
          <StatusChip thread={t} />
          <PrMark t={t} />
        </p>
        <span className="wb-acts">
          <ConvoOpts s={{ ...detail, messages: (detail.messages || []).filter((m) => !m.queued), files: detail.files || [] }} steps={steps?.steps || []} />
          <ArchiveIcon s={t} />
          <a className="icon-btn" href={threadPageHref(detail.id)} title="Open page" aria-label="Open page">
            <Icon name="maximize" />
          </a>
          <button className={`icon-btn${side ? " is-on" : ""}`} type="button" aria-pressed={side} title={side ? "Hide the right pane" : "Show its changes, terminal and preview"} aria-label="Right pane" onClick={() => setSide(!side)}>
            <Icon name="panel" />
          </button>
        </span>
      </header>
      <OpenConvo key={detail.id} detail={detail} first={first} />
    </div>
  );
}
// The open thread's conversation, scrolled to its end and kept there as it goes on, and under it the box to write to
// it, or those of one of its subthreads, by the tabs over them (the board's open thread has it too: BoardThread.tsx).
// `first`: the start it shows until its session has your first
// message.
export function OpenConvo({ detail, first = null }: { detail: ThreadDetail; first?: Launch | null }) {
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
  const tabs = useSubTabs(t, useSubs(t));
  const x = tabs.x;
  useEffect(() => () => leaveTabs(s.id), [s.id]);
  // Scrolled to its end when it opens, and kept there as it goes on while you're at the end.
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const was = useRef(x?.id);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (was.current !== x?.id) atEnd.current = true;
    was.current = x?.id;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  });
  return (
    <>
      <div className="wb-subtabs" data-tabs-of={s.id}>
        <SubTabs s={t} on={tabs} />
      </div>
      <div
        className="wb-chat"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <article className="post post--full wb-post">
          {x ? (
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
        <div className="wb-replycard comments">
          {x ? (
            <SubFoot parent={t} x={x} />
          ) : (
            <ReplyBox s={t} wide name={tabs.tabs.length ? s.label : undefined} />
          )}
        </div>
      </div>
    </>
  );
}

type Tab = "about" | "changes" | "terminal" | "preview";
// Tabs it had before About took in its pull request and Changes its assets, as kept in this browser: where they went.
const MOVED: Record<string, Tab> = { pr: "about", assets: "changes" };
function WbSide({ detail, grip }: { detail: ThreadDetail; grip: ReactNode }) {
  const chg = useApp((st) => (st.open?.id === detail.id ? st.open.chg : null));
  const steps = useApp((st) => (st.open?.id === detail.id ? st.open.steps : null));
  const [kept, setTab] = usePref<string>("wbTab", "");
  const [, setSide] = useWbSide();
  const t = { ...detail, files: detail.files || [] } as unknown as ThreadX;
  // Its own and its subthreads', under its subthreads, a row each as they have.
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
  const changed = !!chg && (chg.files.length > 0 || chg.commits.length > 0 || chg.totals.files > 0);
  // A shell and its servers are its owner's, on its machine: not for one in the cloud, or one with no folder.
  const local = t.mine !== false && t.rt?.kind !== "cloud" && !!(t.cwd || t.root);
  const tabs: [Tab, string, ReactNode][] = [
    ["about", "About", null],
    ["changes", "Changes", chg?.totals.files ? <ChgSize add={chg.totals.add} del={chg.totals.del} /> : null],
    ...(local
      ? ([
          ["terminal", "Terminal", null],
          ["preview", "Preview", null],
        ] as [Tab, string, ReactNode][])
      : []),
  ];
  // The tab you were on, when this thread has it; else About when it has a pull request, what it changed, or About.
  const first: Tab = prs.n ? "about" : changed || !local ? "changes" : "about";
  const want = MOVED[kept] || kept;
  const tab = (tabs.some(([k]) => k === want) ? want : first) as Tab;
  // A terminal opened from another tab (About's Open terminal, a block run with ▶) shows in its own.
  const term = useSyncExternalStore(onDock, dockView);
  const termHere = term?.post === detail.id ? term.tid : "";
  useEffect(() => {
    if (termHere && tab !== "terminal") setTab("terminal");
  }, [termHere]);
  return (
    <aside className="wb-side" aria-label="What it made">
      {grip}
      <div className="wb-tabs" role="tablist">
        {tabs.map(([k, label, extra]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} data-wb-tab={k} className={tab === k ? "is-on" : undefined} onClick={() => setTab(k)}>
            {label}
            {extra}
          </button>
        ))}
        <button className="icon-btn wb-drawer-x" type="button" title="Close" aria-label="Close the pane" onClick={() => setSide(false)}>
          <Icon name="x" />
        </button>
      </div>
      <div className={`wb-pane wb-pane--${tab}`}>
        {tab === "changes" ? (
          <>
            <ChangesSection s={detail} fold="wb-changes" />
            <AssetsPane s={detail} chg={chg} steps={steps?.steps || []} fold="wb-assets" />
          </>
        ) : tab === "terminal" ? (
          <TermPane s={t} />
        ) : tab === "preview" ? (
          <PreviewPane s={t} />
        ) : (
          <ThreadSide s={t} brief more={prCard} />
        )}
      </div>
    </aside>
  );
}
