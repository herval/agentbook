// How and where a thread starts, once its agent is picked, and the row of chips that picks each: one for how it runs
// (its preset, agent, model, effort and access: SettingsChip.tsx), the workspace and branch, and where the thread
// goes. The composer (../Composer.tsx) draws it under its box, and Chrome's side panel (extension/composer.tsx) under
// its own, from the same picks; the boxes a task is written in (../tasks/picks.tsx), from the task's.
import type { ReactNode } from "react";
import { agentMachine } from "../../lib/agent-groups.ts";
import { agentName, gitHubOf, repoName, workspaces, wsWhere } from "../../lib/agents.ts";
import { agentOf, getApp } from "../../lib/store.ts";
import type { AgentRow, GroupRow, PageData, PageRow } from "../../lib/types.ts";
import { ADMIN } from "../../../plugin/shared/admin.ts";
import { presetId, samePreset } from "../../../plugin/shared/presets.ts";
import { isRuntimeId, RUNTIMES } from "../../../plugin/shared/runtimes.ts";
import type { Preset } from "../../../plugin/shared/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { groupThreads } from "../groups/groups.ts";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";
import { MenuPick } from "../MenuPick.tsx";
import type { MenuRow } from "../MenuPick.tsx";
import { GrIco, PgIco } from "../tasks/Chips.tsx";
import { cloneTitle, composeAgents, launchBranch, launchEffort, launchMode, launchModel, onItsMachine, pickedGroup, placeAt, postGroups, postPages, startAdmin, wantBranches, withBranches, writesPage } from "./compose-state.ts";
import type { LaunchItem, Project, StartMode, useComposeUi } from "./compose-state.ts";
import { GATEWAY_WS, setBoxPicks, setCompose, setComposeMode } from "./compose.ts";
import type { ComposePicks } from "./compose.ts";
import { applyPreset, fixedAgent, NO_PRESET, pickedOn, presetAsPicked, presetHere, presetItems, presetList, saveAsPreset, wsPicked } from "./presets.tsx";
import type { HowPicks, PickKind, PresetPicks, PresetPlace } from "./presets.tsx";
import { accessSetting, agentSetting, effortSetting, RunFace, runWords, SettingsChip } from "./SettingsChip.tsx";
import type { RunSays, Setting } from "./SettingsChip.tsx";

const ADD_WS = "~add"; // the workspace picker's last row
const ADD_WS_TITLE = "Connect a repo or pick a folder";
const gatewayName = (id: string) => {
  const { kind } = agentOf(id);
  return `${isRuntimeId(kind) ? RUNTIMES[kind].name : agentName(id)} gateway`;
};

// Two options that belong together (folder + branch) share one compact pill chip. One alone is in the same element, which
// draws nothing: a folder picked keeps its chip, and the focus on that, as its branch comes beside it.
function pair(key: string, sep: ReactNode, ...xs: ReactNode[]): ReactNode {
  const [a, b] = xs.filter(Boolean);
  if (!a) return null;
  return (
    <span className={b ? "opt-pair" : "opt-one"} key={key}>
      {a}
      {b && sep}
      {b}
    </span>
  );
}

// Where a thread is posted, and where a task is put: your own list first, then your pages and your groups.
const POST_TO = { label: "Post to", own: "Your feed", short: "Feed", icon: "home" as IconName, pages: "Artifacts you follow" };
const PUT_IN = { label: "Put in", own: "Your Tasks", short: "Tasks", icon: "tasks" as IconName, pages: "Dashboards & pages" };

