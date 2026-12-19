// Under a thread's reply box: who what you write goes to, and what they run on, as the composer's chips show them for a
// new thread, with the same menus. The agent menu has who's in the conversation first (callPeople): picking one writes
// to their thread. Then your presets and your other agents: picking one makes the box start a subthread with it (NewSub).
// So does another model, where the thread can go on in a side thread (sideOk): on that model, with the thread left as it is, or
// the thread switched to it instead, a click away.
// An effort or a mode, and a model where there's no side thread to be had, is the thread's own. A pick takes over from
// its next turn (Codex's next turn, a Claude Code session's next wake), or at once where its runtime switches a live
// session's mode (Antigravity's, DeepSeek's), but for a move into Full access or out of it where that runs apart
// (caps.fullApart), which waits for a running turn; until then its chip says so, with Undo. One open in a terminal shows
// what it runs and where to switch it, and one open in Claude Desktop can be taken over from there.
// ReplyBox draws them, so they're wherever a thread is written to.
import { useShallow } from "zustand/react/shallow";
import { drivenBy, kindCaps, runtimeOfRow, typedIn } from "../../lib/agents.ts";
import { agentMachine, groupAgents } from "../../lib/agent-groups.ts";
import { post } from "../../lib/api.ts";
import { agentOf, threadRow, useAgent, useApp, useThreadRow } from "../../lib/store.ts";
import type { Thread } from "../../lib/types.ts";
import { effortsOf } from "../../../plugin/shared/api.ts";
import type { Mode } from "../../../plugin/shared/runtimes.ts";
import { Avatar } from "../Avatar.tsx";
import { getCompose } from "../bar/compose.ts";
import { composeAgents, effortName, launchEffort, launchMode, launchModel, MODE_ROWS, modelName } from "../bar/compose-state.ts";
import { Icon } from "../Icon.tsx";
import { MenuPick } from "../MenuPick.tsx";
import { SureButton } from "../people/Settings.tsx";
import type { MenuRow } from "../MenuPick.tsx";
import { resumable, sideOk } from "./Bubble.tsx";
import { callPeople, callReads, clearReplyTo, freshOf, guestKind, guestParent, guestsOn, guestWords, hasReplyPicker, presetPicks, presetSub, replyPeople, replyPerson, setFresh, setReplyTo, useReplyTo } from "./guest-rows.ts";
import type { NewSub } from "./guest-rows.ts";
import { useSideRead } from "./side-read.ts";

const capsOf = (s: Thread) => drivenBy(s)?.caps || kindCaps(agentOf(s.agent).kind);

// Whether its model, effort and mode switch from here: a thread its runtime drives (Codex's), or a Claude Code session
// in the background or one that ended, which agentbook wakes or resumes on them, for its owner. One open in
// a terminal (or Claude Desktop) switches there, and one in the cloud on its cloud's page.
export function switchesHere(s: Thread) {
  if (s.cloud || s.rt?.kind === "cloud" || s.mine === false) return false;
  if (drivenBy(s)) return true;
  return !!capsOf(s)?.resumes && !!s.session_id && (s.rt?.kind === "background" || s.effective === "done");
}

// The model it ran on, as its picker names it (Claude Code says "claude-opus-5-5"; its picker has "opus").
export function ranOn(s: Thread, list: { id: string }[]) {
  const family = String(s.model || "").match(/^claude-([a-z]+)-/)?.[1];
  return list.find((x) => x.id === s.model || x.id === family)?.id || "";
}

// Whether it can be taken over from Claude Desktop, which ends it there so agentbook resumes it: between its turns.
const takesOver = (s: Thread) => s.app === "desktop" && !!capsOf(s)?.resumes && !!s.session_id && s.rt?.kind === "interactive" && !s.busy;

export const switchTo = (s: Thread, what: "model" | "effort" | "mode", value: string) => post(`/api/sessions/${encodeURIComponent(s.id)}/${what}`, { [what]: value });

// The modes a thread can be switched to: Full access only by its owner (and shown to anyone while it's in it).
export function modesOf(s: Thread): Mode[] {
  const caps = capsOf(s);
  if (!caps?.switchesMode || s.rt?.modes === false) return [];
  const available = agentOf(s.agent)?.modes ?? caps.modes;
  return available.filter((x) => x !== "full" || s.mine !== false || s.mode === "full");
}

