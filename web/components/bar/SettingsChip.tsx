// How a thread runs, in one chip: its agent, model, effort and access, each said there with what's picked, and set in
// the one panel the chip opens. The composer's row (launch-opts.tsx), a reply box's (../thread/ThreadChips.tsx), the
// boxes a task is written in (../tasks/picks.tsx) and the one in Chrome's side panel all start with it. A setting with a
// few values is a switch in the panel, one with a list opens over it and comes back. Your presets are in the Agent list,
// over the agents (agentSetting).
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { ADMIN } from "../../../plugin/shared/admin.ts";
import { agentMachine, groupAgents } from "../../lib/agent-groups.ts";
import { agentName } from "../../lib/agents.ts";
import { agentOf } from "../../lib/store.ts";
import type { AgentRow } from "../../lib/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";
import { MenuPick, PkMenu, PkRow, replacePk, useOverKeyboard } from "../MenuPick.tsx";
import type { MenuPickProps, MenuRow } from "../MenuPick.tsx";
import { effortName } from "./compose-state.ts";

export interface Setting {
  key: string;
  label: string;
  rows: MenuRow[];
  onPick: (value: string) => void;
  // A list's: what's picked, on its line in the panel.
  face?: ReactNode;
  // Its rows side by side, each by `short` where that has a word for it, rather than a list.
  seg?: boolean;
  short?: Record<string, string>;
  // Said under it while it's so (what Admin runs).
  note?: string;
  // Its list's find box and look (MenuPick's).
  find?: boolean;
  what?: string;
  menuClass?: string;
  // Its rows' × and pencil (MenuPick's), and whether picking one of them leaves nothing to set, which shuts the panel: a
  // preset sets the rest too, and You have no model.
  onRemove?: MenuPickProps["onRemove"];
  onRename?: MenuPickProps["onRename"];
  shuts?: (value: string) => boolean;
}
// Your presets as the Agent list has them (presets.tsx's presetList). `has`: whether a row's value is one of them.
export interface PresetList {
  rows: MenuRow[];
  has: (value: string) => boolean;
  onPick: (value: string) => void;
  onRemove: (value: string) => void;
  onRename: (value: string, name: string) => Promise<string | null>;
}

/* ---------- what the chip says ---------- */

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

// Access as an icon: none on Auto, as effort has no bars on its default. Full and Admin, which never ask, in amber.
const ACCESS: Record<string, { icon: IconName; text: string }> = {
  plan: { icon: "eye", text: "Plan" },
  ask: { icon: "hand", text: "Ask" },
  full: { icon: "unlock", text: "Full access" },
  [ADMIN]: { icon: "key", text: "Admin" },
};
const risky = (mode?: string | null) => mode === "full" || mode === ADMIN;

export interface RunSays {
  // Null for a thread of your own; "" for no picture, or `icon` in its place (Any agent). `person`: someone a task is for
  // instead, by username.
  agent: string | null;
  person?: string;
  icon?: IconName;
  name: string;
  model?: string;
  effort?: { id: string; levels: number; at: number } | null;
  mode?: string | null;
}
const Face = ({ agent, person, icon }: Pick<RunSays, "agent" | "person" | "icon">) =>
  person ? <PersonAvatar who={person} size="av--xs" /> : agent === null ? <YouAvatar size="av--xs" /> : agent ? <Avatar agent={agent} size="av--xs" /> : icon ? <Icon name={icon} /> : null;
export const RunFace = ({ agent, person, icon, name, model, effort, mode }: RunSays) => (
  <>
    <Face agent={agent} person={person} icon={icon} />
    <span className="opt-v opt-v--strong">{name}</span>
    {model && <span className="opt-v opt-model">{model}</span>}
    {effort && effort.at >= 0 && <EffortMeter levels={effort.levels} at={effort.at} />}
    {mode && ACCESS[mode] && (
      <span className={`opt-acc${risky(mode) ? " opt-acc--risk" : ""}`} data-access={mode}>
        <Icon name={ACCESS[mode].icon} />
      </span>
    )}
  </>
);
// The same in words, for its tooltip and a screen reader: "Claude @ orchard, Opus, High effort, Full access".
export const runWords = ({ name, model, effort, mode }: RunSays, full = name) => [full, model, effort && effort.at >= 0 && `${effortName(effort.id)} effort`, mode && ACCESS[mode]?.text].filter(Boolean).join(", ");

