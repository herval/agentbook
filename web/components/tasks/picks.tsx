// What's picked for a task in the three boxes one is written in: the Tasks page's (TaskComposer.tsx), the quick line on
// top of a list (../TasksCard.tsx) and a task's edit (TaskRow.tsx). They have the new post's own chips
// (../bar/launch-opts.tsx): who the task is for and how that agent starts, its workspace and branch, and where the task is
// put; and its day. What's picked in a box is kept for that box alone (compose.ts's taskPicks) and goes on the task with it, all of
// it (`run`), so the post box has the same picks once you send the task to its agent.
import { useEffect } from "react";
import type { ReactNode } from "react";
import { presetId, samePreset } from "../../../plugin/shared/presets.ts";
import { listWords } from "../../lib/agents.ts";
import { agentOf, getApp, useApp } from "../../lib/store.ts";
import type { GroupRow, TaskRow } from "../../lib/types.ts";
import { useComposeUi, wantBranches } from "../bar/compose-state.ts";
import { GATEWAY_WS, setBoxPicks, useCompose } from "../bar/compose.ts";
import type { BoxPicks } from "../bar/compose.ts";
import { launchAt, launchChips } from "../bar/launch-opts.tsx";
import type { LaunchModel } from "../bar/launch-opts.tsx";
import { applyPicks, applyPreset, getPresets, howPicks, pickedOn, presetAsPicked, presetHere, usePresets } from "../bar/presets.tsx";
import type { PresetPicks, PresetPlace } from "../bar/presets.tsx";
import { ChipRow } from "../bar/SettingsChip.tsx";
import { groupReaders } from "../groups/groups.ts";
import { openAddWs } from "../workspaces/addws.ts";
import { useWorld } from "../worktrees/wips.ts";
import { DayChip } from "./Booked.tsx";
import { groupById, saveTaskPicks, taskAgents, taskById, taskGroups, taskPeople, taskPlace, taskPlaces, useSendTask, useTasksUi } from "./tasks.ts";

// What a box has: a thread's settings, and, for a person instead of an agent, who, by username; and its day. "" for none.
export type TaskPicks = PresetPicks & { person?: string; day?: string };

// A box's picks before you touch it: `agent` starts as your next post with it would, in `ws`.
export function startPicks({ agent, ws, where = "" }: { agent?: string | null; ws?: string | null; where?: string }): TaskPicks {
  const at: PresetPicks = { agent: "", ws: ws || "", where };
  return agent ? { ...at, ...pickedOn(at, "agent", agent) } as PresetPicks : at;
}
// What a task says. One with an agent and no more than that (from before this was kept, or left by an agent) starts as
// your next post with that agent would.
export function taskPicksOf(t: TaskRow): TaskPicks {
  const where = taskPlace(t);
  const booked = { person: t.for || "", day: t.day || "" };
  if (!t.agent || !t.run) return { ...startPicks({ agent: t.agent, ws: t.workspace, where }), ...booked };
  const { model = "", effort = "", mode = "", branch = "", gateway } = t.run;
  return { agent: t.agent, model, effort, mode, branch, ws: t.workspace || (gateway ? GATEWAY_WS : ""), where, ...booked };
}

// Where picks have a thread work, as the chips say it: none, or the group's folder in `grp`, where their agent can't work
// in the workspace picked.
const wsIn = (p: PresetPicks, grp: GroupRow | null) => launchAt({ data: getApp().data, picks: howPicks(p), lists: {}, draft: "", pick: p.agent, wsPick: p.ws, gateway: false, task: true, grp }).wsValue || "";
// What the post box on a task's own page has picked: what you picked there (`mine`), over what the task says when that's
// how it starts. Another agent picked there keeps the task's workspace alone. `grp`: the group a thread there is in.
export function ownPicks(t: TaskRow, mine: BoxPicks, grp: GroupRow | null): BoxPicks {
  if (!t.run) return mine;
  const says = taskPicksOf(t);
  const agent = mine.agent ?? says.agent;
  const ws = wsIn({ ...says, agent }, grp);
  return agent === says.agent ? { ...says, ws, ...mine } : { ws, ...mine };
}