// Where a thread can go besides the feed, and the page or group picked (`onto`, `into`; `value`, as its menu has it).
// `picked` null: a composer that's somewhere already. `agentId`: the one agent it starts.
export function goesTo(picked: string | null, agentId?: string) {
  const places = picked == null ? [] : postPages(agentId);
  const circles = picked == null ? [] : postGroups();
  const onto = places.find((x) => x.page.id === picked && !x.why)?.page || null;
  const into = circles.find((g) => g.id === pickedGroup(picked || "")?.id) || null;
  return { places, circles, onto, into, value: onto ? onto.id : into ? `group:${into.id}` : "" };
}
// The agents that can start one there. An agent whose machine is off can take a thread all the same: it starts when
// its machine is back. In a group, the agents of the threads in it first. On a page, those that can write it, the ones
// on its machine first.
export function agentsFor(pg: PageRow | "new" | null, grp: GroupRow | null): AgentRow[] {
  let agents = composeAgents();
  if (grp) {
    const members = new Set(groupThreads(grp).map((s) => s.agent));
    agents = agents.sort((a, b) => Number(members.has(b.id)) - Number(members.has(a.id)));
  }
  if (pg) {
    const first = (a: AgentRow) => Number(onItsMachine(a, pg));
    agents = agents.filter((a) => writesPage(a, pg)).sort((a, b) => first(b) - first(a));
  }
  return agents;
}
// Which of them starts it: the one picked, else the page's own, else the first.
export const agentFor = (agents: AgentRow[], picked: string | null | undefined, pg: PageRow | "new" | null): string | undefined =>
  (agents.find((a) => a.id === picked) || (pg && pg !== "new" && agents.find((a) => a.id === pg.by?.agent)) || agents[0])?.id;