// Whether the mode picked for it waits for its next turn: where its runtime switches modes then, and for a move into
// Full access or out of it where that runs apart (caps.fullApart).
export function modeWaits(s: Thread) {
  const caps = capsOf(s);
  return !!s.mode_pick && (caps?.switchesMode !== "now" || (caps.fullApart && (s.mode_pick === "full") !== (s.mode === "full")));
}

// Full access says what it means, where there's room (.opt-more).
const modeShown = (m: Mode) =>
  m === "full" ? (
    <>
      Full access<span className="opt-more"> · never asks</span>
    </>
  ) : (
    MODE_ROWS[m].text
  );

/* ---------- who it goes to ---------- */

// Whether what you write in a thread's box goes anywhere: the box isn't there otherwise (ReplyBox).
const writable = (s: Thread) => !s.off && !(s.rt?.kind === "cloud" && !runtimeOfRow(s).caps.replies) && !s.rt?.blocked && (s.state !== "done" || resumable(s));
// The agents a subthread can start with from a thread's box: yours that take guests, this machine's first, and the
// thread's own where it can go on in a side thread. A guest in a thread of a person's own starts only the latter.
function startsWith(s: Thread) {
  const talk = !!guestParent(s)?.talk;
  const all = composeAgents().filter((a) => (a.id === s.agent && sideOk(s)) || (!talk && guestKind(a.kind)));
  return groupAgents(all, agentMachine(agentOf(s.agent) as Parameters<typeof agentMachine>[0])).flatMap((g) => g.agents);
}
// The threads a menu lists before you type: a long-lived thread can have started dozens.
const SHOWN = 6;

function AgentChip({ s, fresh }: { s: Thread; fresh: NewSub | null }) {
  const people = callPeople(s);
  const at = fresh ? null : replyPerson(s);
  const agents = startsWith(s);
  const presets = presetPicks(s);
  if (people.length + agents.length + presets.length < 2) return null;
  const words = (id: string, name: string, label?: string | null) => {
    const t = id === s.id ? s : threadRow(id) || guestsOn(s).find((g) => g.id === id);
    return [label !== name && label, t?.title || (t && guestWords(t))].filter(Boolean).join(" · ");
  };
  const here: MenuRow[] = people.map((p, i) => ({ value: `to:${p.id}`, text: p.name, find: `${p.name} ${p.label || ""} ${agentOf(p.agent).name}`, sub: words(p.id, p.name, p.label), face: <Avatar agent={p.agent} size="av--xs" on={p.effective === "working" ? "active" : false} />, on: at?.id === p.id, later: i >= SHOWN && at?.id !== p.id }));
  const more = here.filter((r) => r.later).length;
  const machines = new Set(agents.map(agentMachine)).size > 1;
  const rest: MenuRow[] = agents.map((a) => ({ value: `new:${a.id}`, text: a.name, face: <Avatar agent={a.id} size="av--xs" />, note: [machines && (agentMachine(a) || "Cloud"), a.machine_off && "offline"].filter(Boolean).join(" · "), on: fresh?.by === "agent" && !fresh.preset && fresh.agent === a.id }));
  const saved: MenuRow[] = presets.map((p) => ({ value: p.to, text: p.name, find: p.hay, sub: p.sub, face: <Avatar agent={p.agent} size="av--xs" />, on: `preset:${fresh?.preset}` === p.to }));
  const pick = (v: string) => {
    const id = v.slice(v.indexOf(":") + 1);
    if (v.startsWith("preset:")) return setFresh(s.id, presetSub(id));
    // Alone with its agent, there's nobody to tell apart: the box is as it was.
    if (v.startsWith("to:")) return id === s.id && replyPeople(s).length < 2 ? clearReplyTo(s.id) : setReplyTo(s.id, id);
    if (id === s.agent && sideOk(s)) return setFresh(s.id, { agent: id, from: s.id, by: "agent", model: "", effort: "", mode: "" });
    // Another agent: on what the composer last started one with.
    const c = getCompose();
    setFresh(s.id, { agent: id, from: null, by: "agent", model: launchModel(id, c.modelPick)?.pick || "", effort: launchEffort(id, c.modelPick, c.effortPick)?.pick || "", mode: launchMode(id, c.modePick)?.pick || "" });
  };
  const agent = fresh ? fresh.agent : at?.agent;
  return (
    <MenuPick
      id={`thread:${s.id}:agent`}
      label="Agent"
      face={
        <>
          {agent && <Avatar agent={agent} size="av--xs" />}
          <span className="opt-v">{fresh ? fresh.preset || agentOf(fresh.agent).name : at?.name || "Choose agent"}</span>
        </>
      }
      rows={[{ divider: "In this thread" }, ...here, ...(more ? [{ hint: `${more} more: type to find one` }] : []), ...(saved.length ? [{ divider: "Presets" }, ...saved] : []), ...(rest.length ? [{ divider: "New subthread" }, ...rest] : [])]}
      find={more > 0}
      menuClass="ps-menu"
      set={!!fresh || (!!at && at.id !== s.id)}
      onPick={pick}
    />
  );
}

