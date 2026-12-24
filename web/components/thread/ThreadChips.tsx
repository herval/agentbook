// What a thread runs on, as chips: its model, its effort and its mode, each switched from here or said with where to
// switch it. Under a thread's reply box (Switch.tsx) and in Chrome's side panel (extension/composer.tsx).
import { drivenBy, machineOf, typedIn } from "../../lib/agents.ts";
import { useAgent } from "../../lib/store.ts";
import type { Thread } from "../../lib/types.ts";
import { effortsOf } from "../../../plugin/shared/api.ts";
import { GLOBAL } from "../../../plugin/shared/global.ts";
import type { Mode } from "../../../plugin/shared/runtimes.ts";
import { effortName, GLOBAL_ROW, globalOver, MODE_ROWS, modelName } from "../bar/compose-state.ts";
import { Icon } from "../Icon.tsx";
import { MenuPick } from "../MenuPick.tsx";
import type { MenuRow } from "../MenuPick.tsx";
import type { NewSub } from "./guest-rows.ts";
import { capsOf, modeSetIn, modesOf, modeWaits, offersGlobal, ranOn, switchesHere, switchTo } from "./switches.ts";

// Full access says what it means, where there's room (.opt-more).
const modeShown = (m: Mode | typeof GLOBAL) =>
  m === GLOBAL ? (
    GLOBAL_ROW.text
  ) : m === "full" ? (
    <>
      Full access<span className="opt-more"> · never asks</span>
    </>
  ) : (
    MODE_ROWS[m].text
  );

export const Chips = ({ children }: { children: React.ReactNode }) => (
  <div className="cmt-opts launch-opts" role="group" aria-label="Agent and model">
    {children}
  </div>
);

export const modelFace = (text: string) => (
  <>
    <Icon name="chip" />
    <span className="opt-v">{text}</span>
  </>
);
export const effortFace = (text: string) => (
  <>
    <Icon name="gauge" />
    <span className="opt-v">{text}</span>
  </>
);
export const modeFace = (m: Mode | typeof GLOBAL | null) => (
  <>
    <Icon name="hand" />
    <span className="opt-v">{m ? modeShown(m) : "Mode"}</span>
  </>
);

