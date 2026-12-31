// What a thread runs on, as the composer's one chip (../bar/SettingsChip.tsx): its agent, model, effort and access, each
// switched in the panel it opens, or said with where to switch it. Under a thread's reply box (Switch.tsx) and in
// Chrome's side panel (extension/composer.tsx).
import type { ReactNode } from "react";
import { drivenBy, machineOf, threadName, typedIn } from "../../lib/agents.ts";
import type { AgentSeen, Thread } from "../../lib/types.ts";
import { effortsOf } from "../../../plugin/shared/api.ts";
import { ADMIN } from "../../../plugin/shared/admin.ts";
import { goalGiven } from "../../../plugin/shared/goals.ts";
import type { Mode } from "../../../plugin/shared/runtimes.ts";
import { ADMIN_ROW, adminOver, effortName, MODE_ROWS, modelName, modelRows as rowsOf } from "../bar/compose-state.ts";
import { accessSetting, effortSetting, RunFace, runWords, SettingsChip } from "../bar/SettingsChip.tsx";
import type { PresetList, RunSays, Setting } from "../bar/SettingsChip.tsx";
import type { MenuRow } from "../MenuPick.tsx";
import type { NewSub } from "./guest-rows.ts";
import { capsOf, modeSetIn, modesOf, modeWaits, offersAdmin, ranOn, switchesHere, switchTo } from "./switches.ts";

// What the chip says, what its panel sets, and what's said beside it ("Next turn · Undo").
export interface Run {
  says: RunSays;
  settings: Setting[];
  note?: ReactNode;
}
// Who a box writes to: the picture and name its chip has, and the setting that picks another and the presets a subthread
// can start from, if there's one to pick.
export interface RunWho {
  agent: string;
  name: string;
  setting?: Setting | null;
  presets?: PresetList;
}

export const RunChip = ({ id, run, presets }: { id: string; run: Run; presets?: PresetList }) => (
  <>
    <SettingsChip key="agent" id={`${id}:agent`} says={runWords(run.says)} face={<RunFace {...run.says} />} settings={run.settings} presets={presets} />
    {run.note && <span className="opts-note">{run.note}</span>}
  </>
);

