// The feed composer's presets (plugin/shared/presets.ts): under its box one button, the preset in use (its bird) with
// what it sets in a line underneath, which opens your presets, last used first; and beside it Custom, which opens each
// setting on a row of its own, with Save as preset at its foot. Agents that start the same way every time (an OpenClaw
// agent: its folder and model are OpenClaw's) are presets under their own names, and so is a thread of your own.
// Kept with your account (/api/me/presets), so your phone and your Mac have the same ones. Composer.tsx draws them.
import { useCallback, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { effortsOf } from "../../../plugin/shared/api.ts";
import { BIRDS } from "../../../plugin/shared/ids.ts";
import { agentPresetKey, presetBird, YOU_PRESET } from "../../../plugin/shared/presets.ts";
import { isRuntimeId, RUNTIMES } from "../../../plugin/shared/runtimes.ts";
import { agentWhere, workspaces } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { ago } from "../../lib/format.ts";
import { useDismiss } from "../../lib/hooks.ts";
import { agentOf, getApp, setApp, useApp } from "../../lib/store.ts";
import type { AgentSeen } from "../../lib/types.ts";
import type { Preset } from "../../../plugin/shared/types.ts";
import { AgentFace, YouAvatar } from "../Avatar.tsx";
import { groupById } from "../groups/groups.ts";
import { Icon } from "../Icon.tsx";
import { pageById } from "../pages/pages.ts";
import { setCompose, setComposeMode } from "./compose.ts";
import { effortName, launchEffort, launchMode, launchModel, modelName, visToSend } from "./compose-state.ts";

// What a preset sets, without its name and when it was made: the composer's picks as it keeps them.
export type PresetPicks = Omit<Preset, "bird" | "made">;
// A row of the presets: one you saved (`preset`), an agent that starts the same way every time (`agent`), or a
// thread of your own. `key`: what `used` keys it by.
export interface PresetItem {
  key: string;
  kind: "saved" | "agent" | "you";
  name: string;
  agent: string | null;
  preset?: Preset;
  used: string;
}

const NONE: { list: Preset[]; used: Record<string, string> } = { list: [], used: {} };
export const usePresets = () => useApp((s) => s.auth.presets) || NONE;
export const getPresets = () => getApp().auth.presets || NONE;

async function send(body: object) {
  const r = await post<{ presets: typeof NONE; saved?: string }>("/api/me/presets", body, { quiet: true });
  if (r.ok && r.data.presets) setApp({ auth: { ...getApp().auth, presets: r.data.presets } });
  return r;
}
// Save one (one the same as it is kept instead), take one out, or say a thread started from one.
export const savePreset = (bird: string, picks: PresetPicks) => send({ save: { bird, ...picks } });
export const removePreset = (bird: string) => send({ remove: bird });
export const presetUsed = (key: string) => send({ used: key });

// A preset picked: the composer's picks become its own. An agent that starts the same way every time goes on your
// feed, as its agent's own setting has it; a thread of yours is You.
export function applyPreset(x: PresetItem) {
  if (x.kind === "you") return setCompose({ agentPick: "~you" });
  if (x.kind === "agent") {
    const id = x.agent;
    setCompose((s) => ({ agentPick: id, pagePick: "", visPick: { ...s.visPick, [id]: "" } }));
    return setComposeMode(id, "");
  }
  const p = x.preset;
  const machine = agentOf(p.agent).machine || getApp().data?.machine;
  const root = p.ws ? workspaces().find((w) => w.id === p.ws)?.checkouts.find((c) => c.machine === machine)?.root : null;
  setCompose((s) => ({
    agentPick: p.agent,
    wsPick: p.ws || "",
    pagePick: p.where || "",
    modelPick: { ...s.modelPick, [p.agent]: p.model || "" },
    effortPick: { ...s.effortPick, [p.agent]: p.effort || "" },
    visPick: { ...s.visPick, [p.agent]: p.vis || "" },
    ...(root ? { branchPick: { ...s.branchPick, [root]: p.branch || "" } } : {}),
  }));
  setComposeMode(p.agent, p.mode || "");
}

// A preset as the composer would have it once picked: a model, effort, mode or who sees it that is its agent's default
// now reads "" (the composer keeps a default that way), so one saved naming Opus still is the one in use while Opus is
// the default; and a branch only where there's one to pick (its workspace checked out on the agent's machine, not a
// clone).
export function presetAsPicked(p: Preset): PresetPicks {
  const a = agentOf(p.agent);
  const model = launchModel(p.agent, { [p.agent]: p.model || "" });
  const effort = launchEffort(p.agent, { [p.agent]: p.model || "" }, { [p.agent]: p.effort || "" });
  const mode = launchMode(p.agent, { [p.agent]: p.mode || "" });
  const machine = a.machine || getApp().data?.machine;
  const checkout = p.ws && a.folders !== false ? workspaces().find((w) => w.id === p.ws)?.checkouts.find((c) => c.machine === machine) : null;
  return { ...p, model: model?.pick || "", effort: effort?.pick || "", mode: mode && mode.pick !== mode.def ? mode.pick : "", branch: checkout ? p.branch || "" : "", vis: visToSend(p.agent, p.vis || "") || "" };
}

// An agent that starts the same way every time: one with neither a folder nor a repo to pick (an OpenClaw agent).
export const fixedAgent = (a: Pick<AgentSeen, "folders" | "repos"> | null | undefined) => !!a && a.folders === false && !a.repos;
// The bird a preset saved from Custom gets: one no preset has, the same one until it's saved.
export const nextBird = (list: Pick<Preset, "bird">[]) => presetBird(list, [], (list.length * 37 + 11) % BIRDS.length);

// Your presets, last used first, of the agents a thread can start with here (`agents`): the ones you saved, the agents
// that start the same way every time, and (`you`) a thread of your own. Those never used go last, in their order.
export function presetItems(presets: typeof NONE, agents: (AgentSeen & { id?: string; name?: string })[], you: boolean): PresetItem[] {
  const here = new Set(agents.map((a) => a.id));
  const items: PresetItem[] = [
    ...[...presets.list].reverse().filter((p) => here.has(p.agent)).map((p): PresetItem => ({ key: p.bird, kind: "saved", name: p.bird, agent: p.agent, preset: p, used: presets.used[p.bird] || p.made || "" })),
    ...agents.filter(fixedAgent).map((a): PresetItem => ({ key: agentPresetKey(a.id), kind: "agent", name: a.name, agent: a.id, used: presets.used[agentPresetKey(a.id)] || "" })),
    ...(you ? [{ key: YOU_PRESET, kind: "you" as const, name: "You", agent: null, used: presets.used[YOU_PRESET] || "" }] : []),
  ];
  return items.map((x, i) => ({ x, i })).sort((a, b) => b.x.used.localeCompare(a.x.used) || a.i - b.i).map(({ x }) => x);
}

// The words for what it sets, its agent and machine first, short: "Claude @ orchard · Opus high · Auto · platform /
// new worktree · Feed". Full access in amber (`amber`), so a risky preset never hides.
export function picksWords(p: PresetPicks, amber = true): ReactNode[] {
  if (p.agent === YOU_PRESET) return ["No agent: the ones you @ join it", whereWords(p.where)];
  const a = agentOf(p.agent);
  const bits = settingsWords(p, amber);
  if (fixedAgent(a)) return [...bits, whereWords(p.where)];
  const w = p.ws ? workspaces().find((x) => x.id === p.ws) : null;
  if (w) {
    const here = w.checkouts.find((c) => c.machine === (a.machine || getApp().data?.machine));
    const branch = p.branch === "tree" ? "new worktree" : p.branch?.startsWith("in:") ? p.branch.slice(3) : here?.branch || "";
    bits.push(branch ? `${w.name} / ${branch}` : w.name);
  }
  bits.push(whereWords(p.where));
  return bits;
}
// Its agent and machine, then how it runs (model and effort, mode): what a preset sets wherever it starts, as the @ list
// in a thread's box says it (where it works is the thread's). One that starts the same way every time: its own setup.
export function settingsWords(p: Pick<PresetPicks, "agent" | "model" | "effort" | "mode">, amber = false): ReactNode[] {
  const a = agentOf(p.agent);
  const at = `${a.name} @ ${agentWhere(p.agent).machine}`;
  if (fixedAgent(a)) return [`${isRuntimeId(a.runtime || a.kind) ? RUNTIMES[a.runtime || a.kind].name : a.kind} @ ${agentWhere(p.agent).machine} · its own setup`];
  const bits: ReactNode[] = [at];
  const m = a.models;
  if (m?.list?.length) {
    const id = p.model || m.default || "";
    const effort = p.effort || effortsOf(m, id).effort;
    bits.push([id ? modelName(p.agent, id) : "Default model", effort ? effortName(effort).toLowerCase() : ""].filter(Boolean).join(" "));
  }
  const mode = launchMode(p.agent, { [p.agent]: p.mode || "" });
  if (mode) bits.push(mode.full ? (amber ? <b className="ps-amber" key="full">Full access</b> : "Full access") : mode.shown);
  return bits;
}
function whereWords(where: string | undefined): string {
  if (!where) return "Feed";
  if (where.startsWith("group:")) {
    const g = groupById(where.slice(6));
    return g ? `${g.emoji ? `${g.emoji} ` : ""}${g.name}` : "a group";
  }
  const p = pageById(where);
  return p ? `${p.emoji ? `${p.emoji} ` : ""}${p.title}` : "a page";
}
// The words joined with " · ", as one line.
export const joined = (bits: ReactNode[]): ReactNode[] => bits.flatMap((b, i) => (i ? [" · ", b] : [b]));

// An agent's face with the dot in its corner: green while it's online, grey while its machine is off (its tooltip says
// what happens then). A thread of your own has no agent, so no dot.
export const PresetFace = ({ agent, size = "av--xs" }: { agent: string | null; size?: string }) => (agent ? <AgentFace agent={agent} size={size} /> : <YouAvatar size={size} />);
const FullMark = () => (
  <span className="ps-full" title="Full access: never asks">
    <Icon name="hand" />
  </span>
);

// The one preset button: the preset in use (its bird, or "Custom" when what's picked isn't one), and what it sets
// underneath; it opens your presets.
export function PresetPicker({ shown, items, inUse, sheet = false, onPick }: { shown: { name: string; tag?: string; agent: string | null; words: ReactNode[]; title: string }; items: PresetItem[]; inUse: string | null; sheet?: boolean; onPick: (item: PresetItem) => void }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss<HTMLSpanElement>(open, close);
  return (
    <span className="pk psb-pk" ref={ref}>
      <button ref={opener} className={`psb${open ? " is-open" : ""}`} type="button" aria-haspopup="menu" aria-expanded={open} title={shown.title} data-preset="" onMouseDown={sheet ? (e) => e.preventDefault() : undefined} onClick={() => setOpen(!open)}>
        <PresetFace agent={shown.agent} size="av--sm" />
        <span className="psb-t">
          <span className="psb-nm">
            {shown.name}
            {shown.tag ? <span className="psb-tag">{shown.tag}</span> : null}
          </span>
          <span className="psb-sub">{joined(shown.words)}</span>
        </span>
        <Icon name="down" className="caret" />
      </button>
      {open ? (
        <PresetList
          items={items}
          inUse={inUse}
          sheet={sheet}
          onPick={(x) => {
            setOpen(false);
            onPick(x);
          }}
          onClose={() => {
            setOpen(false);
            opener.current?.focus();
          }}
        />
      ) : null}
    </span>
  );
}

// Your presets, last used first: each one's face, name, what it sets and when you last started a thread with it. One
// you saved can be taken out (× on hover); the others are always there.
function PresetList({ items, inUse, sheet, onPick, onClose }: { items: PresetItem[]; inUse: string | null; sheet: boolean; onPick: (item: PresetItem) => void; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return onClose();
    }
    if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
    const list = [...(menu.current?.querySelectorAll<HTMLElement>(".psl") || [])];
    if (!list.length) return;
    e.preventDefault();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const down = e.key === "ArrowDown";
    list[i < 0 ? (down ? 0 : list.length - 1) : (i + (down ? 1 : -1) + list.length) % list.length].focus();
  };
  return (
    <div ref={menu} className={`fb-menu pk-menu psl-menu${sheet ? " psl-menu--sheet" : ""}`} role="menu" aria-label="Presets" onKeyDown={keys} onMouseDown={sheet ? (e) => e.preventDefault() : undefined}>
      <div className="psl-head">
        <b>Presets</b>
        <span className="muted">last used first</span>
      </div>
      <div className="fb-list">
        {items.map((x) => {
          const picks: PresetPicks = x.preset || { agent: x.agent || YOU_PRESET };
          const on = x.key === inUse;
          return (
            <button key={x.key} className={`fb-row psl${on ? " is-on" : ""}`} type="button" role="menuitemradio" aria-checked={on} data-preset-key={x.key} onClick={() => onPick(x)}>
              <PresetFace agent={x.agent} />
              <span className="psl-t">
                <span className="psl-nm">
                  {x.name}
                  {x.preset?.mode === "full" ? <FullMark /> : null}
                </span>
                <span className="psl-spec">{joined(picksWords(picks, false))}</span>
              </span>
              <span className="psl-r">
                {x.used ? <span className="psl-at">{ago(x.used)}</span> : null}
                {x.kind === "saved" ? (
                  <span
                    className="icon-btn psl-x"
                    role="button"
                    tabIndex={-1}
                    title={`Remove ${x.name} from your presets`}
                    aria-label={`Remove ${x.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void removePreset(x.key);
                    }}
                  >
                    <Icon name="x" />
                  </span>
                ) : null}
              </span>
              <span className="fb-on">{on ? <Icon name="check" /> : null}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Custom: each setting on a row of its own (`rows`, today's menus, Composer.tsx's), and at its foot Save as preset.
// Ringed while what's picked isn't one of your presets (`on`).
export function CustomPicker({ on, rows, save, bird, saved, sheet = false, onSave }: { on: boolean; rows: ReactNode; save: boolean; bird: string; saved: string | null; sheet?: boolean; onSave: (save: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss<HTMLSpanElement>(open, close);
  const hint = saved ? `It's in your presets as ${saved}` : save ? `It goes in your presets as ${bird} when the thread starts` : "Keep these settings in your presets";
  return (
    <span className="pk psc-pk" ref={ref}>
      <button className={`psc${on ? " is-on" : ""}${open ? " is-open" : ""}`} type="button" aria-haspopup="dialog" aria-expanded={open} title="Pick each setting yourself" data-custom="" onMouseDown={sheet ? (e) => e.preventDefault() : undefined} onClick={() => setOpen(!open)}>
        <Icon name="gear" />
        <span>Custom</span>
        <Icon name="down" className="caret" />
      </button>
      {open ? (
        <div
          className={`fb-menu pk-menu cs-menu${sheet ? " cs-menu--sheet" : ""}`}
          role="dialog"
          aria-label="Custom settings"
          onKeyDown={(e) => {
            if (e.key !== "Escape" || e.defaultPrevented) return;
            e.stopPropagation();
            setOpen(false);
          }}
        >
          <div className="cs-head">
            <b>Custom</b>
            <span className="muted">pick each setting</span>
            {sheet ? (
              <button className="icon-btn cs-done" type="button" aria-label="Done" title="Done" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(false)}>
                <Icon name="check" />
              </button>
            ) : null}
          </div>
          {rows}
          <label className={`cs-save${saved ? " is-off" : ""}`} onMouseDown={sheet ? (e) => e.preventDefault() : undefined}>
            <input type="checkbox" checked={!saved && save} disabled={!!saved} onChange={(e) => onSave(e.target.checked)} data-save-preset="" />
            <span className="cs-box" aria-hidden="true">
              {!saved && save ? <Icon name="check" /> : null}
            </span>
            <span className="cs-save-t">
              <b>Save as preset</b>
              <span className="muted">{hint}</span>
            </span>
          </label>
        </div>
      ) : null}
    </span>
  );
}

// A row of Custom's: its word, and the menu that picks it.
// Ringed (`changed`) when it isn't what the preset Custom started from has.
export const CustomRow = ({ label, changed = false, children }: { label: string; changed?: boolean; children: ReactNode }) => (
  <div className={`cs-row${changed ? " is-changed" : ""}`} title={changed ? "Changed from the preset" : undefined}>
    <span className="cs-k">{label}</span>
    {children}
  </div>
);