/* ---------- the settings every thread has ---------- */

// Who a box starts a thread with, or writes to, or a task is for. The list is the same in each: `first` (who's in the
// thread, Any agent and the people a task can be for), your `presets`, then `agents` under their machines' names, those on
// `here` first, and `last` (You). One row is ticked: a preset's agent isn't while the preset is.
// `label`: what the panel calls it. `over`: what's over a machine's agents instead of its name. `value`: what picking one
// of them is heard as. `says`: who's picked, as the chip has them, with `note` beside the name. `shuts`: Setting's, for
// what isn't a preset.
export function agentSetting({ says, label = "Agent", note, first = [], last = [], presets, agents, here, over, value = (id) => id, on, find, shuts, onPick }: { says: Pick<RunSays, "agent" | "person" | "icon" | "name">; label?: string; note?: string; first?: MenuRow[]; last?: MenuRow[]; presets?: PresetList; agents: AgentRow[]; here?: string | null; over?: (machine: string | null) => string; value?: (id: string) => string; on: (id: string) => boolean; find?: boolean; shuts?: (value: string) => boolean; onPick: (value: string) => void }): Setting {
  const groups = groupAgents(agents, here);
  const machine = says.agent ? agentMachine(agentOf(says.agent)) : null;
  const saved = presets?.rows.length ? presets : null;
  const preset = saved?.rows.find((r) => r.on);
  const at = machine && `@ ${machine}`;
  const beside = [preset ? [says.name, at].filter(Boolean).join(" ") : at, note].filter(Boolean).join(" · ");
  return {
    key: "agent",
    label,
    what: saved ? "agent or preset" : "agent",
    menuClass: "who-list",
    find,
    rows: [
      ...first,
      ...(saved ? [{ divider: "Presets" }, ...saved.rows] : []),
      ...groups.flatMap((g): MenuRow[] => [
        ...(over || saved || first.length || last.length || groups.length > 1 ? [{ divider: over ? over(g.machine) : g.machine || "Cloud" }] : []),
        ...g.agents.map((a) => ({ value: value(a.id), text: a.name, face: <Avatar agent={a.id} size="av--xs" />, note: a.offline ? "offline" : a.host && a.host !== a.machine ? a.host : "", title: agentName(a.id), on: !preset && on(a.id) })),
      ]),
      ...(last.length ? [{ divider: "" }, ...last] : []),
    ],
    onPick: (v) => (saved?.has(v) ? saved.onPick(v) : onPick(v)),
    onRemove: saved?.onRemove,
    onRename: saved?.onRename,
    shuts: (v) => !!saved?.has(v) || !!shuts?.(v),
    face: (
      <>
        <Face agent={says.agent} person={says.person} icon={says.icon} />
        {preset ? (
          <span className="run-preset">
            <span className="opt-v">{preset.text}</span>
            <small>{beside}</small>
          </span>
        ) : (
          <>
            <span className="opt-v">{says.name}</span>
            {beside && <small>{beside}</small>}
          </>
        )}
      </>
    ),
  };
}
const rowsOnly = (rows: MenuRow[]) => rows.filter((r) => "value" in r);
export const effortSetting = (rows: MenuRow[], onPick: (v: string) => void): Setting => ({
  key: "effort", label: "Effort", seg: true, rows: rowsOnly(rows), onPick, short: { Minimal: "Min", Medium: "Med", "Extra high": "X-high" },
});
// Admin says what it runs once it's on: it acts on other threads.
export const accessSetting = (rows: MenuRow[], onPick: (v: string) => void): Setting => {
  const admin = rows.find((r) => r.value === ADMIN && r.on)?.note as string | undefined;
  return { key: "mode", label: "Access", seg: true, rows: rowsOnly(rows), onPick, note: admin && `${admin[0].toUpperCase()}${admin.slice(1)}.` };
};