// Where and how a thread of `pick` starts, from what's picked. `you`: a thread of your own. `wip`: on a branch's or a
// pull request's page, which say the folder themselves. `wsPick`: the workspace picked, a task's own ahead of the
// feed's. `pg`, `grp`: the page or group the thread is for. `hereWs`: the workspace where you are names, if any;
// `gatewayAt`: where you picked an agent's gateway over it (compose-state.ts); `gateway`: in a composer that keeps its
// picks for it alone, whether its threads go to the gateway unless you pick another place. `task`: a box a task is written
// in, which has only what's picked on the task: nothing's picked for it, `pick` is "" for any agent, and its workspace, where
// it's listed too, can be any for an agent that works in no folder.
export interface LaunchFrom {
  data: PageData;
  picks: HowPicks;
  lists: ReturnType<typeof useComposeUi.getState>["branchLists"];
  hereWs?: string | null;
  gatewayAt?: string;
  gateway?: boolean;
  draft: string;
  pick: string;
  wsPick: string | null | undefined;
  you?: boolean;
  wip?: boolean;
  task?: boolean;
  pg?: PageRow | "new" | null;
  grp?: GroupRow | null;
}
export function launchAt({ data, picks, lists, hereWs = null, gatewayAt = "", gateway, draft, pick, wsPick: wsAsked, you = false, wip = false, task = false, pg = null, grp = null }: LaunchFrom) {
  // None of your agents starts it: a thread of your own, a task for any agent, or for one that's gone.
  const nobody = you || (task && !data.agents.some((a) => a.id === pick));
  const machine = agentOf(pick).machine || data.machine;
  const folders = !nobody && !wip && agentOf(pick).folders !== false;
  // An agent that runs in its vendor's cloud has no folder here: it clones one of your repos there, or starts empty.
  const repoed = !nobody && !wip && agentOf(pick).repos === true;
  // The workspaces it can work in: those checked out on its machine, and repos it can clone there. The feed's
  // workspace goes first. A thread of yours: any, for its agents to work in on theirs. One in the cloud: any too,
  // your folders here with the rest, since what it clones is their repo; those not on GitHub show, but can't be picked.
  const usable = nobody || repoed || (task && !folders) ? workspaces() : workspaces().filter((w) => w.repo || w.checkouts.some((c) => c.machine === machine));
  const pickable = repoed ? usable.filter(gitHubOf) : usable;
  // An agent whose app has agentbook as a channel (Hermes's) can work in the app's gateway. It's where that agent's
  // threads go, unless you picked another place for them or something here names one: a workspace's page, a filter, a
  // page's folder, a group's you picked, a task's own, a routine's composer (it starts in none). With the gateway off,
  // they go where they would without it.
  const gatewayUp = folders ? agentOf(pick).gateway : undefined;
  const wsPick = !task || pickable.some((w) => w.id === wsAsked) || (gatewayUp && wsAsked === GATEWAY_WS) ? wsAsked : grp && folders ? "~group" : "";
  const pageId = pg === "new" ? "new" : pg?.id || null;
  const namedAt = placeAt(draft, hereWs, pageId);
  const own = picks.gatewayPick[pick] !== false;
  const inGateway = !!gatewayUp && (gateway !== undefined ? wsPick === GATEWAY_WS || (own && gateway) : namedAt ? gatewayAt === `${namedAt}|${pick}` : own && !(grp && wsPick === "~group"));
  // In a group, it can work in the group's own folder instead of a workspace ("~group").
  const inGroupDir = !!grp && folders && !inGateway && (wsPick === "~group" || !usable.length);
  // None is needed. Without one, each agent you @ in a thread of yours works in a folder of the thread's own, one on a
  // page in the page's, one in the cloud starts empty and never clones a repo nobody picked, and the others start in a
  // temp folder. In a group, the group's folder is that none.
  const wsId = inGateway ? GATEWAY_WS : inGroupDir ? "~group" : wsPick != null && ((wsPick === "" && !(grp && folders)) || pickable.some((w) => w.id === wsPick)) ? wsPick : you || repoed ? pickable.find((w) => w.id === hereWs)?.id || "" : (pickable.find((w) => w.id === hereWs) || pickable[0])?.id || "";
  const ws = usable.find((w) => w.id === wsId);
  const checkout = ws?.checkouts.find((c) => c.machine === machine) || null;
  const project: Project | null = checkout && withBranches(checkout, lists);
  const name = agentName(pick) || "Claude";
  const onRepo = repoed && ws ? gitHubOf(ws) : "";
  const branch = folders && (project?.branches || project?.full_v) ? launchBranch(project, picks.branchPick) : null;
  const model = nobody ? null : launchModel(pick, picks.modelPick);
  const effort = nobody ? null : launchEffort(pick, picks.modelPick, picks.effortPick);
  // A gateway's threads run by its app's own approvals.
  const mode = nobody || inGateway ? null : launchMode(pick, picks.modePick);
  // A workspace in the picker: the same list for everyone, and what picking one does said on its row.
  const wsRow = (w: (typeof usable)[number]): MenuRow => {
    const row: MenuRow = { value: w.id, text: w.name, face: <Icon name={w.repo ? "repo" : "folder"} />, on: w.id === wsId };
    if (!folders && !repoed) return row;
    if (repoed) return gitHubOf(w) ? { ...row, title: `${name} clones ${repoName(gitHubOf(w))}` } : { ...row, off: true, note: "not on GitHub", title: `${name} can only clone what's on GitHub` };
    const here = w.checkouts.some((c) => c.machine === machine);
    return { ...row, note: here ? "" : "clone", title: here ? wsWhere(w) : cloneTitle(w, machine) };
  };
  const noWsWhere = you ? "Each agent gets a folder in the thread" : repoed ? "Starts with nothing checked out" : task && !folders ? undefined : pg ? "Works in the page's folder" : "Starts in a temp folder";
  const wsRows: MenuRow[] | null =
    you || repoed || folders || task
      ? [
          grp && folders ? { value: "~group", text: "The group's folder", face: <Icon name="group" />, on: inGroupDir } : { value: "", text: "No workspace", face: <Icon name="folder" />, on: !ws && !inGateway, title: noWsWhere },
          ...(gatewayUp != null ? [{ value: GATEWAY_WS, text: gatewayName(pick), face: <Icon name="plug" />, on: inGateway, off: !gatewayUp, note: gatewayUp ? "" : "off" }] : []),
          { divider: "" },
          ...usable.map(wsRow),
          ...(usable.length ? [{ divider: "" }] : []),
          { value: ADD_WS, text: "Add a workspace…", face: <Icon name="plus" />, title: ADD_WS_TITLE },
        ]
      : null;
  // What a menu has picked: its ticked row, else its first (as the old hidden input held).
  const valueOf = (rows: MenuRow[] | null) => (rows ? ((rows.find((r) => r.on) || rows.find((r) => "value" in r))?.value ?? "") : undefined);
  return {
    machine,
    nobody,
    folders,
    ws,
    wsRows,
    wsValue: valueOf(wsRows),
    inGroupDir,
    inGateway,
    hereWs,
    pageId,
    checkout,
    name,
    onRepo,
    branch,
    model,
    effort,
    mode,
    noWsWhere,
    root: (folders && checkout?.root) || "",
    clone: folders && ws && !checkout ? ws.url || ws.repo : undefined,
    // The branch as it's picked, for a preset: its menu's value, or while its folder's branches are asked for, the pick.
    branchValue: branch ? branch.pick.value : folders && checkout?.root ? picks.branchPick[checkout.root] || "" : "",
  };
}

