// What a new thread starts as, from the picks in the box's chips: the Feed composer's own rules (web/components/
// Composer.tsx's composeModel), without what Chrome doesn't do: a thread of the person's own, a task, a branch's page.
import { useEffect } from "react";
import type { ReactNode } from "react";
import type { ChromeStart } from "../plugin/shared/chrome.ts";
import { useApp } from "../web/lib/store.ts";
import { branchRequest, useComposeUi, wantBranches } from "../web/components/bar/compose-state.ts";
import { setCompose, useCompose } from "../web/components/bar/compose.ts";
import { agentFor, agentsFor, goesTo, launchAt, launchChips } from "../web/components/bar/launch-opts.tsx";
import type { LaunchModel } from "../web/components/bar/launch-opts.tsx";
import { applyPreset, presetUsed, usePresets } from "../web/components/bar/presets.tsx";

// The box's key for a new thread's picks.
const NEW = "chrome";
export interface Launch {
  agent: string;
  // A preset named at the start of the box: the thread starts with that one.
  preset: (bird: string) => boolean;
  chips: ReactNode[];
  how?: ChromeStart;
  // The thread started: its picks are what the next one starts from.
  started: () => void;
}

// `full`: whether the hub takes a thread's settings. An older one takes its agent alone.
export function useLaunch(full: boolean, addWorkspace: () => void): Launch | undefined {
  const data = useApp((s) => s.data);
  const picks = useCompose();
  const lists = useComposeUi((s) => s.branchLists);
  const presets = usePresets();
  const m = data && model(data, picks, lists);
  const want = m?.checkout && !m.checkout.branches ? m.checkout : null;
  useEffect(() => { if (want) wantBranches(want); }, [want?.machine, want?.root]);
  if (!m) return;

  const all = launchChips(m, presets, { addWorkspace });
  const preset = (bird: string) => {
    const p = all.choices.find((x) => x.bird === bird);
    if (p) applyPreset(p, m);
    return !!p;
  };
  if (!full) return { agent: m.pick, preset, chips: [all.agentChip], started: () => setCompose({ agentPick: m.pick }) };
  const group = m.into?.id;
  const inGroupDir = !!group && m.wsValue === "~group";
  const bird = all.savedNow?.bird;
  return {
    agent: m.pick, preset,
    chips: [all.presetChip, all.agentChip, all.modelPair, all.modeChip, all.wsPair, all.whereChip],
    how: {
      model: m.model?.pick || undefined, effort: m.effort?.pick || undefined, mode: m.mode?.pick,
      page: m.onto?.id, group, bird,
      ...(inGroupDir ? {} : m.clone ? { clone: m.clone } : { root: m.root || undefined, ...branchRequest(m.branch?.pick.value || "") }),
    },
    started: () => {
      if (bird) void presetUsed(bird);
      setCompose({ agentPick: m.pick, ...(m.wsValue != null && !inGroupDir ? { wsPick: m.wsValue } : {}) });
    },
  };
}

type Lists = ReturnType<typeof useComposeUi.getState>["branchLists"];
function model(data: NonNullable<ReturnType<typeof useApp.getState>["data"]>, picks: ReturnType<typeof useCompose.getState>, lists: Lists): LaunchModel | null {
  const { value: pageValue, ...to } = goesTo(picks.pagePick);
  const agents = agentsFor(to.onto, to.into);
  const pick = agentFor(agents, picks.agentPick, to.onto);
  if (!pick) return null;
  const draft = NEW;
  return {
    ...launchAt({ data, picks, lists, draft, pick, wsPick: picks.wsPick, pg: to.onto, grp: to.into }),
    ...to, pageValue, agents, pick, draft, agentId: null, tpKey: null, you: false, canYou: false, place: {}, chosen: picks.presetPick[draft],
  };
}