export function SwitchChips({ s }: { s: Thread }) {
  // What the menus read of the page, item by item, not every update of the rows.
  useApp(useShallow((st) => callReads(s, st)));
  useReplyTo((st) => st.fresh[s.id]);
  const to = useReplyTo((st) => st.to[s.id]);
  const fresh = freshOf(s);
  // Whose chips they are: the thread a subthread goes on from, else who it goes to.
  const id = fresh?.from || to || s.id;
  const row = useThreadRow(id === s.id ? null : id);
  const rec = useSideRead(row || null)?.rec;
  if (s.mine === false) return null;
  const agent = writable(s) || hasReplyPicker(s) ? <AgentChip key="agent" s={s} fresh={fresh} /> : null;
  if (fresh && !fresh.from) return <NewChips s={s} fresh={fresh} agent={agent} />;
  if (id !== s.id && !rec) return agent && <Chips>{agent}</Chips>;
  return <ThreadChips s={s} r={id === s.id ? s : ({ ...rec, ...row } as Thread)} fresh={fresh} agent={agent} />;
}
const Chips = ({ children }: { children: React.ReactNode }) => (
  <div className="cmt-opts launch-opts" role="group" aria-label="Agent and model">
    {children}
  </div>
);

/* ---------- what it runs on ---------- */

const modelFace = (text: string) => (
  <>
    <Icon name="chip" />
    <span className="opt-v">{text}</span>
  </>
);
const effortFace = (text: string) => (
  <>
    <Icon name="gauge" />
    <span className="opt-v">{text}</span>
  </>
);
const modeFace = (m: Mode | null) => (
  <>
    <Icon name="hand" />
    <span className="opt-v">{m ? modeShown(m) : "Mode"}</span>
  </>
);

// A subthread with another agent, or from a preset: what it starts on, as the composer's chips say it, kept for this box alone.
function NewChips({ s, fresh, agent }: { s: Thread; fresh: NewSub; agent: React.ReactNode }) {
  const a = fresh.agent;
  const set = (p: Partial<NewSub>) => setFresh(s.id, { ...fresh, ...p });
  const model = launchModel(a, { [a]: fresh.model });
  const effort = launchEffort(a, { [a]: fresh.model }, { [a]: fresh.effort });
  const mode = launchMode(a, { [a]: fresh.mode });
  const id = `thread:${s.id}`;
  return (
    <Chips>
      {agent}
      {model && <MenuPick id={`${id}:model`} label="Model" face={modelFace(model.shown)} rows={model.rows} set={!!model.pick} onPick={(v) => set({ model: v, effort: "" })} />}
      {effort && <MenuPick id={`${id}:effort`} label="Effort" face={effortFace(effort.shown)} rows={effort.rows} set={!!effort.pick} onPick={(v) => set({ effort: v })} />}
      {mode && <MenuPick id={`${id}:mode`} label="Mode" cls={mode.full ? "pk--full" : ""} face={modeFace(mode.pick)} rows={mode.rows} set={mode.pick !== mode.def} onPick={(v) => set({ mode: v })} />}
    </Chips>
  );
}

