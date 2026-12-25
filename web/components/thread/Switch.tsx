// Under a thread's reply box: who what you write goes to, and what they run on, as the composer's chip says it for a new
// thread, with the same panel. Its Agent list has who's in the conversation first (callPeople): picking one writes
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
import { agentMachine, groupAgents } from "../../lib/agent-groups.ts";
import { takesWords } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { agentOf, threadRow, useAgent, useApp, useThreadRow } from "../../lib/store.ts";
import type { Thread } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { getCompose } from "../bar/compose.ts";
import { composeAgents, launchEffort, launchMode, launchModel } from "../bar/compose-state.ts";
import { accessSetting, ChipRow, effortSetting } from "../bar/SettingsChip.tsx";
import { SureButton } from "../people/Settings.tsx";
import type { MenuRow } from "../MenuPick.tsx";
import { sideOk } from "./Bubble.tsx";
import { callPeople, callReads, clearReplyTo, freshOf, guestKind, guestParent, guestsOn, guestWords, hasReplyPicker, presetPicks, presetSub, replyPeople, replyPerson, setFresh, setReplyTo, useReplyTo } from "./guest-rows.ts";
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

// The agents a subthread can start with from a thread's box: yours that take guests, this machine's first, and the
// thread's own where it can go on in a side thread. A guest in a thread of a person's own starts only the latter.
function startsWith(s: Thread) {
  const talk = !!guestParent(s)?.talk;
  const all = composeAgents().filter((a) => (a.id === s.agent && sideOk(s)) || (!talk && guestKind(a.kind)));
  return groupAgents(all, agentMachine(agentOf(s.agent) as Parameters<typeof agentMachine>[0])).flatMap((g) => g.agents);
}
// The threads a menu lists before you type: a long-lived thread can have started dozens.
const SHOWN = 6;

// Who the box writes to, and the setting that picks another, where there's more than one to pick.
function whoOf(s: Thread, fresh: NewSub | null): RunWho {
  const people = callPeople(s);
  const at = fresh ? null : replyPerson(s);
  const agents = startsWith(s);
  const presets = presetPicks(s);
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
  const who = { agent: fresh ? fresh.agent : at ? at.agent : people.length ? "" : s.agent, name: fresh ? fresh.preset || agentOf(fresh.agent).name : at?.name || (people.length ? "Choose agent" : agentOf(s.agent).name) };
  if (people.length + agents.length + presets.length < 2 || !(takesWords(s) || fresh || hasReplyPicker(s))) return who;
  return {
    ...who,
    setting: {
      key: "agent",
      label: "Agent",
      rows: [...(here.length ? [{ divider: "In this thread" }] : []), ...here, ...(more ? [{ hint: `${more} more: type to find one` }] : []), ...(saved.length ? [{ divider: "Presets" }, ...saved] : []), ...(rest.length ? [{ divider: "New subthread" }, ...rest] : [])],
      find: more > 0,
      menuClass: "ps-menu",
      onPick: pick,
      face: (
        <>
          {who.agent && <Avatar agent={who.agent} size="av--xs" />}
          <span className="opt-v">{who.name}</span>
          {fresh && <small>new subthread</small>}
        </>
      ),
    },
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
      <RunChip id={`thread:${s.id}`} run={run} />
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
