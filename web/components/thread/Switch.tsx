// Under a thread's reply box: who what you write goes to, and what they run on, as the composer's chip says it for a new
// thread, with the same panel: your presets on top (presetList) and the same Agent list (agentSetting), with who's in the
// conversation first (callPeople). Picking one of those writes to their thread; a preset, or another agent, makes the box
// start a subthread with it (NewSub). So does another model, where the thread can go on in a side thread (sideOk): on that
// model, with the thread left as it is, or the thread switched to it instead, a click away.
// An effort or a mode, and a model where there's no side thread to be had, is the thread's own. A pick takes over from
// its next turn (Codex's next turn, a Claude Code session's next wake), or at once where its runtime switches a live
// session's mode (Antigravity's, DeepSeek's), but for a move into Full access or out of it where that runs apart
// (caps.fullApart), which waits for a running turn; until then its chip says so, with Undo. One open in a terminal shows
// what it runs and where to switch it, and one open in Claude Desktop can be taken over from there.
// ReplyBox draws them, so they're wherever a thread is written to.
import { useShallow } from "zustand/react/shallow";
import { agentMachine } from "../../lib/agent-groups.ts";
import { takesWords, threadName } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { agentOf, threadRow, useAgent, useApp, useThreadRow } from "../../lib/store.ts";
import type { Thread } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { getCompose } from "../bar/compose.ts";
import { composeAgents, launchEffort, launchMode, launchModel } from "../bar/compose-state.ts";
import { presetList } from "../bar/presets.tsx";
import { accessSetting, agentSetting, ChipRow, effortSetting } from "../bar/SettingsChip.tsx";
import { SureButton } from "../people/Settings.tsx";
import type { MenuRow } from "../MenuPick.tsx";
import { sideOk } from "./Bubble.tsx";
import { callPeople, callReads, clearReplyTo, freshOf, guestKind, guestParent, guestsOn, guestWords, hasReplyPicker, presetOf, presetPicks, presetSub, replyPeople, replyPerson, setFresh, setReplyTo, subName, useReplyTo } from "./guest-rows.ts";
import type { NewSub } from "./guest-rows.ts";
import { capsOf } from "./switches.ts";
import { useSideRead } from "./side-read.ts";
import { RunChip, threadRun } from "./ThreadChips.tsx";
import type { Run, RunWho } from "./ThreadChips.tsx";

// Whether it can be taken over from Claude Desktop, which ends it there so agentbook resumes it: between its turns.
const takesOver = (s: Thread) => s.app === "desktop" && !!capsOf(s)?.resumes && !!s.session_id && s.rt?.kind === "interactive" && !s.busy;

const TakeOver = ({ r }: { r: Thread }) => (
  <SureButton className="link-btn" ask="End in Desktop?" title="Ends the session in Desktop. Your next message resumes the thread here." run={() => post(`/api/sessions/${encodeURIComponent(r.id)}/takeover`)}>
    Take over
  </SureButton>
);

/* ---------- who it goes to ---------- */

// The agents a subthread can start with from a thread's box: yours that take guests, and the thread's own where it can go
// on in a side thread. A guest in a thread of a person's own starts only the latter.
function startsWith(s: Thread) {
  const talk = !!guestParent(s)?.talk;
  return composeAgents().filter((a) => (a.id === s.agent && sideOk(s)) || (!talk && guestKind(a.kind)));
}
// The threads a menu lists before you type: a long-lived thread can have started dozens.
const SHOWN = 6;

