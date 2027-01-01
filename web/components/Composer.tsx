// The composer: writing on an agent's wall starts a session (app.ts composer, with "the composer: who can see it, and
// pulling from the cloud"). The box that starts a thread, on the Feed, an agent's wall (`agent`), a page (`page`,
// `bar`: in its threads bar), a group, a task, a worktree (`wip`), a dashboard (`dash`) or a routine. Its logic is
// bar/compose-state.ts; its picks, kept in this browser, bar/compose.ts.
import { AddAgentButton } from "./agents/AddAgentDialog.tsx";
import { useCallback, useEffect, useRef } from "react";
import type { ComponentProps, ReactNode, TouchEvent as ReactTouchEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import { agentName, inactiveAgent, offlineWhy, startable, hiddenAgent, tildeOn, waits } from "../lib/agents.ts";
import { pickFile, post, sendStaged } from "../lib/api.ts";
import { PHONE, useChrome, useMedia } from "../lib/chrome.ts";
import { getDraft, setDraft, useDraft } from "../lib/hooks.ts";
import { GROUP_MENTION, TASK_MENTION, groupNamed, taskNamed } from "../lib/mentions.tsx";
import { typeOfPage } from "../lib/artifacts.ts";
import { canEdit } from "../lib/may.ts";
import { go, NO_SCOPE, scopeHref, useRoute } from "../lib/route.ts";
import { agentOf, getApp } from "../lib/store.ts";
import { toast } from "../lib/toast.ts";
import type { AgentRow, GroupRow, PageData, PageRow, Route, TaskRow } from "../lib/types.ts";
import { CloudBox } from "./bar/compose-cloud.tsx";
import type { PullFrom } from "./bar/compose-cloud.tsx";
import { boxStarted, branchRequest, cloudOf, FEED_DRAFT, pickedGroup, putBack, sending, setComposeUi, startGoal, startMode, startWithOf, useComposeUi, useStartWith, wantBranches, writesPage } from "./bar/compose-state.ts";
import type { StartWith } from "./bar/compose-state.ts";
import { setBoxPicks, setCompose, useCompose } from "./bar/compose.ts";
import type { ComposePicks } from "./bar/compose.ts";
import { agentFor, agentsFor, goesTo, launchAt, launchChips } from "./bar/launch-opts.tsx";
import { ChipRow } from "./bar/SettingsChip.tsx";
import { hereScopeOf, useBar } from "./bar/scope.ts";
import { groupById, groupMine } from "./groups/groups.ts";
import { Icon } from "./Icon.tsx";
import { MenuPick } from "./MenuPick.tsx";
import { MsgBox } from "./MsgBox.tsx";
import { FlowTarget, RunMention, useFlowBox } from "./bar/flow-mention.tsx";
import { PollButton } from "./post/Poll.tsx";
import { applyPreset, howPicks, presetUsed, usePresets } from "./bar/presets.tsx";
import type { PresetPlace } from "./bar/presets.tsx";
import type { AbBox } from "./MsgBox.tsx";
import { barHref, pageById, plainMentions, writesPages } from "./pages/pages.ts";
import { bumpRoutines, routineAgent } from "./routines/routines.ts";
import { PgIco } from "./tasks/Chips.tsx";
import { ForTaskChip } from "./tasks/Lists.tsx";
import { ownPicks } from "./tasks/picks.tsx";
import { oneOf, taskById, taskPrompt, useSendTask } from "./tasks/tasks.ts";
import { talkRows } from "./thread/guest-rows.ts";
import { toHintText } from "./thread/Guests.tsx";
import { putBackStaged, saidWith, stage, StagedChips, takeStaged, useStaged } from "./thread/staged.tsx";
import { ComposeShare } from "./bar/ComposeShare.tsx";
import { StartButton } from "./bar/StartButton.tsx";
import { openAddWs } from "./workspaces/addws.ts";
import { prLaunch, prPlace, useWorld, wipAgent, wipById, wipLaunch, wipWs } from "./worktrees/wips.ts";
import type { Wip } from "./worktrees/wips.ts";
import { startTalk } from "../views/thread/talk.ts";
import { ADMIN } from "../../plugin/shared/admin.ts";
import { goalAsk } from "../../plugin/shared/goals.ts";
import type { AdminPlace } from "../../plugin/shared/admin.ts";

// Machine and agent have separate menus. Their picks name one agent on that machine, which decides the projects
// it can work in. Switching machines keeps the agent's kind when one is available there.
// `page`: a post for a page (its id), "new" for one to make or the page to change. Only agents that can write pages
// take it, the ones on the page's machine first. Without one, the composer picks where the thread goes:
// your feed, or a page you follow, as if you'd started it there.
// `bar`: in a page's threads bar, where "it" is the page beside it.
// `task`: on a task's page, above its threads, for a thread on it: its agent and workspace picked to start with, with how
// that agent starts when the task says so, and what you pick there kept for it alone. In its group, when it's in one of
// yours.
// `wip`: a branch's or a pull request's page, for a thread on it (`box`, its placeholder): the agents on the machine
// that has it, the branch said rather than picked, and the agent you pick there kept for it alone.
// `dash`: a new page that's a dashboard (Dashboards' own composer); `art`, one that's an app, `canvas` a canvas, `slides` a deck,
// `design` a design system, `model3d` a 3D model, and `take` one brought in from a claude.ai link (Artifacts' New and Import).
// `routine`: a routine's page, for a thread on it (routine-threads.ts): an agent's own ("<agent>/<job>", with `agent`
// its agent), or one of agentbook's (its id), with its agent picked to start with and what you pick there kept for it
// alone. It starts with no workspace unless you pick one, and goes on your feed.
// `onStarted`: told once a thread starts from it, with its launch's id when it has one (an agent's routine's page
// reads its threads again; the Workbench opens it).
export interface ComposerProps {
  agent?: string;
  page?: string | null;
  bar?: boolean;
  group?: string | null;
  // In a group's: its Poll button, pressed.
  onPoll?: () => void;
  task?: string | null;
  wip?: string | null;
  // The box's placeholder, where its screen says what to start there (a branch's page, a routine's).
  box?: string;
  dash?: boolean;
  art?: boolean;
  canvas?: boolean;
  slides?: boolean;
  design?: boolean;
  model3d?: boolean;
  take?: boolean;
  routine?: string | null;
  // On phones (<= 560px), collapse behind a bottom-right FAB that opens a full-width bottom sheet; in a page's threads
  // bar (`bar`), behind a box in its place that opens it, since the bar is a sheet itself there and the keyboard
  // pushes a box inside it off screen.
  sheet?: boolean;
  onStarted?: (lid?: string) => void;
  // Told once a thread of your own starts from it (You picked), with its id.
  onOwn?: (id: string) => void;
}

// A routine's composer: its key (where its picks are kept, and its box's draft), its job, the agent it runs as, and
// for one of agentbook's (`mine`), the page it keeps.
interface RoutineAt {
  key: string;
  job: string;
  agent: string | null;
  mine: boolean;
  page: PageRow | null;
  name: string;
}
// An agent's routine ("<agent>/<job>" on its wall's routine page), or one of agentbook's (its id), as the old page
// handed it to the composer.
function routineOf(id: string, agentId: string | undefined, data: PageData): RoutineAt {
  if (agentId) return { key: id, job: id.startsWith(`${agentId}/`) ? id.slice(agentId.length + 1) : id.slice(id.indexOf("/") + 1), agent: agentId, mine: false, page: null, name: "" };
  const r = (data.routines || []).find((x) => x.id === id);
  const page = r?.page ? (data.pages || []).find((p) => p.id === r.page) || null : null;
  return { key: id, job: id, agent: r ? routineAgent(r) : null, mine: true, page, name: r?.name || "" };
}

// A box saying why no thread can start here, with the way to add agents where that's the fix.
function Empty({ children }: { children: ReactNode }) {
  return <section className="card compose compose--empty">{children}</section>;
}

// The round pencil at a phone's bottom right that starts a thread (the Feed's, and the chat's list), with a dot while
// there's a draft in the box it opens.
export function ComposeFab({ draft = FEED_DRAFT, ...rest }: { draft?: string } & ComponentProps<"button">) {
  const [text] = useDraft(draft);
  const files = useStaged("launch").length > 0;
  const hasDraft = !!text.trim() || files;
  const name = hasDraft ? "Resume draft thread" : "New thread";
  return (
    <button {...rest} className={`compose-fab${hasDraft ? " has-draft" : ""}`} type="button" aria-label={name} title={name}>
      <Icon name="pencil" />
      {hasDraft ? <span className="compose-fab-dot" aria-hidden="true" /> : null}
    </button>
  );
}

export function Composer(props: ComposerProps) {
  const data = useWorld();
  const route = useRoute();
  const picks = useCompose();
  const lists = useComposeUi((s) => s.branchLists);
  const here = useBar((s) => oneOf(hereScopeOf(s, route), "workspace"));
  const gatewayAt = useComposeUi((s) => s.gatewayAt);
  const sendingTask = useSendTask((s) => s.forTask);
  if (!data) return null;
  // The workspace where you are names: its page, a filter, or that of the task being sent.
  const hereWs = oneOf(route.scope, "workspace") || (route.name === "workspace" ? route.id : null) || here || (sendingTask && taskById(sendingTask)?.workspace) || null;
  const m = composeModel(props, data, route, picks, lists, hereWs, gatewayAt);
  if (m.kind === "empty") return <>{m.empty}</>;
  return <ComposeForm key={m.draft} m={m} sheet={!!props.sheet} onStarted={props.onStarted} onOwn={props.onOwn} onPoll={props.onPoll} />;
}

// Everything the composer shows, and what starting a thread from it sends: a port of the old composer(), with what
// its form's hidden inputs held as values.
function composeModel(props: ComposerProps, data: PageData, route: Route, picks: ComposePicks, lists: ReturnType<typeof useComposeUi.getState>["branchLists"], hereWs: string | null, gatewayAt: string) {
  const agentId = props.agent || null;
  if (agentId && inactiveAgent(data.agents?.find((a) => a.id === agentId))) {
    return { kind: "empty" as const, empty: <Empty><p>{agentName(agentId)} is deactivated. Activate it on its profile to start new threads.</p></Empty> };
  }
  const { bar = false, dash = false, art = false, canvas = false, slides = false, design = false, model3d = false, take = false, box = "" } = props;
  const task: TaskRow | null = props.task ? taskById(props.task) || ({ id: props.task, text: "" } as TaskRow) : null;
  const wip: Wip | null = props.wip ? wipById(props.wip) : null;
  const routine = props.routine ? routineOf(props.routine, props.agent, data) : null;
  const page: PageRow | "new" | null = props.page === "new" ? "new" : props.page ? (data.pages || []).find((p) => p.id === props.page) || ({ id: props.page, title: props.page } as PageRow) : null;
  let group: GroupRow | null = props.group ? groupById(props.group) || null : null;
  if (props.wip && !wip) return { kind: "empty" as const, empty: null };
  const tg = task?.group && groupById(task.group);
  if (tg && groupMine(tg) && !tg.archived) group = tg;
  const at = wip ? (wip.kind === "pr" ? prPlace(wip) : wip) : null;
  const tpKey = task ? task.id : wip ? `wip:${wip.id}` : routine ? `routine:${routine.key}` : null;
  const mine = tpKey ? picks.taskPicks[tpKey] || {} : null;
  const tp = task ? ownPicks(task, mine, group) : mine;
  const agentPick = tp ? (tp.agent ?? (task ? task.agent || task.sent?.at(-1)?.agent || picks.agentPick : routine ? routine.agent : at && wipAgent({ machine: at.machine, posts: wip.posts })?.id)) : picks.agentPick;
  const wsPick = tp ? (tp.ws ?? (routine ? "" : task?.workspace || picks.wsPick)) : picks.wsPick;
  // The feed's composer can start a thread of yours instead: You, above the agents. The
  // agents you @ in it join it; it runs nowhere itself, and goes on your feed, not on a page or in a group.
  const canYou = !agentId && !page && !group && !task && !wip && !routine;
  const you = canYou && agentPick === "~you";
  const { places, circles, onto, into, value: goes } = goesTo(page || group || you || task || wip || routine ? null : picks.pagePick, agentId || undefined);
  const pg: PageRow | "new" | null = page || onto;
  // In a group: its own composer's, or the one picked as where it goes.
  const grp = group || into;
  let agents: AgentRow[] = agentsFor(pg, grp);
  // On a branch or a pull request: the agents that work in folders, on the machine that has it.
  if (wip) {
    agents = agents.filter((a) => at && a.machine === at.machine && a.folders !== false && !a.offline);
    if (!agents.length)
      return {
        kind: "empty" as const,
        empty: (
          <Empty>
            <p>
              <b>No agent can start a thread here.</b> {at ? `None of yours on ${at.machine} is online.` : `No machine has a checkout of ${wip.ws?.name || "its repo"} to work in.`}
            </p>
          </Empty>
        ),
      };
  }
  // On one of agentbook's routines: the agents with agentbook's tools (ab_routine_write), and the one it runs as. One of
  // a page's: those that can write the page, as its thread goes on the page (routine-threads.ts).
  if (routine?.mine) agents = agents.filter((a) => (routine.page ? writesPage(a, routine.page) : writesPages(a.kind) || a.id === routine.agent));
  if (pg && !agents.length)
    return {
      kind: "empty" as const,
      empty: (
        <Empty>
          <p>
            <b>No agent here can write pages.</b> Claude Code's and Codex's can, once a machine of yours runs one.
          </p>
        </Empty>
      ),
    };
  // Agents you have, all of them offline: say why, rather than that there are none.
  const mineAll = (data.agents || []).filter((a) => startable(a) && !hiddenAgent(a));
  const off = !agents.length && !agentId && !page && mineAll.find((a) => a.offline);
  if (off)
    return {
      kind: "empty" as const,
      empty: (
        <Empty>
          <p>
            <b>{mineAll.length > 1 ? "Your agents are offline." : `${agentName(off.id)} is offline.`}</b> {offlineWhy(off)}
          </p>
          <AddAgentButton className="btn">
            <Icon name="bot" />
            Add agents
          </AddAgentButton>
        </Empty>
      ),
    };
  if (!agents.length && !agentId && (data.agents || []).some((a) => a.mine !== false && inactiveAgent(a))) {
    return { kind: "empty" as const, empty: <Empty><p>No active agents are available to start a thread.</p><a className="btn" href="#/agents">Activate an agent</a></Empty> };
  }
  if (!agents.length && !agentId)
    return {
      kind: "empty" as const,
      empty: (
        <Empty>
          <p>
            <b>No agents of your own yet.</b> They show up once a machine you log in here runs Claude Code, Codex, Hermes or OpenClaw.
          </p>
          <AddAgentButton className="btn">
            <Icon name="plus" />
            Add agents
          </AddAgentButton>
        </Empty>
      ),
    };
  const pick = you ? "~you" : agentId || agentFor(agents, agentPick, pg) || "claude";
  if (agentId) agents = data.agents.filter((a) => a.id === agentId);
  const draft = task ? `task:${task.id}` : wip ? `wip:${wip.id}` : routine ? `routine:${routine.key}` : page ? (page === "new" && dash ? "dash:new" : page === "new" && art ? "art:new" : page === "new" && canvas ? "canvas:new" : page === "new" && slides ? "slides:new" : page === "new" && design ? "design:new" : page === "new" && model3d ? "model:new" : page === "new" && take ? "take:new" : `page:${page === "new" ? "new" : page.id}`) : group ? `group:${group.id}` : FEED_DRAFT;
  // A task's own workspace, one picked for its composer, and a routine's (none) come before an agent's gateway.
  const gateway = tp ? !routine && tp.ws == null && !task?.workspace : undefined;
  const place_ = launchAt({ data, picks: task?.run ? howPicks(tp, picks) : picks, lists, hereWs, gatewayAt, gateway, draft, pick, wsPick, you, wip: !!wip, pg, grp });
  // What a new page, canvas, deck or dashboard can be drawn with: your design systems, and the one you picked last.
  const systems = page === "new" && (dash || art || canvas || slides) ? (data.pages || []).filter((p) => !p.archived && typeOfPage(p) === "design system").sort((a, b) => a.title.localeCompare(b.title)) : [];
  const system = systems.find((p) => p.id === picks.designPick) || null;
  const pageValue = places.length || circles.length ? goes : page ? (page === "new" ? "new" : page.id) : "";
  // Where a preset starts here, even if saved elsewhere. "new" is a launch instruction, never a saved page id.
  const place: PresetPlace = {};
  if (group) place.where = `group:${group.id}`;
  else if (page || tpKey) place.where = page && page !== "new" ? page.id : routine?.page?.id || "";
  if (wip) {
    place.ws = wipWs(wip) || "";
    place.branch = place.ws ? `in:${wip.branch}` : "";
  }

  return {
    kind: "form" as const,
    agentId,
    bar,
    dash,
    art,
    canvas,
    slides,
    design,
    model3d,
    take,
    systems,
    system,
    box,
    task,
    wip,
    routine,
    page,
    group,
    canYou,
    you,
    places,
    circles,
    onto,
    into,
    pg,
    grp,
    pick,
    draft,
    tpKey,
    alone: !!task?.run,
    ...place_,
    pageValue,
    agents,
    place,
    chosen: picks.presetPick[draft],
  };
}
type Model = Exclude<ReturnType<typeof composeModel>, { kind: "empty" }>;

// What the thread it starts is inside, as the server puts it there (server/api/launch.ts): its group, its page and its
// tasks, the ones the box is for, and those named in what's written. On Admin, it runs those ones' threads.
function startsIn(m: Model, text: string, sendingTask: string | null): AdminPlace[] {
  const { task, wip, routine, page, pageValue } = m;
  const named = [...text.matchAll(GROUP_MENTION)].map((x) => groupNamed(x[2])).find((g) => g && canEdit(g) && !g.archived);
  const group = m.group || pickedGroup(pageValue) || named;
  const on = !pickedGroup(pageValue) && pageValue ? (pageValue === "new" ? null : pageById(pageValue)) : routine?.page;
  const onTask = task || (!(page || routine || wip) && sendingTask ? taskById(sendingTask) : null);
  const tasks = [...new Set([onTask, ...[...text.matchAll(TASK_MENTION)].map((x) => taskNamed(x[2]))])].filter((t) => t && !t.scope);
  const short = (s: string) => (s.length > 60 ? `${s.slice(0, 59)}…` : s);
  return [
    ...(group ? [{ kind: "group" as const, id: group.id, name: short(group.name) }] : []),
    ...(on ? [{ kind: "page" as const, id: on.id, name: short(on.title) }] : []),
    ...tasks.map((t) => ({ kind: "task" as const, id: t!.id, name: short(t!.text) })),
  ];
}

// The composer's form: the box, its buttons (pull from the cloud, attach, who can see it), the line under it naming who
// or what it brings in, the cloud box, "For task", what's attached, and the options with Start thread.
function ComposeForm({ m: picked, sheet = false, onStarted, onOwn, onPoll }: { m: Model; sheet?: boolean; onStarted?: (lid?: string) => void; onOwn?: (id: string) => void; onPoll?: () => void }) {
  const { agentId, bar, dash, art, canvas, slides, design, model3d, take, systems, system, box, task, wip, routine, page, group, you, pg, grp, pick, draft, ws, checkout, name, branch, model, effort, pageValue } = picked;
  const [text] = useDraft(draft);
  const sendingTask = useSendTask((s) => s.forTask);
  // As a goal, picked beside Start or typed as /goal, where the agent has one of its own that agentbook drives (as the
  // server says: this page can be newer than the server, or than the agent's machine).
  const goals = !you && page !== "new" && !picked.inGateway && !!agentOf(pick).goals;
  const goalAt = useComposeUi((s) => !!s.goalAt[draft]);
  const goal = goals && (goalAt || goalAsk(text)?.do === "set");
  const onAdmin = useComposeUi((s) => s.adminAt[draft] === pick || (goal && !s.accessAt[draft]));
  const places = you ? [] : startsIn(picked, text, sendingTask);
  const mode = you ? null : startMode(pick, picked.mode, places, onAdmin, goal);
  const m = { ...picked, mode };
  const on = useComposeUi((s) => !!s.sending[draft]);
  const cloudOpen = useComposeUi((s) => s.cloudOpen);
  const sheetOpen = useComposeUi((s) => s.sheetOpen === draft);
  const drawer = useChrome((s) => s.drawer);
  const phone = useMedia(PHONE);
  const asSheet = sheet && phone;
  const stagedFiles = useStaged("launch");
  const hasDraft = !!text.trim() || stagedFiles.length > 0;
  const sharePicked = useStartWith((s) => s[pick]);
  const presets = usePresets();
  const boxRef = useRef<HTMLElement>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const apronRef = useRef<HTMLDivElement>(null);
  const dragStart = useRef<{ y: number; dy: number } | null>(null);
  // Where the page was when the sheet opened: iOS scrolls it (about 400px) to make room for the keyboard, and leaves it
  // there when the keyboard goes, so closing the sheet puts it back.
  const pageY = useRef<number | null>(null);
  const shutSheet = useCallback(() => useComposeUi.setState((s) => (s.sheetOpen === draft ? { sheetOpen: null } : s)), [draft]);
  const closeSheet = useCallback((refocusFab = false) => {
    shutSheet();
    if (refocusFab) requestAnimationFrame(() => fabRef.current?.focus({ preventScroll: true }));
  }, [shutSheet]);
  // Reset sheet state if the viewport widens, a navigation drawer opens, or this composer unmounts.
  useEffect(() => {
    if ((!asSheet || drawer) && sheetOpen) shutSheet();
  }, [asSheet, drawer, sheetOpen, shutSheet]);
  useEffect(() => () => {
    if (sheet) shutSheet();
  }, [sheet, shutSheet]);
  // While the mobile compose sheet is open: lock page scroll, keep the sheet flush above the virtual keyboard,
  // focus the message box, and dismiss on Escape (after any open picker menu handles Escape first).
  useEffect(() => {
    if (!asSheet || !sheetOpen) return;
    document.body.classList.add("compose-sheet-open");
    const syncVv = () => {
      const vv = window.visualViewport;
      const el = sheetRef.current;
      if (!el) return;
      if (vv && (!vv.scale || vv.scale === 1)) {
        const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
        el.style.setProperty("--vv-bottom", `${inset}px`);
        el.style.setProperty("--vv-max-h", `${Math.max(180, Math.round(vv.height - 16))}px`);
        el.classList.toggle("is-kbd", inset > 60);
      }
      // Position the non-fixed white apron in document coordinates starting just below the sheet's rounded top corners
      // so iOS Safari's translucent floating URL/accessory bar (which clips position:fixed) paints over solid white
      // instead of leaking the scrollable feed underneath.
      if (apronRef.current) {
        const top = Math.max(0, Math.round(window.scrollY + el.getBoundingClientRect().top + 24));
        apronRef.current.style.top = `${top}px`;
      }
    };
    syncVv();
    window.visualViewport?.addEventListener("resize", syncVv);
    window.visualViewport?.addEventListener("scroll", syncVv);
    window.addEventListener("resize", syncVv);
    window.addEventListener("scroll", syncVv, { passive: true });
    const elNow = sheetRef.current;
    elNow?.addEventListener("animationend", syncVv);
    const ro = typeof ResizeObserver !== "undefined" && elNow ? new ResizeObserver(syncVv) : null;
    if (ro && elNow) ro.observe(elNow);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector(".pk-menu, .vis-pop, .mention-pop")) return;
      e.preventDefault();
      closeSheet(true);
    };
    window.addEventListener("keydown", onKey);
    const raf = requestAnimationFrame(() => {
      syncVv();
      const b = boxRef.current as AbBox | null;
      if (b && document.activeElement !== b) b.focus();
    });
    const settle = window.setTimeout(syncVv, 300);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(settle);
      ro?.disconnect();
      elNow?.removeEventListener("animationend", syncVv);
      document.body.classList.remove("compose-sheet-open");
      if (pageY.current != null) window.scrollTo(0, pageY.current);
      pageY.current = null;
      window.visualViewport?.removeEventListener("resize", syncVv);
      window.visualViewport?.removeEventListener("scroll", syncVv);
      window.removeEventListener("resize", syncVv);
      window.removeEventListener("scroll", syncVv);
      window.removeEventListener("keydown", onKey);
    };
  }, [asSheet, sheetOpen, closeSheet]);
  // A checkout the state doesn't list the branches of: they're asked of its machine, once.
  const want = checkout && !checkout.branches ? checkout : null;
  useEffect(() => {
    if (want) wantBranches(want);
  }, [want?.machine, want?.root]);

  // Who it starts shared with; `people` goes with it only when you've changed that here.
  const startWith = startWithOf(pick, sharePicked);
  const people = sharePicked ? startWith : undefined;
  const groupPicked = group?.id || pickedGroup(pageValue)?.id || null;
  const pullFrom: PullFrom = { clone: !!m.clone, root: m.root, agentId: pick, people };

  // The row under the box, and the presets as they'd start here.
  const { choices, savedNow, runChip, wsPair, whereChip } = launchChips(m, presets, {
    keepFocus: asSheet,
    addWorkspace: (onAdded) => openAddWs({ task: task?.id || null, machine: agentOf(pick).machine || null, onAdded }),
  });

  const boxEl = () => boxRef.current as AbBox | null;
  // The box, ready to type in again, when there's nothing to send.
  const refocus = () => boxEl()?.focus();
  // Sent: out of the box, if nothing was written in it since.
  const blurIfEmpty = () => {
    const b = boxEl();
    if (b && document.activeElement === b && !b.value.trim()) b.blur();
  };
  // The phone's sheet closes as soon as what's written is on its way, not once its machine answers (up to a minute).
  // If it doesn't start, a toast says why and the draft comes back, under the pencil's dot.
  const sheetSent = () => {
    if (!asSheet) return;
    boxEl()?.blur();
    shutSheet();
  };

  // A flow runs with its own workers and access. Never offer one where
  // the post promises a new artifact, a goal, a branch, or attached files.
  const flow = useFlowBox(draft,
    on || stagedFiles.length || goal || cloudOpen || pg === "new" || task || sendingTask || routine || wip || grp || m.branchValue || m.clone ? null :
    pg ? { page: pg.id } : { ...(!you && m.machine && { machine: m.machine }), ...(ws && { workspace: ws.id }), ...(!you && m.root && { folder: m.root }) },
    () => { sheetSent(); blurIfEmpty(); });
  // A thread of yours, the composer with You picked: the agents it names join it.
  const startYours = async () => {
    if (useComposeUi.getState().sending[draft]) return;
    const typed = getDraft(draft).trim();
    if (!typed) return refocus();
    const workspace = m.wsValue || undefined;
    const staged = takeStaged("launch");
    sending(draft, true);
    setDraft(draft, "");
    sheetSent();
    let ok = false;
    try {
      const id = await startTalk(typed, staged, { workspace, people });
      ok = !!id;
      if (ok) {
        useStartWith.setState({ [pick]: undefined });
        blurIfEmpty();
        setCompose(workspace != null ? { wsPick: workspace } : {});
        onOwn?.(id);
      }
    } finally {
      sending(draft, false);
      if (!ok) {
        putBack(draft, typed);
        putBackStaged("launch", staged);
      }
    }
  };

  // Start thread: what's written (or, on a task's page, the task as it's written) goes to the agent picked, where and
  // how it's picked to run. The box empties at once, and gets it back if it didn't start.
  const start = async () => {
    if (flow.send()) return;
    if (you) return startYours();
    if (useComposeUi.getState().sending[draft]) return;
    // A task's own box, on its page: left empty, it sends the task as it's written.
    const onTask = task;
    const typed = getDraft(draft).trim();
    const asGoal = goals ? goalAsk(typed) : null;
    const prompt = (asGoal?.do === "set" ? asGoal.text : typed) || (onTask ? taskPrompt(onTask) : "");
    if (!prompt) return refocus();
    const agentIdNow = pick;
    const modelV = model ? model.pick || undefined : undefined;
    const effortV = effort ? effort.pick || undefined : undefined;
    const modeV = mode?.pick || undefined;
    const admin = modeV === ADMIN ? { admin_in: places.length > 0 } : {};
    const bird = savedNow?.bird;
    // On a branch's or a pull request's page: it starts there, with the agent, model and effort picked there, and
    // what's attached. The agent picked stays picked there.
    if (wip) {
      const w = wipById(wip.id);
      if (!w) return;
      const extra: { agent: string; model?: string; effort?: string; mode?: string; admin_in?: boolean; goal?: true; people?: StartWith; bird?: string; files?: string[] } = { agent: agentIdNow, model: modelV, effort: effortV, mode: modeV, ...admin, ...(goal ? { goal } : {}), people, bird };
      const staged = takeStaged("launch");
      sending(draft, true);
      setDraft(draft, "");
      let ok = false;
      try {
        extra.files = await sendStaged(staged, null, agentOf(agentIdNow).machine || undefined);
        const r = await (w.kind === "pr" ? prLaunch : wipLaunch)(w, saidWith(prompt, staged), extra);
        ok = r.ok;
        if (r.ok) {
          useStartWith.setState({ [pick]: undefined });
          boxStarted(draft);
          if (bird) void presetUsed(bird);
          setCompose((s) => ({ taskPicks: { ...s.taskPicks, [`wip:${w.id}`]: { agent: agentIdNow } } }));
          blurIfEmpty();
          onStarted?.();
        }
      } catch (err) {
        toast(err.message);
      } finally {
        sending(draft, false);
        if (!ok) {
          putBack(draft, typed);
          putBackStaged("launch", staged);
        }
      }
      return;
    }
    const clone = m.clone;
    // A thread in a group: started from the group's page, or with a group picked as where it goes. In the group's
    // folder, it needs no other.
    const where = pageValue;
    // A group or tasks it names (@group:<id>, @task:<id>): it starts in the group, unless one's picked, and goes on the tasks.
    const groupNamedIn = [...prompt.matchAll(GROUP_MENTION)].map((x) => groupNamed(x[2])).find((g) => g && canEdit(g) && !g.archived);
    const tasksNamedIn = [...new Set([...prompt.matchAll(TASK_MENTION)].map((x) => x[2]))].map(taskNamed).filter(Boolean);
    const groupId = group?.id || pickedGroup(where)?.id || groupNamedIn?.id || undefined;
    const gateway = m.inGateway || undefined;
    const groupDir = !!groupId && m.wsValue === "~group";
    const root = clone || groupDir ? "" : m.root;
    const machine = agentOf(agentIdNow).machine || undefined;
    const pickedBranch = branch ? branch.pick.value : "";
    const wsNow = m.wsValue;
    // A post for a page: its agent is told which page, and contributes to it. A page's own composer is only for
    // it; the others pick your feed ("") or a page you follow.
    const pageId = (!pickedGroup(where) && where) || undefined;
    const own = !!pageId && !!page;
    // A thread on a routine, from its page: its agent is told which (routine-threads.ts), and the page lists it.
    const onRoutine = routine ? { [routine.mine ? "on_my_routine" : "on_routine"]: routine.job } : null;
    // A post for a task (not from a page's own composer, or a routine's): its agent is told which task it's for.
    const forTask = onTask ? onTask.id : own || onRoutine ? null : useSendTask.getState().forTask;
    const taskText = (forTask && taskById(forTask)?.text) || undefined;
    // It's on its way: the box is empty for the next one.
    const staged = takeStaged("launch");
    sending(draft, true);
    setDraft(draft, "");
    sheetSent();
    if (forTask && !onTask) useSendTask.setState({ forTask: null });
    let ok = false;
    try {
      const files = await sendStaged(staged, null, machine);
      // A new dashboard or artifact: the agent is told it's one, and how they're made.
      const dashNew = pageId === "new" && dash;
      const artNew = pageId === "new" && art;
      const canvasNew = pageId === "new" && canvas;
      const slidesNew = pageId === "new" && slides;
      const designNew = pageId === "new" && design;
      const modelNew = pageId === "new" && model3d;
      const taking = pageId === "new" && take;
      // Its @ puts the agent on the system, so it can read it. A grid of panels has no look of its own to draw: a
      // dashboard that follows one has a layout of its own.
      const drawn = system
        ? ` Draw it with my design system @${system.id}: read the guide's design-system topic, go by its Following one, and give ab_artifact_write design: "${system.id}".`
        : systems.length
          ? " Don't draw it with a design system of mine, unless I name one below."
          : "";
      const asked = dashNew && system
        ? `Make a dashboard with a layout of its own (ab_artifact_write): read ab_artifact_guide's dashboard topic first, write the dashboard.json and the index.html in a folder, save it, then look at it once with ab_artifact_check and fix what that finds.${drawn} Use ab_source to check any connector queries.\n\n${prompt}`
        : dashNew
        ? `Make a dashboard with ab_dashboard_write. Use data for saved widgets and query for panels backed by a connector. Use ab_source to check any connector queries.\n\n${prompt}`
        : artNew
          ? `Make a page, HTML of its own (ab_artifact_write): read ab_artifact_guide first, write it in a folder, save it, then look at it once with ab_artifact_check and fix what that finds.${drawn} It should be: ${prompt}`
          : canvasNew
            ? `Make a canvas, screens side by side (ab_artifact_write): read ab_artifact_guide first, then its canvas topic, write the canvas.json and a file for each screen in a folder, save it, then look at it once with ab_artifact_check and fix what that finds.${drawn} It should show: ${prompt}`
            : slidesNew
              ? `Make slides, a deck to present (ab_artifact_write): read ab_artifact_guide's slides topic first, write the deck.json, the deck.css and a file for each slide in a folder, save it, then look at it once with ab_artifact_check and fix what that finds.${drawn} It should cover: ${prompt}`
            : designNew
              ? `Make a design system, what other artifacts are drawn with (ab_artifact_write): read ab_artifact_guide, topic design-system, first, write the design-system.json, the design.tokens.json, the README.md and a folder for each component in a folder, save it, then look at it once with ab_artifact_check and fix what that finds. Take it from what's there (a site, a repository, files), not from a guess. It's this one: ${prompt}`
            : modelNew
              ? `Make a 3D model (ab_artifact_write): read ab_artifact_guide, topic 3d, first, write the model.json with the .stl of each part, the scene's .glb, or both in a folder, save it, then look at it once with ab_artifact_check and fix what that finds. It should be: ${prompt}`
            : taking && /\.chatgpt\.site\b|\bChatGPT site\b/i.test(prompt)
              ? `Import this site of mine from ChatGPT into agentbook, as a page: read ab_artifact_guide, topic site, and go by it. ${prompt}`
            : taking
              ? `Import this claude.ai artifact into agentbook with ab_artifact (its description says which files to read first), with keep: true, so it's mine here. If it's of a kind ab_artifact can't bring in, say which it is and stop. ${prompt}`
              : prompt;
      const r = await post<{ cloning?: boolean; making?: boolean; branch?: string }>("/api/launch", { prompt: saidWith(asked, staged), root, clone, repo: m.onRepo || undefined, agent: agentIdNow, files, machine, model: modelV, effort: effortV, mode: modeV, ...admin, ...(goal ? { goal } : {}), gateway, people, task: taskText, on_task: (taskText && forTask) || undefined, page: pageId, group: groupId, bird, ...onRoutine, ...(clone || groupDir || gateway ? {} : branchRequest(pickedBranch)) });
      ok = r.ok;
      if (r.ok) {
        useStartWith.setState({ [pick]: undefined });
        boxStarted(draft);
        if (r.data.queued) toast(waits(r.data, "the thread starts"));
        if (bird) void presetUsed(bird);
        // A post for a task: the task follows the session it starts.
        if (forTask && r.data.lid) void post(`/api/tasks/${encodeURIComponent(forTask)}/send`, { launch: r.data.lid, agent: agentIdNow });
        blurIfEmpty();
        // The agent and workspace it went out with, even when the composer picked them for you; a task's, for it.
        if (onTask) setBoxPicks(onTask.id, { agent: agentIdNow, ws: wsNow ?? null });
        else if (routine) setCompose((s) => ({ taskPicks: { ...s.taskPicks, [`routine:${routine.key}`]: { agent: agentIdNow, ws: wsNow ?? null } } }));
        else setCompose({ agentPick: agentIdNow, ...(wsNow != null && !gateway && !(groupDir && !group) ? { wsPick: wsNow } : {}) });
        const who = agentName(agentIdNow) || "Claude";
        const onTasks = tasksNamedIn.length ? `, on ${tasksNamedIn.map((t) => `“${t.text.length > 60 ? `${t.text.slice(0, 59)}…` : t.text}”`).join(" and ")}` : "";
        const route = getApp().route;
        if (pageId === "new") toast(taking ? `${who} started the import.` : `${who} started on the ${dashNew ? "dashboard" : canvasNew ? "canvas" : slidesNew ? "slides" : designNew ? "design system" : modelNew ? "3D model" : "page"}.`);
        else if (pageId && route.name === "page" && route.id === pageId) location.hash = barHref({ id: pageId }, `launch:${r.data.lid}`);
        else if (own) toast(`Started. ${who} is on it, in a thread beside the page.`);
        // From a routine's page it stays there: the thread shows up under Threads on it, starting.
        else if (onRoutine) {
          toast(`Started. ${who} is on it, in a thread on the routine.`);
          if (route.name === "myroutine") bumpRoutines();
        } else if (pageId) toast(`Started. ${who} is on it, in a thread on ${pageById(pageId)?.title || "the page"}.`);
        // From the group's page it stays there: the thread shows up in its timeline, starting.
        else if (groupId) toast(`Started. ${who} is on it in ${groupById(groupId)?.name || "the group"}${onTasks}, told its brief and who else is there.`);
        else toast(r.data.cloning ? "It's cloned first, then it starts." : r.data.making ? `The worktree is made first, on ${r.data.branch}, then it starts.` : `Started. ${who} is on it${onTasks}${r.data.branch && pickedBranch ? `, on ${r.data.branch}` : ""}.`);
        onStarted?.(r.data.lid);
        // From an agent's page, a task's or a workspace's, it stays there: the thread shows up on it, starting. Not off
        // to the Feed, which may be the Workbench.
        if (!["feed", "group", "agent", "task", "routine", "myroutine", "workspace"].includes(route.name) && !own) go(scopeHref("feed", route.scope || NO_SCOPE));
      }
    } catch (err) {
      toast(err.message);
    } finally {
      sending(draft, false);
      if (!ok) {
        if (typed) putBack(draft, typed);
        putBackStaged("launch", staged);
        if (forTask && !onTask && !useSendTask.getState().forTask) useSendTask.setState({ forTask });
      }
    }
  };

  // The branch it works on, said rather than picked: its worktree, or the pull request's.
  const wipAt = wip ? (wip.kind === "pr" ? prPlace(wip) : wip) : null;
  const onWip = wip ? (
    <span key="wip" className="opt opt--static" title={wip.kind === "pr" ? `On #${wip.number}'s branch, ${wip.branch}, on ${wipAt?.machine}` : `On ${wip.branch}, in ${tildeOn(wip.machine, wip.worktree || wip.root || "")}`}>
      <Icon name={wip.kind === "pr" ? "pr" : "branch"} />
      <span className="opt-v">{wip.kind === "pr" ? `#${wip.number}` : wip.branch}</span>
    </span>
  ) : null;

  const systemChip = systems.length ? (
    <MenuPick
      key="system"
      id={`${draft}:system`}
      label="Design system"
      face={
        <>
          <Icon name="swatches" />
          <span className="opt-v">{system?.title || "No design system"}</span>
        </>
      }
      rows={[{ value: "", text: "No design system", face: <Icon name="swatches" />, on: !system }, ...systems.map((p) => ({ value: p.id, text: p.title, face: <PgIco p={p} />, on: p === system }))]}
      set={!!system}
      keepFocus={asSheet}
      onPick={(v) => setCompose({ designPick: v })}
    />
  ) : null;

  // Under the box, or on a phone's sheet over it, beside the X.
  const chips = (
    <ChipRow label="Thread settings" cls={asSheet ? "compose-sheet-picks" : ""}>
      {runChip}
      {systemChip}
      {wsPair}
      {onWip}
      {whereChip}
    </ChipRow>
  );

  const placeholder =
    (goal && "What should be true at the end?") ||
    box ||
    (task
      ? "Start a thread on it… (empty sends the task as written)"
      : you
        ? "Write something, or @ an agent to bring it in…"
        : page === "new"
          ? dash
            ? "What should the dashboard track?"
            : art
              ? "What should the page be? “An interactive explainer of how our deploys roll out”…"
              : canvas
                ? "What screens should it show? “Three directions for the pricing page”…"
                : slides
                ? "What are the slides about? “The Q3 results, for the board, in 10 minutes”"
                : design
                ? "Whose design system? “Acme's, from acme.com and the attached logo”"
                : model3d
                ? "What should the 3D model be? “A folding phone stand, to print”"
                : take
                  ? "Paste the link: https://claude.ai/artifact/…"
                  : "What should the dashboard track?"
          : grp
            ? bar
              ? "What should it work on?"
              : `What should ${grp.name} work on?`
            : bar
              ? "Ask about it, or @ a widget…"
              : pg && pg !== "new"
                ? `Ask about ${pg.title}, or @ one of its widgets…`
                : routine
                  ? routine.mine
                    ? `Ask an agent to change ${routine.name || "it"}, or about it…`
                    : `Ask ${agentOf(routine.agent).name} to change it, or about it…`
                  : agentId
                    ? `Give ${name} something to do…`
                    : "What should your agents work on?");
  // The line under the box: who a thread of yours brings in, or where naming a task or a group puts an agent's thread.
  const hint = toHintText(null, text, { talk: you, picked: groupPicked });
  const machineOff = agentOf(pick).machine_off;
  const offMachine = m.machine;
  const plain = !pg && !grp && !you && !task && !wip && !routine;

  const onDragStart = (e: ReactTouchEvent) => {
    if ((e.target as HTMLElement).closest("button, a, input, [role='button']")) return;
    dragStart.current = { y: e.touches[0].clientY, dy: 0 };
  };
  const onDragMove = (e: ReactTouchEvent) => {
    const d = dragStart.current;
    if (!d || !sheetRef.current) return;
    d.dy = Math.max(0, e.touches[0].clientY - d.y);
    const tx = d.dy > 0 ? `translateY(${d.dy}px)` : "";
    sheetRef.current.style.transform = tx;
    if (apronRef.current) apronRef.current.style.transform = tx;
  };
  const onDragEnd = () => {
    const d = dragStart.current;
    dragStart.current = null;
    if (sheetRef.current) sheetRef.current.style.transform = "";
    if (apronRef.current) apronRef.current.style.transform = "";
    if (d && d.dy > 64) closeSheet(false);
  };

  const cloudBtn =
    !page && plain ? (
      <button
        className={`icon-btn${cloudOpen ? " is-on" : ""}`}
        type="button"
        aria-expanded={cloudOpen}
        aria-label="Pull from the cloud"
        title="Pull from the cloud: a claude.ai/code or Codex Cloud link"
        onMouseDown={asSheet ? (e) => e.preventDefault() : undefined}
        onClick={() => setComposeUi({ cloudOpen: !cloudOpen })}
      >
        <Icon name="cloud" />
      </button>
    ) : null;
  const attachBtn = (
    <button className="icon-btn" type="button" aria-label="Attach files" title="Attach files" onClick={() => pickFile((files) => stage("launch", files), true)}>
      <Icon name="clip" />
    </button>
  );
  const msgBox = (
    <MsgBox
      flow={flow}
      flowInHeader={asSheet}
      draft={draft}
      placeholder={placeholder}
      label={goal ? "Goal" : you ? "What you write" : pg && pg !== "new" ? "What to ask or change" : "What the agent should do"}
      page={pageValue && pageValue !== "new" && !pageValue.startsWith("group:") ? pageValue : undefined}
      onSend={() => void start()}
      boxRef={boxRef}
      links={!you}
      agentRows={you ? (w) => talkRows(null, w, true) : undefined}
      presets={!you}
      onPreset={(name) => {
        const p = choices.find((x) => x.bird === name);
        if (p) applyPreset(p, m);
        return !!p;
      }}
      stageKey="launch"
    />
  );
  const extras = !flow.row && (
    <>
      <p className="to-hint compose-hint" hidden={!hint}>
        {hint}
      </p>
      {cloudOpen && plain ? <CloudBox project={checkout ? ws.name : ""} from={pullFrom} /> : null}
      {page || task || wip || routine || you ? null : <ForTaskChip />}
      <StagedChips draftKey="launch" />
      {machineOff ? (
        <p className="compose-note muted">
          <Icon name="pause" />
          <a href={`#/machines/${encodeURIComponent(offMachine)}`}>{offMachine}</a> is off: {cloudOf(offMachine) ? "agentbook wakes it in its sandbox for this." : "this starts when it's back, if that's within an hour."}
        </p>
      ) : null}
    </>
  );

  const startBtn = flow.row ? <RunMention flow={flow} /> : (
    <StartButton
      id={draft}
      busy={on}
      goal={goals ? goal : null}
      pill={asSheet}
      onGoal={(v) => {
        const typed = goalAsk(getDraft(draft));
        if (!v && typed?.do === "set") setDraft(draft, typed.text);
        startGoal(draft, v);
      }}
    />
  );

  if (asSheet) {
    const openSheet = () => {
      // Focus synchronously inside the tap gesture so iOS Safari opens the virtual keyboard on the first tap.
      pageY.current = window.scrollY;
      flushSync(() => setComposeUi({ sheetOpen: draft }));
      (boxRef.current as AbBox | null)?.focus();
    };
    const popup = sheetOpen ? (
      <>
        <div className="compose-sheet-scrim" aria-hidden="true" onClick={() => closeSheet(false)} />
        <div ref={apronRef} className="compose-sheet-apron" aria-hidden="true" />
        <section ref={sheetRef} className="card compose compose--rail compose--sheet" role="dialog" aria-modal="true" aria-label={flow.row ? "Run flow" : "New thread"}>
          <form
            data-launch=""
            data-task={task?.id}
            data-wip={wip?.id}
            data-routine={routine?.job}
            onSubmit={(e) => {
              e.preventDefault();
              void start();
            }}
          >
            <div className="compose-sheet-top" onTouchStart={onDragStart} onTouchMove={onDragMove} onTouchEnd={onDragEnd}>
              <div className="compose-sheet-grab" aria-hidden="true" />
              <div className="compose-sheet-head">
                {flow.row ? <FlowTarget flow={flow} /> : chips}
                <button className="compose-sheet-close" type="button" aria-label="Close" title="Close" onClick={() => closeSheet(true)}>
                  <Icon name="x" />
                </button>
              </div>
            </div>
            <div className="compose-sheet-body">
              <div className="text-box">{msgBox}</div>
              {extras}
            </div>
            <div className="compose-sheet-foot">
              {!flow.row && <>
                {cloudBtn}
                {attachBtn}
                <ComposeShare at={pick} people={startWith} cls="share-btn--sheet" />
              </>}
              {startBtn}
            </div>
          </form>
        </section>
      </>
    ) : null;
    // In a page's threads bar: what you'd write in, where it was, which opens the sheet over the bar. What's written
    // so far shows in it.
    if (bar) {
      const said = text.trim() ? plainMentions(text.trim().split("\n")[0]) : "";
      return (
        <>
          {popup ? createPortal(popup, document.body) : null}
          <section className="card compose compose--rail">
            <button ref={fabRef} className={`text-box compose-open${hasDraft ? " has-draft" : ""}`} type="button" data-compose-open="" aria-haspopup="dialog" aria-expanded={sheetOpen} onClick={openSheet}>
              <span className="compose-open-t">{said || placeholder}</span>
              <span className="compose-send" aria-hidden="true">
                <Icon name="arrowUp" />
              </span>
            </button>
          </section>
        </>
      );
    }
    return createPortal(
      popup || (
        <ComposeFab ref={fabRef} draft={draft} data-compose-fab="" aria-haspopup="dialog" aria-expanded={false} onClick={openSheet} />
      ),
      document.body,
    );
  }

  return (
    <section className="card compose compose--rail">
      <form
        data-launch=""
        data-task={task?.id}
        data-wip={wip?.id}
        data-routine={routine?.job}
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <div className="compose-row">
          <div className="text-box">
            {msgBox}
            {!flow.row && <>
              {cloudBtn}
              {onPoll ? <PollButton onClick={onPoll} /> : null}
              {attachBtn}
              <ComposeShare at={pick} people={startWith} cls="share-btn--box" />
            </>}
            {startBtn}
          </div>
        </div>
        {extras}
        {!flow.row && <div className="compose-bar">
          <div className="compose-opts">{chips}</div>
        </div>}
      </form>
    </section>
  );
}
