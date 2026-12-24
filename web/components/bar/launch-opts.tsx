// How and where a thread starts, once its agent is picked, and the row of chips that picks each: the preset, the agent
// and its machine, the model and its effort, how much it does unasked, the workspace and branch, and where the thread
// goes. The composer (../Composer.tsx) draws it under its box, and Chrome's side panel (extension/composer.tsx) under
// its own, from the same picks.
import type { ReactNode } from "react";
import { groupAgents } from "../../lib/agent-groups.ts";
import { agentName, gitHubOf, repoName, workspaces, wsWhere } from "../../lib/agents.ts";
import { groupStyle, pageStyle } from "../../lib/format.ts";
import { agentOf, getApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { AgentRow, GroupRow, PageData, PageRow } from "../../lib/types.ts";
import { GLOBAL } from "../../../plugin/shared/global.ts";
import { presetId, samePreset } from "../../../plugin/shared/presets.ts";
import { isRuntimeId, RUNTIMES } from "../../../plugin/shared/runtimes.ts";
import type { Preset } from "../../../plugin/shared/types.ts";
import { Avatar, ThingFace, YouAvatar } from "../Avatar.tsx";
import { groupThreads } from "../groups/groups.ts";
import { Icon } from "../Icon.tsx";
import { MenuPick } from "../MenuPick.tsx";
import type { MenuRow } from "../MenuPick.tsx";
import { cloneTitle, composeAgents, launchBranch, launchEffort, launchMode, launchModel, onItsMachine, pickedGroup, placeAt, postGroups, postPages, startGlobal, withBranches, writesPage } from "./compose-state.ts";
import type { LaunchItem, Project, StartMode, useComposeUi } from "./compose-state.ts";
import { GATEWAY_WS, setCompose, setComposeMode } from "./compose.ts";
import type { ComposePicks } from "./compose.ts";
import { applyPreset, fixedAgent, nextBird, PRESET, presetAsPicked, presetHere, presetItems, presetMenuRows, removePreset, renamePreset, SAVE_AS, savePreset, wsPicked } from "./presets.tsx";
import type { PresetPicks, PresetPlace } from "./presets.tsx";

const ADD_WS = "~add"; // the workspace picker's last row
const ADD_WS_TITLE = "Connect a repo or pick a folder";
const gatewayName = (id: string) => {
  const { kind } = agentOf(id);
  return `${isRuntimeId(kind) ? RUNTIMES[kind].name : agentName(id)} gateway`;
};

export const PgIco = ({ p }: { p: PageRow }) => (
  <ThingFace kind="page" of={p} className="pg-ico" style={pageStyle(p)} />
);
const GrIco = ({ g }: { g: GroupRow }) => (
  <ThingFace kind="group" of={g} className="gr-ico" style={groupStyle(g)} />
);
// Signal-bar effort meter: one ascending bar per level the model offers, filled through the active level.
export function EffortMeter({ levels, at }: { levels: number; at: number }) {
  const n = Math.max(2, levels);
  const w = 15;
  const gap = 1.2;
  const bw = (w - gap * (n - 1)) / n;
  return (
    <svg className="meter" viewBox={`0 0 ${w} 11`} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => {
        const h = 2.6 + (8.4 * i) / (n - 1);
        return <rect key={i} x={(i * (bw + gap)).toFixed(2)} y={(11 - h).toFixed(2)} width={bw.toFixed(2)} height={h.toFixed(2)} rx="0.65" className={i <= at ? "on" : undefined} />;
      })}
    </svg>
  );
}
// Two options that belong together (folder + branch, model + effort) share one compact pill chip.
export function pair(key: string, sep: ReactNode, ...xs: ReactNode[]): ReactNode {
  const on = xs.filter(Boolean);
  if (on.length <= 1) return on[0] || null;
  return (
    <span className="opt-pair" key={key}>
      {on[0]}
      {sep}
      {on[1]}
    </span>
  );
}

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
// picks for it alone, whether its threads go to the gateway unless you pick another place.
export interface LaunchFrom {
  data: PageData;
  picks: ComposePicks;
  lists: ReturnType<typeof useComposeUi.getState>["branchLists"];
  hereWs?: string | null;
  gatewayAt?: string;
  gateway?: boolean;
  draft: string;
  pick: string;
  wsPick: string | null | undefined;
  you?: boolean;
  wip?: boolean;
  pg?: PageRow | "new" | null;
  grp?: GroupRow | null;
}
export function launchAt({ data, picks, lists, hereWs = null, gatewayAt = "", gateway, draft, pick, wsPick, you = false, wip = false, pg = null, grp = null }: LaunchFrom) {
  const machine = agentOf(pick).machine || data.machine;
  const folders = !you && !wip && agentOf(pick).folders !== false;
  // An agent that runs in its vendor's cloud has no folder here: it clones one of your repos there, or starts empty.
  const repoed = !you && !wip && agentOf(pick).repos === true;
  // The workspaces it can work in: those checked out on its machine, and repos it can clone there. The feed's
  // workspace goes first. A thread of yours: any, for its agents to work in on theirs. One in the cloud: any too,
  // your folders here with the rest, since what it clones is their repo; those not on GitHub show, but can't be picked.
  const usable = you || repoed ? workspaces() : workspaces().filter((w) => w.repo || w.checkouts.some((c) => c.machine === machine));
  const pickable = repoed ? usable.filter(gitHubOf) : usable;
  // An agent whose app has agentbook as a channel (Hermes's) can work in the app's gateway. It's where that agent's
  // threads go, unless you picked another place for them or something here names one: a workspace's page, a filter, a
  // page's folder, a group's you picked, a task's own, a routine's composer (it starts in none). With the gateway off,
  // they go where they would without it.
  const gatewayUp = folders ? agentOf(pick).gateway : undefined;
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
  const branch = folders && project?.branches ? launchBranch(project, picks.branchPick) : null;
  const model = you ? null : launchModel(pick, picks.modelPick);
  const effort = you ? null : launchEffort(pick, picks.modelPick, picks.effortPick);
  // A gateway's threads run by its app's own approvals.
  const mode = you || inGateway ? null : launchMode(pick, picks.modePick);
  // A workspace in the picker: the same list for everyone, and what picking one does said on its row.
  const wsRow = (w: (typeof usable)[number]): MenuRow => {
    const row: MenuRow = { value: w.id, text: w.name, face: <Icon name={w.repo ? "repo" : "folder"} />, on: w.id === wsId };
    if (you) return row;
    if (repoed) return gitHubOf(w) ? { ...row, title: `${name} clones ${repoName(gitHubOf(w))}` } : { ...row, off: true, note: "not on GitHub", title: `${name} can only clone what's on GitHub` };
    const here = w.checkouts.some((c) => c.machine === machine);
    return { ...row, note: here ? "" : "clone", title: here ? wsWhere(w) : cloneTitle(w, machine) };
  };
  const noWsWhere = you ? "Each agent gets a folder in the thread" : repoed ? "Starts with nothing checked out" : pg ? "Works in the page's folder" : "Starts in a temp folder";
  const wsRows: MenuRow[] | null =
    you || repoed || folders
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

// What the row needs of its composer besides: who can be picked, where a thread can go, and whose picks these are.
export interface LaunchModel extends Omit<ReturnType<typeof launchAt>, "mode"> {
  mode: StartMode | null;
  agentId: string | null;
  canYou: boolean;
  you: boolean;
  agents: AgentRow[];
  pick: string;
  draft: string;
  tpKey: string | null;
  places: ReturnType<typeof postPages>;
  circles: GroupRow[];
  onto: PageRow | null;
  into: GroupRow | null;
  pageValue: string;
  place: PresetPlace;
  chosen: string | undefined;
}

// The chips, each null where there's nothing to pick, and the presets as they'd start here (`choices`), with the one
// that's in use (`savedNow`). `keepFocus`: a phone's sheet, whose box keeps the focus. `addWorkspace`: what the
// workspace menu's last row does; what's added is picked here (`added`, with its id).
export function launchChips(m: LaunchModel, presets: { list: Preset[]; used: Record<string, string> }, { keepFocus = false, addWorkspace }: { keepFocus?: boolean; addWorkspace: (added: (id: string) => void) => void }) {
  const { canYou, you, places, circles, onto, into, pick, draft, ws, checkout, name, branch, model, effort, mode, pageValue } = m;
  const agentGroups = groupAgents(m.agents, getApp().data?.machine);
  const machineGroup = agentGroups.find((g) => g.agents.some((a) => a.id === pick));
  // Offer exactly the agents in this box's Agent menu. Two presets can differ only in where they start. Keep the
  // one picked here while its settings match, otherwise only light up a preset saved for this destination.
  const available = presetItems(presets, m.agents, false).flatMap((x) => x.preset ? [x.preset] : []);
  const choices = available.map((p) => presetHere(p, m.place));
  const current: PresetPicks = {
    agent: pick, model: model?.pick || "", effort: effort?.pick || "", mode: mode && mode.pick !== mode.def ? mode.pick : "",
    ws: m.wsValue || "", branch: m.branchValue, where: pageValue, ...m.place,
  };
  const selected = choices.find((p) => presetId(p) === m.chosen && samePreset(presetAsPicked(p), current));
  const savedNow = you ? null : selected ?? available.find((p) => samePreset(presetAsPicked(p), current));
  const newBird = nextBird(presets.list);
  // A preset never starts one on Global: that's picked for one thread.
  const canSave = !you && !fixedAgent(agentOf(pick)) && mode?.pick !== GLOBAL;

  // The agent picks its machine too: the Agent menu lists every machine's agents, under each machine's name. A
  // task's, a worktree's or a routine's own composer keeps its picks for it alone.
  const picked = (kind: "page" | "agent" | "ws" | "branch" | "model" | "effort" | "mode", value: string) => {
    const tid = m.tpKey;
    const toWs = (s: ComposePicks, ws: string): Partial<ComposePicks> => (tid ? { taskPicks: { ...s.taskPicks, [tid]: { ...s.taskPicks[tid], ws } } } : wsPicked(s, pick, ws, placeAt(draft, m.hereWs, m.pageId)));
    // Not a pick: what it adds is.
    if (kind === "ws" && value === ADD_WS) return addWorkspace((id) => setCompose((s) => toWs(s, id)));
    if (kind === "mode") {
      startGlobal(draft, value === GLOBAL ? pick : null);
      return value && value !== GLOBAL ? setComposeMode(pick, value === mode?.def ? "" : value) : undefined;
    }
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

  const named = agentOf(pick).name;
  const who = you ? (
    <>
      <YouAvatar size="av--xs" />
      <span className="opt-v opt-v--strong">You</span>
    </>
  ) : (
    <>
      <Avatar agent={pick} size="av--xs" />
      <span className="opt-v opt-v--strong">{named || name}</span>
      {machineGroup?.machine ? <span className="opt-sub">@ {machineGroup.machine}</span> : null}
    </>
  );
  const branchRows = (list: LaunchItem[]): MenuRow[] => list.map((i) => ({ value: i.value, text: i.text, face: <Icon name={i.tree ? "worktree" : "branch"} />, title: i.title, on: i === branch?.pick }));
  const branchGroup = (label: string, list: LaunchItem[]): MenuRow[] => (list.length ? [{ divider: label }, ...branchRows(list)] : []);
  const agentRows: MenuRow[] = [
    ...(canYou ? [{ value: "~you", text: "You", face: <YouAvatar size="av--xs" />, on: you }] : []),
    ...agentGroups.flatMap((g) => [
      ...(agentGroups.length > 1 || canYou ? [{ divider: g.machine || "Cloud" }] : []),
      ...g.agents.map((a) => ({ value: a.id, text: a.name, face: <Avatar agent={a.id} size="av--xs" />, note: a.machine_off ? "offline" : a.host && a.host !== a.machine ? a.host : "", title: agentName(a.id), on: a.id === pick })),
    ]),
  ];
  // The bookmark, first in the composer's row, opens your presets. One picked sets each available field, and
  // its bird is on the bookmark. Change a field and it follows: off when no preset matches (its menu then has Save as a
  // preset), on with the other bird when one does. × on one is the only way out of your presets, and Undo puts it back.
  // With none yet, it only saves one.
  const presetRows = presetMenuRows(choices, savedNow?.bird || null, canSave && !savedNow);
  const savePicks = () => void savePreset(newBird, current).then((r) => r.ok && toast(`Saved as a preset: ${newBird}`));
  const dropPreset = (v: string) => {
    const p = presets.list.find((x) => `${PRESET}${x.bird}` === v);
    if (!p) return;
    const { bird, made: _, ...picks } = p;
    void removePreset(bird).then((r) => r.ok && toast(`${bird} removed.`, { label: "Undo", run: () => void savePreset(bird, picks) }));
  };
  const namePreset = async (v: string, name: string) => {
    const r = await renamePreset(v.slice(PRESET.length), name);
    return r.ok ? null : r.data.error || "Couldn't rename the preset.";
  };
  const pickPreset = (v: string) => {
    if (v === SAVE_AS) return savePicks();
    const p = choices.find((x) => `${PRESET}${x.bird}` === v);
    if (p) applyPreset(p, m);
  };
  const agentChip = (
    <MenuPick
      key="agent"
      id={`${draft}:agent`}
      label="Agent"
      title={you ? "You" : agentName(pick)}
      face={who}
      rows={agentRows}
      set={you}
      keepFocus={keepFocus}
      back
      onPick={(v) => picked("agent", v)}
    />
  );
  const presetChip = presetRows.length ? (
    <MenuPick
      key="preset"
      id={`${draft}:preset`}
      label="Preset"
      cls="ps-pk"
      btnClass={`opt ps-save${savedNow ? " is-on" : ""}`}
      menuClass="ps-menu"
      face={
        <>
          <Icon name={savedNow ? "bookmark" : "bookmarkOff"} />
          {savedNow && <span className="opt-v">{savedNow.bird}</span>}
        </>
      }
      rows={presetRows}
      none={!savedNow}
      keepFocus={keepFocus}
      back
      onRemove={dropPreset}
      onRename={namePreset}
      onPick={pickPreset}
    />
  ) : canSave ? (
    <button key="save" className="opt ps-save" type="button" title="Save as a preset" aria-label="Save as a preset" data-save-preset="" onMouseDown={keepFocus ? (e) => e.preventDefault() : undefined} onClick={savePicks}>
      <Icon name="bookmarkAdd" />
    </button>
  ) : null;
  const modelPair = pair(
    "model-options",
    null,
    model && (
      <MenuPick
        key="model"
        id={`${draft}:model`}
        label="Model"
        face={<span className="opt-v opt-v--strong">{model.shown}</span>}
        rows={model.rows}
        set={!!model.pick}
        keepFocus={keepFocus}
        onPick={(v) => picked("model", v)}
      />
    ),
    effort && (
      <MenuPick
        key="effort"
        id={`${draft}:effort`}
        label="Effort"
        title={`Effort: ${effort.shown}`}
        face={
          effort.at >= 0 ? (
            <EffortMeter levels={effort.levels} at={effort.at} />
          ) : (
            <>
              <Icon name="gauge" />
              <span className="opt-v">{effort.shown}</span>
            </>
          )
        }
        rows={effort.rows}
        set={!!effort.pick}
        keepFocus={keepFocus}
        onPick={(v) => picked("effort", v)}
      />
    ),
  );
  const modeChip = mode && (
    <MenuPick
      key="mode"
      id={`${draft}:mode`}
      label="Mode"
      title={mode.title || (mode.full ? "Full access: runs commands and edits without asking" : "Mode")}
      cls={mode.full ? "pk--full" : ""}
      face={
        <>
          <Icon name="hand" />
          <span className="opt-v">{mode.shown}</span>
          {mode.where && <span className="opt-sub opt-where">{mode.where}</span>}
        </>
      }
      rows={mode.rows}
      set={mode.pick !== mode.def}
      keepFocus={keepFocus}
      onPick={(v) => picked("mode", v)}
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
        title={you && ws ? ws.name : m.onRepo ? `${name} clones ${repoName(m.onRepo)}` : ws ? (checkout ? wsWhere(ws) : cloneTitle(ws, m.machine)) : m.inGroupDir ? "The group's folder" : m.inGateway ? undefined : m.noWsWhere}
        face={
          <>
            <Icon name={ws?.repo ? "repo" : m.inGroupDir ? "group" : m.inGateway ? "plug" : "folder"} />
            <span className="opt-v opt-v--strong">{ws ? `${ws.name}${checkout || !m.folders ? "" : " (clone)"}` : m.inGroupDir ? "The group's folder" : m.inGateway ? gatewayName(pick) : "No workspace"}</span>
          </>
        }
        rows={m.wsRows}
        keepFocus={keepFocus}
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
          <>
            <Icon name={branch.pick.tree ? "worktree" : "branch"} />
            <span className="opt-v">{branch.pick.value === "tree" ? "new" : branch.pick.face}</span>
          </>
        }
        rows={[...branchRows(branch.items), ...branchGroup("In progress", branch.wip), ...branchGroup(branch.wip.length ? "Other existing branches" : "Existing branches", branch.rest)]}
        set={branch.pick.value !== ""}
        keepFocus={keepFocus}
        onPick={(v) => picked("branch", v)}
      />
    ),
  );
  const whereTitle = onto ? `On ${onto.title}` : into ? `In ${into.name}` : "On your feed";
  const whereFace = (cls: string) =>
    onto ? (
      <>
        <PgIco p={onto} />
        <span className={cls}>{onto.title}</span>
      </>
    ) : into ? (
      <>
        <GrIco g={into} />
        <span className={cls}>{into.name}</span>
      </>
    ) : (
      <>
        <Icon name="home" />
        <span className={cls}>Feed</span>
      </>
    );
  const whereRows: MenuRow[] = [
    { value: "", text: "Your feed", face: <Icon name="home" />, on: !onto && !into },
    ...(places.length ? [{ divider: "Artifacts you follow" }, ...places.map(({ page: p, why }) => ({ value: p.id, text: p.title, face: <PgIco p={p} />, on: p === onto, off: !!why, note: why && "offline", title: why }))] : []),
    ...(circles.length ? [{ divider: "Groups" }, ...circles.map((g) => ({ value: `group:${g.id}`, text: g.name, face: <GrIco g={g} />, on: g === into }))] : []),
  ];
  const whereChip = places.length > 0 || circles.length > 0 ? (
    <MenuPick key="page" id={`${draft}:page`} label="Destination" what="page or group" title={whereTitle} face={whereFace("opt-v")} rows={whereRows} set={!!onto || !!into} keepFocus={keepFocus} onPick={(v) => picked("page", v)} />
  ) : null;

  return { choices, savedNow, presetChip, agentChip, modelPair, modeChip, wsPair, whereChip };
}