// A setting's values side by side, one of them picked. In the panel, and laid open in a pipeline's editor.
export const Seg = ({ of: s }: { of: Setting }) => (
  <div className="seg" role="radiogroup" aria-label={s.label} data-set={s.key}>
    {s.rows.map((r) => (
      <button key={r.value} type="button" role="radio" aria-checked={!!r.on} aria-label={r.text} className={`${r.on ? "is-on" : ""}${s.key === "mode" && risky(r.value) ? " is-risk" : ""}`} data-pk-value={r.value} title={[r.text, r.note].filter(Boolean).join(": ")} onClick={() => !r.on && s.onPick(r.value || "")}>
        {s.short?.[r.text] || r.text}
      </button>
    ))}
  </div>
);

/* ---------- the chip and its panel ---------- */

// `save`: keeps what's picked as a preset, where there's something to keep. `set` (something's picked where nothing has to
// be), `keepFocus` and `holdsFocus` are MenuPick's.
export function SettingsChip({ id, says, title = says, face, settings, save, set, keepFocus = false, holdsFocus }: { id: string; says: string; title?: string; face: ReactNode; settings: Setting[]; save?: () => void; set?: boolean; keepFocus?: boolean; holdsFocus?: boolean }) {
  // Nothing to set: only what it runs on. One list alone opens at once.
  if (!settings.length) return <span className="opt opt--static" title={title}>{face}</span>;
  const [one] = settings;
  // What Admin runs is in its tooltip too: on the chip it's only a key.
  const note = settings.find((x) => x.note)?.note;
  // (With none of its rows ticked, none is the pick: the first can be picked as any other.)
  if (settings.length === 1 && !save && !one.seg)
    return <MenuPick id={id} label={one.label} says={says} title={title} face={face} rows={one.rows} set={set} none={!one.rows.some((r) => r.on)} find={one.find} what={one.what} menuClass={one.menuClass} keepFocus={keepFocus} holdsFocus={holdsFocus} back onPick={one.onPick} onRemove={one.onRemove} onRename={one.onRename} />;
  return (
    <MenuPick
      id={id}
      label="Settings"
      says={says}
      title={note ? `${title}. ${note}` : title}
      face={face}
      rows={[]}
      set={set}
      keepFocus={keepFocus}
      holdsFocus={holdsFocus}
      onPick={() => {}}
      panel={(close, refocus) => <SettingsPanel settings={settings} save={save} keepFocus={keepFocus} close={close} refocus={refocus} />}
    />
  );
}