// A thread's own (`r`): what it runs on, switched here, but for a model picked where it can go on in a side thread
// (`beside`), which is for one. While one is picked (`fresh`), what that one starts on. `models`: its agent's.
// `takeOver`: the button that brings a thread here from where it's open, if it can come.
export function threadRun({ r, models, who, fresh = null, setFresh, beside = false, takeOver }: { r: Thread; models: AgentSeen["models"]; who: RunWho; fresh?: NewSub | null; setFresh?: (f: NewSub | null) => void; beside?: boolean; takeOver?: ReactNode }): Run {
  const caps = capsOf(r);
  const settings: Setting[] = who.setting ? [who.setting] : [];
  const says: RunSays = { agent: who.agent, name: who.name };
  if (!caps || r.cloud || r.rt?.kind === "cloud" || r.mine === false) return { says, settings };
  const here = switchesHere(r);
  const list = (caps.models && (!drivenBy(r) || !!r.rt?.models || beside) && models?.list) || [];
  const ran = ranOn(r, list);
  // What the thread runs on, or will from its next turn; and what's shown, the subthread's while one's picked.
  const own = (!fresh && r.model_pick) || ran;
  const modelNow = fresh?.model || own;
  const { efforts, effort: def } = effortsOf(models, modelNow || models?.default);
  const ownEffort = (!fresh && r.effort_pick) || r.effort || "";
  const effortPicked = fresh?.effort || (fresh?.model ? "" : ownEffort);
  const effortNow = effortPicked || def || "";
  const modes = modesOf(r);
  // On Admin, that's what it's on, whatever it's switched to beside it.
  const admin = !fresh && !!r.admin;
  const modeNow = admin ? ADMIN : (fresh?.mode as Mode) || (!fresh && r.mode_pick) || r.mode || null;
  const later = { hint: "Takes over from the next turn." };
  const held = modeWaits(r);
  const set = (p: Partial<NewSub>) => fresh && setFresh?.({ ...fresh, ...p });
  const named = (m: string) => modelName(r.agent, m);
  const shown = modelNow ? named(modelNow) : r.model ? named(r.model) : "Default";

  const pickModel = (v: string) => {
    if (!beside) return void switchTo(r, "model", v);
    if (v === own) return fresh?.by === "model" ? setFresh?.(null) : set({ model: "", effort: "" });
    // The thread's effort, where the model has it: only the model was picked.
    const has = effortsOf(models, v).efforts;
    const effort = [fresh?.effort, ownEffort].find((e) => e && has.includes(e)) || "";
    setFresh?.({ agent: r.agent, from: r.id, by: "model", mode: "", ...fresh, model: v, effort });
  };
  const modelRows: MenuRow[] = beside
    ? [...(own ? [] : [{ value: "", text: r.model ? named(r.model) : "Default", on: !fresh?.model }]), ...rowsOf(list, (x) => ({ value: x.id, text: x.name, note: x.id === own && fresh?.model ? "now" : "", on: x.id === modelNow }))]
    : [...(ran ? [] : [{ value: "", text: r.model ? named(r.model) : "Default", on: !r.model_pick }]), ...rowsOf(list, (x) => ({ value: x.id === ran ? "" : x.id, text: x.name, note: x.id === ran && r.model_pick ? "now" : "", on: x.id === modelNow })), later];
  if (list.length && (here || beside)) settings.push({ key: "model", label: "Model", rows: modelRows, onPick: pickModel, face: <span className="opt-v">{shown}</span> });

  const over = adminOver(r.admin_places, machineOf(r), !!r.admin_own || (!admin && goalGiven(r)));
  const adminRow = { value: ADMIN, ...ADMIN_ROW, note: `never asks, ${over}`, on: admin };
  // One whose access is set where it's open, or in its own app, which still says what it asks: on Admin or off it, and
  // nothing else.
  const apart = (where: string) => accessSetting([{ value: "", text: `Set in ${where}`, on: !admin }, { ...adminRow, note: over }], (v) => void switchTo(r, "mode", v));
  const bars = effortPicked ? { id: effortPicked, levels: efforts.length, at: efforts.indexOf(effortPicked) } : null;

  if (!here && !fresh) {
    // What it runs, as far as agentbook knows, and where it's switched.
    if (!r.model && !r.effort && !r.mode && !admin && settings.length === (who.setting ? 1 : 0)) return { says, settings };
    const where = typedIn(r);
    if (admin) settings.push(apart(where));
    return {
      says: { ...says, model: modelNow || r.model ? shown : "", effort: bars, mode: modeNow },
      settings,
      note: (
        <>
          Open in {where === "the terminal" ? "a terminal" : where}
          {takeOver && <> · {takeOver}</>}
        </>
      ),
    };
  }

  if (caps.efforts && efforts.length) settings.push(effortSetting(efforts.map((e) => ({ value: e, text: effortName(e), on: e === effortNow })), (v) => (fresh ? set({ effort: v }) : void switchTo(r, "effort", v))));
  if (modes.length) settings.push(accessSetting([...modes.map((x) => ({ value: x, text: MODE_ROWS[x].text, note: MODE_ROWS[x].note, on: x === modeNow })), ...(!fresh && offersAdmin(r) ? [adminRow] : [])], (v) => (fresh ? set({ mode: v }) : void switchTo(r, "mode", v))));
  else if (!fresh && offersAdmin(r)) settings.push(apart(modeSetIn(r)));
  const undo = () => {
    if (r.model_pick) switchTo(r, "model", "");
    if (r.effort_pick) switchTo(r, "effort", "");
    if (r.mode_pick) switchTo(r, "mode", "");
  };
  // The thread itself on the model picked, rather than a subthread; what a turn is waited for; or, where a mode
  // switches at once, one on its way.
  const note =
    fresh?.model && here ? (
      <button
        className="link-btn"
        type="button"
        data-switch-model={fresh.model}
        onClick={async () => {
          if ((await switchTo(r, "model", fresh.model)).ok) setFresh?.(null);
        }}
      >
        Switch {threadName(r)} to {named(fresh.model)}
      </button>
    ) : !fresh && (r.model_pick || r.effort_pick || held) ? (
      <>
        Next turn ·{" "}
        <button className="link-btn" type="button" onClick={undo}>
          Undo
        </button>
      </>
    ) : !fresh && r.mode_pick ? (
      "Switching…"
    ) : null;
  return { says: { ...says, model: modelNow || r.model ? shown : "", effort: caps.efforts ? bars : null, mode: modeNow }, settings, note };
}