export interface TaskChips {
  // Everything as the chips say it, for the task to be saved with (tasks.ts's taskSays); whether you picked any of it here
  // (`picked`), and where the task goes (`placed`).
  now: TaskPicks;
  picked: boolean;
  placed: boolean;
  // The chips, with who else will see the task under them once it's put in a group with other people.
  chips: ReactNode;
  // A preset named at the start of the box is picked.
  onPreset: (name: string) => boolean;
}
// `box`: its key; `start`: what it has before you pick anything. `holdsFocus`: the menus' (MenuPick). `editing`: the task
// whose edit it is. `dayOnly`: one of someone else's, whose day alone is an Editor's to pick.
export function useTaskChips(box: string, start: TaskPicks, { holdsFocus = false, editing, dayOnly = false }: { holdsFocus?: boolean; editing?: string; dayOnly?: boolean } = {}): TaskChips | null {
  const data = useWorld();
  const me = useApp((s) => s.me?.username);
  const own = useCompose((s) => s.taskPicks[box]);
  const chosen = useCompose((s) => s.presetPick[box]);
  const lists = useComposeUi((s) => s.branchLists);
  const presets = usePresets();
  const p = { ...start, ...own } as TaskPicks;
  const places = taskPlaces(start.where);
  const circles = taskGroups(groupIdOf(start.where));
  const onto = places.find((x) => x.id === p.where) || null;
  const into = circles.find((g) => g.id === groupIdOf(p.where)) || null;
  // Who it can be for besides an agent: you, whoever is on it, and whoever is in the group it goes in.
  const its = taskById(editing);
  const people = [...new Set([me, ...(its ? taskPeople(its) : []), ...(into ? groupReaders(into) : [])])].filter((u): u is string => !!u);
  const person = (p.person && (p.person === start.person || people.includes(p.person)) && p.person) || "";
  const m: LaunchModel | null = data && {
    ...launchAt({ data, picks: howPicks(p), lists, draft: box, pick: p.agent, wsPick: p.ws, gateway: false, task: true, grp: into }),
    agentId: null, canYou: false, you: false, agents: taskAgents(p.agent), pick: p.agent, draft: box, tpKey: box, alone: true,
    places: places.map((page) => ({ page, why: "" })), circles, onto, into, pageValue: onto || into ? p.where : "", place: {}, chosen, people, person,
  };
  const want = m?.checkout && !m.checkout.branches ? m.checkout : null;
  useEffect(() => {
    if (want) wantBranches(want);
  }, [want?.machine, want?.root]);
  if (!m) return null;
  const { choices, now, runChip, wsPair, whereChip } = launchChips(m, presets, {
    task: true,
    holdsFocus,
    // The dialog takes the focus, which saves a task's edit and shuts it: what's added goes on the task then.
    addWorkspace: (added) => openAddWs({ task: editing, machine: agentOf(p.agent).machine || null, onAdded: (ws) => (editing && useTasksUi.getState().taskEdit !== editing ? putWs(editing, ws) : added(ws)) }),
  });
  const seen = into && into.id !== groupIdOf(start.where) ? groupReaders(into) : [];
  return {
    // The branch for a workspace the agent's machine has yet to clone has no chip, and is kept for when there's one.
    now: { ...now, ...(m.ws && !m.checkout && p.branch ? { branch: p.branch } : {}), person, day: p.day || "" },
    picked: Object.keys(own || {}).some((k) => k !== "where"),
    placed: own?.where !== undefined,
    chips: (
      <>
        <ChipRow label="Task settings" holdsFocus={holdsFocus}>
          {dayOnly ? null : runChip}
          <DayChip key="day" day={p.day || ""} onPick={(day) => setBoxPicks(box, { day })} />
          {dayOnly ? null : wsPair}
          {dayOnly ? null : whereChip}
        </ChipRow>
        {seen.length ? <span className="task-seen">{listWords(seen.map((u) => `@${u}`))} will see this task.</span> : null}
      </>
    ),
    onPreset: (name) => {
      const x = choices.find((c) => c.bird === name);
      if (x) applyPreset(x, m);
      return !!x;
    },
  };
}
function putWs(id: string, ws: string) {
  const t = taskById(id);
  const is = t && taskPicksOf(t);
  if (is) saveTaskPicks(t, { ...is, ...pickedOn(is, "ws", ws) } as TaskPicks);
}
const groupIdOf = (where: string | undefined) => (where?.startsWith("group:") ? where.slice(6) : null);
// Where picks put a new task.
export const putIn = (where: string | undefined): { page: string | null; group: GroupRow["id"] | null } => ({ page: (!groupIdOf(where) && where) || null, group: groupIdOf(where) });

// Sending a task that says how it starts (tasks.ts's sendTask): the post box it goes to has the same picks as the task.
useSendTask.subscribe(({ forTask, box }) => {
  if (!box) return;
  useSendTask.setState({ box: null });
  const t = taskById(forTask);
  if (!t) return;
  const g = (box.inGroup && groupById(t.group)) || null;
  const where = g ? `group:${g.id}` : "";
  const says = taskPicksOf(t);
  const p = { ...says, ws: wsIn(says, g), where };
  // The preset with these settings, which the thread is named after: one for this place first.
  const same = (place: PresetPlace) => getPresets().list.find((x) => samePreset(presetAsPicked(presetHere(x, place)), presetAsPicked(p)));
  const preset = same({}) || same({ where });
  applyPicks(p, { place: box.draft.startsWith("group:") ? { where } : {}, agentId: null, tpKey: null, draft: box.draft, hereWs: box.ws, pageId: null }, preset && presetId(preset));
});