// A thread's own (`r`, in `s`'s box): what it runs on, switched here, but for a model picked where it can go on in a
// side thread, which is for one. While one is picked (`fresh`), what that one starts on.
function ThreadChips({ s, r, fresh, agent }: { s: Thread; r: Thread; fresh: NewSub | null; agent: React.ReactNode }) {
  const models = useAgent(r.agent).models;
  const caps = capsOf(r);
  if (!caps || r.cloud || r.rt?.kind === "cloud" || r.mine === false) return agent && <Chips>{agent}</Chips>;
  const here = switchesHere(r);
  const beside = sideOk(r);
  const list = (caps.models && (!drivenBy(r) || !!r.rt?.models || beside) && models?.list) || [];
  const ran = ranOn(r, list);
  // What the thread runs on, or will from its next turn; and what's shown, the subthread's while one's picked.
  const own = (!fresh && r.model_pick) || ran;
  const modelNow = fresh?.model || own;
  const { efforts, effort: def } = effortsOf(models, modelNow || models?.default);
  const ownEffort = (!fresh && r.effort_pick) || r.effort || "";
  const effortNow = fresh?.effort || (fresh?.model ? "" : ownEffort) || def || "";
  const modes = modesOf(r);
  const modeNow = (fresh?.mode as Mode) || (!fresh && r.mode_pick) || r.mode || null;
  const now = caps.switchesMode === "now";
  const later = { hint: "Takes over from the next turn." };
  const held = modeWaits(r);
  const set = (p: Partial<NewSub>) => fresh && setFresh(s.id, { ...fresh, ...p });
  const named = (m: string) => modelName(r.agent, m);
  const shown = modelNow ? named(modelNow) : r.model ? named(r.model) : "Default";

  const pickModel = (v: string) => {
    if (!beside) return switchTo(r, "model", v);
    if (v === own) return fresh?.by === "model" ? setFresh(s.id, null) : set({ model: "", effort: "" });
    // The thread's effort, where the model has it: only the model was picked.
    const has = effortsOf(models, v).efforts;
    const effort = [fresh?.effort, ownEffort].find((e) => e && has.includes(e)) || "";
    setFresh(s.id, { agent: r.agent, from: r.id, by: "model", mode: "", ...fresh, model: v, effort });
  };
  const modelRows: MenuRow[] = beside
    ? [...(own ? [] : [{ value: "", text: r.model ? named(r.model) : "Default", on: !fresh?.model }]), ...list.map((x) => ({ value: x.id, text: x.name, note: x.id === own && fresh?.model ? "now" : "", on: x.id === modelNow }))]
    : [...(ran ? [] : [{ value: "", text: r.model ? named(r.model) : "Default", on: !r.model_pick }]), ...list.map((x) => ({ value: x.id === ran ? "" : x.id, text: x.name, note: x.id === ran && r.model_pick ? "now" : "", on: x.id === modelNow })), later];
  const modelChip = list.length > 0 && (here || beside) && <MenuPick key="model" id={`thread:${r.id}:model`} label="Model" face={modelFace(shown)} rows={modelRows} set={!!(fresh ? fresh.model : r.model_pick)} onPick={pickModel} />;

  if (!here && !fresh) {
    // What it runs, as far as agentbook knows, and where it's switched.
    const where = typedIn(r);
    const still = (icon: "chip" | "gauge" | "hand", text: React.ReactNode) => (
      <span className="opt opt--static" key={icon} title={`Open in ${where}: switch there`}>
        <Icon name={icon} />
        <span className="opt-v">{text}</span>
      </span>
    );
    const parts = [modelChip || (r.model && still("chip", named(r.model))), r.effort && still("gauge", effortName(r.effort).toLowerCase()), r.mode && still("hand", modeShown(r.mode))].filter(Boolean);
    if (!parts.length) return agent && <Chips>{agent}</Chips>;
    return (
      <div className="cmt-opts launch-opts is-static" role="group" aria-label="Agent and model">
        {agent}
        {parts}
        <span className="opts-note">
          Open in {where === "the terminal" ? "a terminal" : where}
          {takesOver(r) && (
            <>
              {" · "}
              <SureButton className="link-btn" ask="End in Desktop?" title="Ends the session in Desktop. Your next message resumes the thread here." run={() => post(`/api/sessions/${encodeURIComponent(r.id)}/takeover`)}>
                Take over
              </SureButton>
            </>
          )}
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
    const rows: MenuRow[] = [...modes.map((x) => ({ value: x, text: MODE_ROWS[x].text, note: !fresh && x === r.mode && r.mode_pick ? `now · ${MODE_ROWS[x].note}` : MODE_ROWS[x].note, on: x === modeNow })), ...(fresh ? [] : [now ? { hint: caps.fullApart ? "Switches now. Full access switches after this turn." : "Switches now." } : later])];
    chips.push(<MenuPick key="mode" id={`thread:${r.id}:mode`} label="Mode" cls={modeNow === "full" ? "pk--full" : ""} face={modeFace(modeNow)} rows={rows} set={!!(fresh ? fresh.mode : r.mode_pick)} onPick={(v) => (fresh ? set({ mode: v }) : switchTo(r, "mode", v))} />);
  }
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
              if ((await switchTo(r, "model", fresh.model)).ok) setFresh(s.id, null);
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