// Who the box writes to, and the setting that picks another and the presets, where there's more than one to pick.
function whoOf(s: Thread, fresh: NewSub | null): RunWho {
  const people = callPeople(s);
  const at = fresh ? null : replyPerson(s);
  const agents = startsWith(s);
  const presets = presetPicks(s);
  const from = presetOf(fresh);
  const words = (id: string) => {
    const t = id === s.id ? s : threadRow(id) || guestsOn(s).find((g) => g.id === id);
    return t?.title || (t && guestWords(t)) || "";
  };
  const here: MenuRow[] = people.map((p, i) => ({ value: `to:${p.id}`, text: p.name, find: p.name, sub: words(p.id), face: <Avatar agent={p.agent} size="av--xs" on={p.effective === "working" ? "active" : false} />, on: at?.id === p.id, later: i >= SHOWN && at?.id !== p.id }));
  const more = here.filter((r) => r.later).length;
  const pick = (v: string) => {
    const id = v.slice(v.indexOf(":") + 1);
    // Alone with its agent, there's nobody to tell apart: the box is as it was.
    if (v.startsWith("to:")) return id === s.id && replyPeople(s).length < 2 ? clearReplyTo(s.id) : setReplyTo(s.id, id);
    if (id === s.agent && sideOk(s)) return setFresh(s.id, { agent: id, from: s.id, by: "agent", model: "", effort: "", mode: "" });
    // Another agent: on what the composer last started one with.
    const c = getCompose();
    setFresh(s.id, { agent: id, from: null, by: "agent", model: launchModel(id, c.modelPick)?.pick || "", effort: launchEffort(id, c.modelPick, c.effortPick)?.pick || "", mode: launchMode(id, c.modePick)?.pick || "" });
  };
  const who = { agent: fresh ? fresh.agent : at ? at.agent : people.length ? "" : s.agent, name: fresh ? subName(fresh) : at?.name || (people.length ? "Choose agent" : threadName(s)) };
  if (people.length + agents.length + presets.list.length < 2 || !(takesWords(s) || fresh || hasReplyPicker(s))) return who;
  return {
    ...who,
    setting: agentSetting({
      // From a preset, the chip has the preset's name and this its agent's, as the preset is ticked over it.
      says: fresh ? { agent: fresh.agent, name: agentOf(fresh.agent).name } : who,
      note: fresh ? "new subthread" : "",
      first: [...(here.length ? [{ divider: "In this thread" }] : []), ...here, ...(more ? [{ hint: `${more} more: type to find one` }] : [])],
      agents,
      here: agentMachine(agentOf(s.agent)),
      over: (machine) => (machine ? `New subthread on ${machine}` : "New subthread in the cloud"),
      value: (id) => `new:${id}`,
      // Not while a preset's picked: picking its agent here is how to start one without the preset.
      on: (id) => fresh?.by === "agent" && !from && fresh.agent === id,
      find: more > 0,
      onPick: pick,
    }),
    presets: presetList({ ...presets, on: from, onPick: (p) => setFresh(s.id, presetSub(p)) }),
  };
}

export function SwitchChips({ s, reading = false }: { s: Thread; reading?: boolean }) {
  // What the menus read of the page, item by item, not every update of the rows.
  useApp(useShallow((st) => callReads(s, st)));
  useReplyTo((st) => st.fresh[s.id]);
  const to = useReplyTo((st) => st.to[s.id]);
  const fresh = freshOf(s);
  // Whose settings they are: the thread a subthread goes on from, else who it goes to.
  const id = fresh?.from || to || s.id;
  const row = useThreadRow(id === s.id ? null : id);
  const rec = useSideRead(row || null)?.rec;
  const r = id === s.id ? s : ({ ...rec, ...row } as Thread);
  const models = useAgent(r.agent || s.agent).models;
  if (s.mine === false) return null;
  const who = whoOf(s, fresh);
  const run =
    fresh && !fresh.from
      ? newRun(s, fresh, who)
      : (id === s.id ? reading : !rec)
        ? { says: { agent: who.agent, name: who.name }, settings: who.setting ? [who.setting] : [] }
        : threadRun({ r, models, who, fresh, setFresh: (f) => setFresh(s.id, f), beside: sideOk(r), takeOver: takesOver(r) && <TakeOver r={r} /> });
  // Nothing to pick, and no more to say than the thread does itself.
  if (!run.settings.length && !run.note) return null;
  return (
    <ChipRow cls="cmt-opts" label="Agent and model">
      <RunChip id={`thread:${s.id}`} run={run} presets={who.presets} />
    </ChipRow>
  );
}

// A subthread with another agent, or from a preset: what it starts on, as the composer says it, kept for this box alone.
function newRun(s: Thread, fresh: NewSub, who: RunWho): Run {
  const a = fresh.agent;
  const set = (p: Partial<NewSub>) => setFresh(s.id, { ...fresh, ...p });
  const model = launchModel(a, { [a]: fresh.model });
  const effort = launchEffort(a, { [a]: fresh.model }, { [a]: fresh.effort });
  const mode = launchMode(a, { [a]: fresh.mode });
  return {
    says: { agent: who.agent, name: who.name, model: model?.shown, effort: effort?.pick ? { id: effort.pick, levels: effort.levels, at: effort.at } : null, mode: mode?.pick },
    settings: [
      who.setting,
      model && { key: "model", label: "Model", rows: model.rows, onPick: (v: string) => set({ model: v, effort: "" }), face: <span className="opt-v">{model.shown}</span> },
      effort && effortSetting(effort.rows, (v) => set({ effort: v })),
      mode && accessSetting(mode.rows, (v) => set({ mode: v })),
    ].filter(Boolean),
  };
}