// A thread's own (`r`): what it runs on, switched here, but for a model picked where it can go on in a side thread
// (`beside`), which is for one. While one is picked (`fresh`), what that one starts on. `agent`: the chip that says who.
// `takeOver`: the button that brings a thread here from where it's open, if it can come.
export function ThreadChips({ r, fresh = null, setFresh, beside = false, agent, takeOver }: { r: Thread; fresh?: NewSub | null; setFresh?: (f: NewSub | null) => void; beside?: boolean; agent: React.ReactNode; takeOver?: React.ReactNode }) {
  const models = useAgent(r.agent).models;
  const caps = capsOf(r);
  if (!caps || r.cloud || r.rt?.kind === "cloud" || r.mine === false) return agent && <Chips>{agent}</Chips>;
  const here = switchesHere(r);
  const list = (caps.models && (!drivenBy(r) || !!r.rt?.models || beside) && models?.list) || [];
  const ran = ranOn(r, list);
  // What the thread runs on, or will from its next turn; and what's shown, the subthread's while one's picked.
  const own = (!fresh && r.model_pick) || ran;
  const modelNow = fresh?.model || own;
  const { efforts, effort: def } = effortsOf(models, modelNow || models?.default);
  const ownEffort = (!fresh && r.effort_pick) || r.effort || "";
  const effortNow = fresh?.effort || (fresh?.model ? "" : ownEffort) || def || "";
  const modes = modesOf(r);
  // On Global, that's what it's on, whatever it's switched to beside it.
  const global = !fresh && !!r.global;
  const modeNow = global ? GLOBAL : (fresh?.mode as Mode) || (!fresh && r.mode_pick) || r.mode || null;
  const now = caps.switchesMode === "now";
  const later = { hint: "Takes over from the next turn." };
  const held = modeWaits(r);
  const set = (p: Partial<NewSub>) => fresh && setFresh?.({ ...fresh, ...p });
  const named = (m: string) => modelName(r.agent, m);
  const shown = modelNow ? named(modelNow) : r.model ? named(r.model) : "Default";

  const pickModel = (v: string) => {
    if (!beside) return switchTo(r, "model", v);
    if (v === own) return fresh?.by === "model" ? setFresh?.(null) : set({ model: "", effort: "" });
    // The thread's effort, where the model has it: only the model was picked.
    const has = effortsOf(models, v).efforts;
    const effort = [fresh?.effort, ownEffort].find((e) => e && has.includes(e)) || "";
    setFresh?.({ agent: r.agent, from: r.id, by: "model", mode: "", ...fresh, model: v, effort });
  };
  const modelRows: MenuRow[] = beside
    ? [...(own ? [] : [{ value: "", text: r.model ? named(r.model) : "Default", on: !fresh?.model }]), ...list.map((x) => ({ value: x.id, text: x.name, note: x.id === own && fresh?.model ? "now" : "", on: x.id === modelNow }))]
    : [...(ran ? [] : [{ value: "", text: r.model ? named(r.model) : "Default", on: !r.model_pick }]), ...list.map((x) => ({ value: x.id === ran ? "" : x.id, text: x.name, note: x.id === ran && r.model_pick ? "now" : "", on: x.id === modelNow })), later];
  const modelChip = list.length > 0 && (here || beside) && <MenuPick key="model" id={`thread:${r.id}:model`} label="Model" face={modelFace(shown)} rows={modelRows} set={!!(fresh ? fresh.model : r.model_pick)} onPick={pickModel} />;

  const over = globalOver(r.global_places, machineOf(r));
  const globalRow = { value: GLOBAL, ...GLOBAL_ROW, note: `never asks, ${over}`, on: global };
  const modeCls = modeNow === "full" || global ? "pk--full" : "";
  // One whose mode is set where it's open, or in its own app, which still says what it asks: on Global or off it, and
  // nothing else.
  const apart = (where: string) => <MenuPick key="mode" id={`thread:${r.id}:mode`} label="Mode" cls={modeCls} face={modeFace(modeNow)} rows={[{ value: "", text: `Set in ${where}`, on: !global }, { ...globalRow, note: over }]} set={global} onPick={(v) => switchTo(r, "mode", v)} />;

  if (!here && !fresh) {
    // What it runs, as far as agentbook knows, and where it's switched.
    const where = typedIn(r);
    const still = (icon: "chip" | "gauge" | "hand", text: React.ReactNode) => (
      <span className="opt opt--static" key={icon} title={`Open in ${where}: switch there`}>
        <Icon name={icon} />
        <span className="opt-v">{text}</span>
      </span>
    );
    const parts = [modelChip || (r.model && still("chip", named(r.model))), r.effort && still("gauge", effortName(r.effort).toLowerCase()), global ? apart(where) : r.mode && still("hand", modeShown(r.mode))].filter(Boolean);
    if (!parts.length) return agent && <Chips>{agent}</Chips>;
    return (
      <div className="cmt-opts launch-opts is-static" role="group" aria-label="Agent and model">
        {agent}
        {parts}
        <span className="opts-note">
          Open in {where === "the terminal" ? "a terminal" : where}
          {takeOver && <> · {takeOver}</>}
        </span>
      </div>
    );
  }

  const chips = [];
  if (modelChip) chips.push(modelChip);
  if (caps.efforts && efforts.length) {
    const ran = fresh ? "" : r.effort || def;
    const rows: MenuRow[] = [...efforts.map((e) => ({ value: e, text: effortName(e), note: fresh ? (e === def ? "default" : "") : e === ran ? (r.effort_pick ? "now" : r.effort ? "" : "default") : "", on: e === effortNow })), ...(fresh ? [] : [later])];
    chips.push(<MenuPick key="effort" id={`thread:${r.id}:effort`} label="Effort" face={effortFace(effortNow ? effortName(effortNow).toLowerCase() : "default effort")} rows={rows} set={!!(fresh ? fresh.effort && fresh.effort !== ownEffort : r.effort_pick)} onPick={(v) => (fresh ? set({ effort: v }) : switchTo(r, "effort", v))} />);
  }
  if (modes.length) {
    const rows: MenuRow[] = [...modes.map((x) => ({ value: x, text: MODE_ROWS[x].text, note: !fresh && x === r.mode && r.mode_pick ? `now · ${MODE_ROWS[x].note}` : MODE_ROWS[x].note, on: x === modeNow })), ...(!fresh && offersGlobal(r) ? [globalRow] : []), ...(fresh ? [] : [now ? { hint: caps.fullApart ? "Switches now. Full access switches after this turn." : "Switches now." } : later])];
    chips.push(<MenuPick key="mode" id={`thread:${r.id}:mode`} label="Mode" cls={modeCls} face={modeFace(modeNow)} rows={rows} set={!!(fresh ? fresh.mode : r.mode_pick || global)} onPick={(v) => (fresh ? set({ mode: v }) : switchTo(r, "mode", v))} />);
  } else if (!fresh && offersGlobal(r)) chips.push(apart(modeSetIn(r)));
  if (!chips.length) return agent && <Chips>{agent}</Chips>;
  // A mode picked where it switches at once is on its way, not waiting for a turn.
  const waiting = !fresh && !!(r.model_pick || r.effort_pick || held);
  const undo = () => {
    if (r.model_pick) switchTo(r, "model", "");
    if (r.effort_pick) switchTo(r, "effort", "");
    if (r.mode_pick) switchTo(r, "mode", "");
  };
  return (
    <Chips>
      {agent}
      {chips}
      {/* The thread itself on the model picked, rather than a subthread. */}
      {fresh?.model && here && (
        <span className="opts-note">
          <button
            className="link-btn"
            type="button"
            data-switch-model={fresh.model}
            onClick={async () => {
              if ((await switchTo(r, "model", fresh.model)).ok) setFresh?.(null);
            }}
          >
            Switch {r.label} to {named(fresh.model)}
          </button>
        </span>
      )}
      {waiting && (
        <span className="opts-note">
          from the next turn ·{" "}
          <button className="link-btn" type="button" onClick={undo}>
            Undo
          </button>
        </span>
      )}
      {!fresh && r.mode_pick && !held && <span className="opts-note">switching…</span>}
    </Chips>
  );
}