function SettingsPanel({ settings, save, keepFocus, close, refocus }: { settings: Setting[]; save?: () => void; keepFocus: boolean; close: (byKey: boolean) => void; refocus: () => void }) {
  // The setting whose list is open over it.
  const [at, setAt] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const from = useRef<string | null>(null);
  // Within the tap, so a list's find box takes the focus there: iOS opens the keyboard only then.
  const go = (to: string | null) => {
    from.current = at;
    flushSync(() => setAt(to));
    if (keepFocus) to === null ? refocus() : !document.activeElement?.matches("[data-pk-q]") && refocus();
  };
  const picked = settings.find((s) => s.key === at);
  // Put at its chip as it opens, as it comes back, and again once it has more or fewer lines.
  const lines = [at, !!save, ...settings.map((s) => `${s.key}${s.note || ""}`)].join();
  useLayoutEffect(() => {
    if (panel.current) replacePk(panel.current);
  }, [lines]);
  useOverKeyboard(panel, !keepFocus);
  useLayoutEffect(() => {
    if (at || keepFocus) return;
    (panel.current?.querySelector<HTMLElement>(`[data-set="${from.current}"]`) || panel.current)?.focus({ preventScroll: true });
  }, [at]);

  if (picked)
    return (
      <PkMenu
        key={at}
        label={picked.label}
        rows={picked.rows}
        findAlways={picked.find}
        what={picked.what}
        menuClass={`run-list ${picked.menuClass || ""}`}
        keepFocus={keepFocus}
        back
        onRemove={picked.onRemove}
        onRename={picked.onRename}
        onChoose={(r, byKey) => {
          if (r.off) return;
          const value = r.value || "";
          if (picked.shuts?.(value)) return picked.onPick(value), close(byKey);
          go(null);
          if (r.value !== picked.rows.find((x) => x.on)?.value) picked.onPick(value);
        }}
        onClose={() => go(null)}
      />
    );

  // Up and down go from line to line, left and right along a switch. Esc is the panel's alone, as a menu's is: a box around
  // it that Esc leaves (a task's edit) stays.
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return close(true);
    }
    const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const here = document.activeElement as HTMLElement;
    if (!step || here?.matches("input")) return;
    const seg = here?.closest(".seg");
    const along = e.key === "ArrowLeft" || e.key === "ArrowRight";
    if (along && !seg) return;
    e.preventDefault();
    const stops = along ? [...seg.querySelectorAll<HTMLElement>("button")] : [...panel.current.querySelectorAll<HTMLElement>(".fb-row, .run-row[data-set], .seg")].map((x) => (x.matches(".seg") ? x.querySelector<HTMLElement>(".is-on") || x.querySelector("button") : x));
    const i = along ? stops.indexOf(here) : stops.findIndex((x) => x === here || (seg && x.closest(".seg") === seg));
    stops[i < 0 ? (step > 0 ? 0 : stops.length - 1) : (i + step + stops.length) % stops.length]?.focus();
  };
  // One that opens a list.
  const line = (key: string, label: string, face: ReactNode) => (
    <button className="run-row" type="button" key={key} data-set={key} aria-haspopup="menu" onClick={() => go(key)}>
      <span className="run-lbl">{label}</span>
      <span className="run-val">
        {face}
        <Icon name="next" />
      </span>
    </button>
  );
  return (
    <div ref={panel} className="fb-menu pk-menu run-menu" role="dialog" aria-label="Settings" tabIndex={-1} onKeyDown={onKey} onMouseDown={(e) => keepFocus && !(e.target as HTMLElement).closest("input") && e.preventDefault()}>
      <div className="fb-list">
        {settings.map((s) =>
          s.seg ? (
            <div className="run-row" key={s.key}>
              <span className="run-lbl">{s.label}</span>
              <Seg of={s} />
              {s.note && <p className="run-note">{s.note}</p>}
            </div>
          ) : (
            line(s.key, s.label, s.face)
          ),
        )}
        {save && <div className="pk-div" role="separator" />}
        {save && <PkRow r={{ text: "Save as preset", face: <Icon name="bookmarkAdd" /> }} value="~save" role="button" onChoose={save} />}
      </div>
    </div>
  );
}

/* ---------- the row ---------- */

// The chips under (on a phone's sheet, over) a box: one line, which scrolls sideways when it's full and fades at an edge
// with more past it. `holdsFocus`: in a form that saves once the focus leaves (its menus' too: MenuPick).
export function ChipRow({ label, cls = "", holdsFocus = false, children }: { label: string; cls?: string; holdsFocus?: boolean; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const edges = () => {
    const r = row.current;
    if (!r) return;
    r.toggleAttribute("data-more-l", r.scrollLeft > 1);
    r.toggleAttribute("data-more-r", r.scrollLeft + r.clientWidth < r.scrollWidth - 1);
  };
  useLayoutEffect(edges);
  // A chip can go with what's picked in it (Put in: your Tasks), and the focus with that one: the first has it then.
  const focused = useRef(false);
  useLayoutEffect(() => {
    if (holdsFocus && focused.current && !row.current.contains(document.activeElement)) row.current.querySelector("button")?.focus();
  });
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(edges);
    ro.observe(row.current);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      ref={row}
      className={`launch-opts chips${cls ? ` ${cls}` : ""}`}
      role="group"
      aria-label={label}
      onScroll={edges}
      onFocus={() => (focused.current = true)}
      onBlur={(e) => (focused.current = e.currentTarget.contains(e.relatedTarget))}
    >
      {children}
    </div>
  );
}