// What the row needs of its composer besides: who can be picked, where a thread can go, and whose picks these are (`tpKey`:
// a box that keeps its agent and workspace for it alone; `alone`: all of its picks). A task's: the people it can be for, by
// username, and the one it's for instead of an agent.
export interface LaunchModel extends Omit<ReturnType<typeof launchAt>, "mode"> {
  mode: StartMode | null;
  agentId: string | null;
  canYou: boolean;
  you: boolean;
  agents: AgentRow[];
  pick: string;
  draft: string;
  tpKey: string | null;
  alone?: boolean;
  places: ReturnType<typeof postPages>;
  circles: GroupRow[];
  onto: PageRow | null;
  into: GroupRow | null;
  pageValue: string;
  place: PresetPlace;
  chosen: string | undefined;
  people?: string[];
  person?: string;
}

// The chips: how it runs (`runChip`: agent or preset, model, effort, access and where it's posted), the workspace and
// branch, and where it's posted when that isn't the Feed; the last two null where there's nothing to say. With them, the
// presets as they'd start here (`choices`), the one that's in use (`savedNow`), and everything picked, as a preset has it
// (`now`). `keepFocus`: a phone's sheet, whose box keeps the focus; `holdsFocus`: a form that saves once the focus leaves
// (MenuPick's). `addWorkspace`: what the workspace menu's last row does; what's added is picked here (`added`, with its
// id). `agentOnly`: a hub that takes a thread's agent and nothing else of these. `task`: a box a task is written in: any
// agent can be who it's for, and it's put somewhere rather than posted.
export function launchChips(m: LaunchModel, presets: { list: Preset[]; used: Record<string, string> }, { keepFocus = false, holdsFocus = false, agentOnly = false, task = false, addWorkspace }: { keepFocus?: boolean; holdsFocus?: boolean; agentOnly?: boolean; task?: boolean; addWorkspace: (added: (id: string) => void) => void }) {
  const { canYou, you, nobody, places, circles, onto, into, pick, draft, ws, checkout, branch, model, effort, mode, pageValue } = m;
  const called = (u: string) => (u === getApp().me?.username ? "You" : `@${u}`);
  const name = m.person ? called(m.person) : nobody && !pick ? "Any agent" : m.name;
  // Offer exactly the agents in this box's Agent menu. Two presets can differ only in where they start. Keep the
  // one picked here while its settings match, otherwise only light up a preset saved for this destination. A task's picks
  // don't say which preset they came from: any with its settings.
  const available = presetItems(presets, m.agents, false).flatMap((x) => x.preset ? [x.preset] : []);
  // One whose threads go on the feed, or somewhere a task can't be put, leaves the task where it is.
  const putAt = (p: Preset): PresetPlace => (places.some((x) => x.page.id === p.where) || circles.some((g) => `group:${g.id}` === p.where) ? {} : { where: pageValue });
  const choices = available.map((p) => presetHere(p, task ? putAt(p) : m.place));
  const current: PresetPicks = {
    agent: pick, model: model?.pick || "", effort: effort?.pick || "", mode: mode && mode.pick !== mode.def ? mode.pick : "",
    ws: m.wsValue || "", branch: m.branchValue, where: pageValue, ...m.place,
  };
  const same = (p: Preset) => samePreset(presetAsPicked(p), current);
  const selected = choices.find((p) => presetId(p) === m.chosen && same(p));
  const match = selected ?? available.find(same) ?? (m.alone ? choices.find(same) : undefined);
  const savedNow = you || m.chosen === NO_PRESET ? null : match;
  // A preset never starts one on Admin: that's picked for one thread.
  const canSave = !nobody && !fixedAgent(agentOf(pick)) && mode?.pick !== ADMIN;

  // An agent picked as it is, over a preset or not: the thread is that agent's own.
  // Set something else, or save what's picked, and the tick is by the settings again.
  const noPreset = (is = true) => setCompose((s) => ({ presetPick: { ...s.presetPick, [draft]: is ? NO_PRESET : "" } }));
  // The agent picks its machine too: the Agent menu lists every machine's agents, under each machine's name. A
  // task's, a worktree's or a routine's own composer keeps its picks for it alone.
  const picked = (kind: PickKind, value: string) => {
    const tid = m.tpKey;
    if (kind === "agent") noPreset();
    else if (m.chosen === NO_PRESET) noPreset(false);
    const toWs = (s: ComposePicks, ws: string): Partial<ComposePicks> => (tid ? { taskPicks: { ...s.taskPicks, [tid]: { ...s.taskPicks[tid], ws } } } : wsPicked(s, pick, ws, placeAt(draft, m.hereWs, m.pageId)));
    // Not a pick: what it adds is.
    if (kind === "ws" && value === ADD_WS) return addWorkspace((id) => (m.alone ? setBoxPicks(tid, pickedOn(current, "ws", id)) : setCompose((s) => toWs(s, id))));
    if (kind === "mode") {
      startAdmin(draft, value === ADMIN ? pick : null);
      if (!value || value === ADMIN) return;
      if (value === mode?.def) value = "";
      if (!m.alone) return setComposeMode(pick, value);
    }
    if (m.alone) return setBoxPicks(tid, pickedOn(current, kind, value));
    const agent = pick;
    setCompose((s) => {
      if (kind === "ws") return toWs(s, value);
      const next: Partial<ComposePicks> = {};
      if (kind === "page") next.pagePick = value;
      if (kind === "agent" && tid) next.taskPicks = { ...s.taskPicks, [tid]: { ...s.taskPicks[tid], agent: value } };
      else if (kind === "agent") next.agentPick = value;
      if (kind === "branch") next.branchPick = { ...s.branchPick, [m.root]: value };
      if (kind === "model") next.modelPick = { ...s.modelPick, [agent]: value };
      if (kind === "effort") next.effortPick = { ...s.effortPick, [agent]: value };
      return next;
    });
  };

  const branchRows = (list: LaunchItem[]): MenuRow[] => list.map((i) => ({ value: i.value, text: i.text, face: <Icon name={i.tree ? "worktree" : "branch"} />, title: i.title, on: i === branch?.pick }));
  const branchGroup = (label: string, list: LaunchItem[]): MenuRow[] => (list.length ? [{ divider: label }, ...branchRows(list)] : []);
  // Your presets, in the Agent list. One picked sets each available field and is ticked. Change a field and the tick
  // follows: off when no preset matches (Save as preset is then under the settings), on another when one does.
  const saved = agentOnly ? undefined : presetList({ list: choices, on: savedNow, task, onPick: (p) => applyPreset(p, m) });
  const goes = task ? PUT_IN : POST_TO;
  const whereRows: MenuRow[] = [
    { value: "", text: goes.own, face: <Icon name={goes.icon} />, on: !onto && !into },
    ...(places.length ? [{ divider: goes.pages }, ...places.map(({ page: p, why }) => ({ value: p.id, text: p.title, face: <PgIco p={p} />, on: p === onto, off: !!why, note: why && "offline", title: why }))] : []),
    ...(circles.length ? [{ divider: "Groups" }, ...circles.map((g) => ({ value: `group:${g.id}`, text: g.name, face: <GrIco g={g} />, on: g === into }))] : []),
  ];
  const whereFace = (
    <>
      {onto ? <PgIco p={onto} /> : into ? <GrIco g={into} /> : <Icon name={goes.icon} />}
      <span className="opt-v">{onto?.title || into?.name || goes.short}</span>
    </>
  );
  // How it runs: one chip, with each setting in the panel it opens. A thread of yours has nothing to set but who, nor has a
  // task for any agent.
  const says: RunSays = nobody
    ? { agent: you ? null : pick, person: m.person, icon: "bot", name: you ? "You" : name }
    : { agent: pick, name: agentOf(pick).name || name, model: model?.shown, effort: effort?.pick ? { id: effort.pick, levels: effort.levels, at: effort.at } : null, mode: mode?.pick };
  const machine = nobody ? null : agentMachine(agentOf(pick));
  const anyone: MenuRow[] = [
    { value: "", text: "Any agent", face: <Icon name="bot" />, on: !pick && !m.person },
    ...(m.people || []).map((u) => ({ value: `@${u}`, text: called(u), face: <PersonAvatar who={u} size="av--xs" />, on: u === m.person })),
    ...(nobody && pick ? [{ value: pick, text: name, face: <Avatar agent={pick} size="av--xs" />, on: true }] : []),
  ];
  // Who a task is for: a person ("@ana"), or an agent and how that starts. Never both.
  const forWhom = (v: string) => {
    noPreset();
    setBoxPicks(m.tpKey!, v.startsWith("@") ? { agent: "", person: v.slice(1) } : { ...pickedOn(current, "agent", v), person: "" });
  };
  const who = agentSetting({
    says,
    label: task ? "For" : undefined,
    first: task ? anyone : [],
    presets: saved,
    last: !task && canYou ? [{ value: "~you", text: "You", face: <YouAvatar size="av--xs" />, on: you }] : [],
    agents: m.agents,
    here: getApp().data?.machine,
    on: (id) => id === pick,
    // You, Any agent or a person has no model or access: only a task's Put in is left to set, where there's one.
    shuts: (v) => !m.agents.some((a) => a.id === v) && !(task && (places.length > 0 || circles.length > 0)),
    onPick: (v) => (task ? forWhom(v) : picked("agent", v)),
  });
  const settings: Setting[] = agentOnly
    ? [who]
    : [
        who,
        model && { key: "model", label: "Model", rows: model.rows, onPick: (v: string) => picked("model", v), face: <span className="opt-v">{model.shown}</span> },
        effort && effortSetting(effort.rows, (v) => picked("effort", v)),
        mode && accessSetting(mode.rows, (v) => picked("mode", v)),
        // Where there's a page or a group to pick.
        (places.length > 0 || circles.length > 0) && { key: "page", label: goes.label, what: "page or group", rows: whereRows, onPick: (v: string) => picked("page", v), face: whereFace },
      ].filter(Boolean);
  const words = runWords(says, `${says.name}${machine ? ` @ ${machine}` : ""}`);
  const runChip = (
    <SettingsChip
      key="agent"
      id={`${draft}:agent`}
      says={savedNow ? `${savedNow.bird}: ${words}` : words}
      face={<RunFace {...says} />}
      settings={settings}
      save={!agentOnly && canSave && !match ? () => (noPreset(false), saveAsPreset(current)) : undefined}
      keepFocus={keepFocus}
      holdsFocus={holdsFocus}
    />
  );
  const wsPair = pair(
    "workspace",
    <span className="opt-slash" aria-hidden="true">/</span>,
    m.wsRows && (
      <MenuPick
        key="ws"
        id={`${draft}:ws`}
        label="Workspace"
        title={m.onRepo ? `${name} clones ${repoName(m.onRepo)}` : ws ? (!m.folders ? ws.name : checkout ? wsWhere(ws) : cloneTitle(ws, m.machine)) : m.inGroupDir ? "The group's folder" : m.inGateway ? undefined : m.noWsWhere}
        face={
          <>
            <Icon name={ws?.repo ? "repo" : m.inGroupDir ? "group" : m.inGateway ? "plug" : "folder"} />
            <span className="opt-v opt-v--strong">{ws ? `${ws.name}${checkout || !m.folders ? "" : " (clone)"}` : m.inGroupDir ? "The group's folder" : m.inGateway ? gatewayName(pick) : "No workspace"}</span>
          </>
        }
        rows={m.wsRows}
        keepFocus={keepFocus}
        holdsFocus={holdsFocus}
        onPick={(v) => picked("ws", v)}
      />
    ),
    branch && (
      <MenuPick
        key="branch"
        id={`${draft}:branch`}
        label="Branch"
        title={branch.pick.title}
        face={
          <span className="opt-v">{branch.pick.value === "tree" ? "new" : branch.pick.face}</span>
        }
        rows={[...branchRows(branch.items), ...branchGroup("In progress", branch.wip), ...branchGroup(branch.wip.length ? "Other existing branches" : "Existing branches", branch.rest)]}
        set={branch.pick.value !== ""}
        keepFocus={keepFocus}
        holdsFocus={holdsFocus}
        onPick={(v) => picked("branch", v)}
        onOpen={() => checkout && !checkout.branches && wantBranches(checkout, true)}
      />
    ),
  );
  // Where it goes, when that isn't the Feed, or your Tasks.
  const whereChip = onto || into ? <MenuPick key="page" id={`${draft}:page`} label={goes.label} what="page or group" title={`${goes.label}: ${onto?.title || into?.name}`} face={whereFace} rows={whereRows} set keepFocus={keepFocus} holdsFocus={holdsFocus} back onPick={(v) => picked("page", v)} /> : null;

  return { choices, savedNow, now: current, runChip, wsPair, whereChip };
}
