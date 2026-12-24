// The setup wizard: what someone new sees in place of the app until their first machine has a pick (isOnboarding), as
// mocked in mockups/setup-wizard/. Four steps, Theme, Agents, History and Mode, the step names its heading and the way
// back. Only the theme (seen at once, on every step after) and installs are done as you go: the rest is kept here until
// Open agentbook, which stops following the agents switched off, starts the import, saves Include terminal threads and
// the mode, and opens the feed, where WelcomeCards says how the import is going. Until then the machine has no pick,
// so a reload starts the wizard again. The one screen in the app that explains itself (AGENTS.md).
import { useCallback, useEffect, useRef, useState } from "react";
import { countBy, perFolder, picked } from "../../../plugin/shared/history.ts";
import type { HistoryRead, Range } from "../../../plugin/shared/history.ts";
import { isProviderRuntime } from "../../../plugin/shared/runtime-providers.ts";
import { RUNTIMES, isRuntimeId } from "../../../plugin/shared/runtimes.ts";
import { THEMES } from "../../../plugin/shared/themes.ts";
import type { ThemeId } from "../../../plugin/shared/themes.ts";
import { isCloudRuntime } from "../../lib/agent-groups.ts";
import { MODE_KEY, MODES, appMode } from "../../lib/app-mode.ts";
import type { AppMode } from "../../lib/app-mode.ts";
import { getJSON, post } from "../../lib/api.ts";
import { hueVars, plural } from "../../lib/format.ts";
import { setPref, usePref } from "../../lib/hooks.ts";
import { signOut } from "../../lib/session.ts";
import { setApp, useApp } from "../../lib/store.ts";
import type { AppState } from "../../lib/store.ts";
import { THEME_PREF, applyTheme } from "../../lib/theme.ts";
import type { Theme } from "../../lib/theme.ts";
import { toast } from "../../lib/toast.ts";
import type { MachineRow, RuntimeRow, Runtimes } from "../../lib/types.ts";
import { findEdition } from "../../themes/catalog.ts";
import { hideAgent } from "../agents/hide.ts";
import { Avatar, PersonAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { ProviderSetup } from "../machines/ProviderSetup.tsx";
import { Logo, useThemeChoice } from "../ThemePick.tsx";
import { DRAWINGS } from "./drawings.ts";
import { Chart, RANGES, dayLabel, folderName, markMachinePicked, path } from "./WelcomeCard.tsx";
import "./wizard.css";

type Step = "theme" | "agents" | "history" | "mode";
const NAMES: Record<Step, string> = { theme: "Theme", agents: "Agents", history: "History", mode: "Mode" };
const COLORS: [Theme, string][] = [["system", "System"], ["light", "Light"], ["dark", "Dark"]];
// What each agent is, for someone who hasn't met it: the wizard's own words, else the runtime's.
const ABOUT: Record<string, string> = {
  "claude-code": "Anthropic's coding agent. agentbook adds a plugin that shows sessions live.",
  codex: "OpenAI's coding agent. Codex gets agentbook's tools in ~/.codex/config.toml.",
  hermes: "Nous Research's open-source agent.",
  grok: "xAI's coding agent, in the terminal.",
  antigravity: "Google's coding agent, in the terminal.",
  dsh: "DeepSeek's open-source agent harness.",
};
// Who each mode suits, and the apps the mode is like.
const WHO: Record<AppMode, [string, string[]]> = {
  cards: ["A social feed to keep tabs on everything your agents do.", ["X", "Facebook"]],
  compact: ["For getting through a lot fast: one line per thread, and you answer right in the list.", ["Linear", "Gmail"]],
  board: ["A kanban board for overseeing a bunch of agents at the same time.", ["Trello", "Vibe Kanban"]],
  inbox: ["For clearing what needs you: only what's new or waiting, one at a time.", ["Superhuman"]],
  pictures: ["For visual thinkers: a wall of what your agents made.", ["Pinterest"]],
  workbench: ["For hands-on coding: the conversation beside the diffs, a terminal and a preview.", ["Conductor", "Cursor"]],
  chat: ["For talking things through, one conversation per thread.", ["Slack", "iMessage", "ChatGPT"]],
};
const n = (x: number) => x.toLocaleString("en-US");
const flip = (set: Set<string>, k: string) => {
  const s = new Set(set);
  if (s.has(k)) s.delete(k);
  else s.add(k);
  return s;
};

// What a machine said: its past sessions and its agents. `h` null: couldn't be read.
interface Read {
  h?: HistoryRead | null;
  rt?: Runtimes | null;
}
// What's picked for a machine: agents not followed (`off`), agents whose past stays (`skip`), how far back, the folders
// left out, and whether the folder list is open.
interface Pick {
  off: Set<string>;
  skip: Set<string>;
  range: Range;
  out: Set<string>;
  folders: boolean;
}
const FRESH: Pick = { off: new Set(), skip: new Set(), range: 30, out: new Set(), folders: false };
// A machine's agents as the wizard lists them: on the machine (a switch each), and the ones agentbook can install.
function agentsOf(rt: Runtimes | null | undefined) {
  const rows = (rt?.runtimes || []).filter((r) => !r.remote && isRuntimeId(r.kind) && !isCloudRuntime(r.kind));
  const found = rows.filter((r) => r.ok || r.status === "Waiting for approval" || r.install?.state === "installed");
  return { found, other: rows.filter((r) => !found.includes(r) && r.install && r.status !== "Off") };
}
// The sessions a pick brings in from a machine, and the agents that count.
function importOf(h: HistoryRead | null | undefined, p: Pick) {
  if (!h) return [];
  return picked(h, p.range, { agents: new Set([...p.off, ...p.skip]), folders: p.out });
}

export function Wizard() {
  const me = useApp((s) => s.me);
  const machines = useApp((s) => s.data?.machines);
  const agents = useApp((s) => s.data?.agents);
  const privateTerminals = useApp((s) => !!s.auth.prefs?.private_terminals);
  const pending = (machines || []).filter((m) => m.mine && m.history === "pending" && m.online !== false).sort((a, b) => Number(!!b.here) - Number(!!a.here));
  const names = pending.map((m) => m.name).join(" and ");
  const [asked, setStep] = useState<Step>("theme");
  const [reads, setReads] = useState<Record<string, Read>>({});
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [importing, setImporting] = useState(true);
  const [terminals, setTerminals] = useState(!privateTerminals);
  const [mode, setMode] = useState<AppMode>(appMode);
  const [busy, setBusy] = useState(false);
  const pickOf = (m: string) => picks[m] || FRESH;
  const change = (m: string, f: (p: Pick) => Partial<Pick>) => setPicks((s) => ({ ...s, [m]: { ...(s[m] || FRESH), ...f(s[m] || FRESH) } }));

  // Each machine's past and agents, read again every 2 s while one installs.
  const alive = useRef(true);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const load = useCallback(async (machine: string) => {
    const m = encodeURIComponent(machine);
    const [h, rt] = await Promise.all([getJSON<HistoryRead>(`/api/history?machine=${m}`).catch(() => null), getJSON<Runtimes>(`/api/runtimes?machine=${m}`).catch(() => null)]);
    if (!alive.current) return;
    setReads((s) => ({ ...s, [machine]: { h: h ?? s[machine]?.h ?? null, rt: rt ?? s[machine]?.rt ?? null } }));
    clearTimeout(timers.current.get(machine));
    if (rt?.runtimes?.some((r) => r.install?.state === "installing")) timers.current.set(machine, setTimeout(() => void load(machine), 2000));
  }, []);
  const key = pending.map((m) => m.name).join("\n");
  useEffect(() => {
    alive.current = true;
    for (const m of key.split("\n").filter(Boolean)) void load(m);
    const t = timers.current;
    return () => {
      alive.current = false;
      for (const x of t.values()) clearTimeout(x);
    };
  }, [key, load]);

  // History is a step while a machine might have a past: until each is read, and while one can't be.
  const hasPast = pending.some((m) => {
    const r = reads[m.name];
    return !r || r.h === null || (r.h?.sessions.length ?? 0) > 0;
  });
  const steps: Step[] = hasPast ? ["theme", "agents", "history", "mode"] : ["theme", "agents", "mode"];
  // Waiting at History for the last past to be read, which turns out to have nothing: Mode is next.
  const step = steps.includes(asked) ? asked : "mode";
  const at = steps.indexOf(step);
  const go = (s: Step) => {
    setStep(s);
    scrollTo(0, 0);
  };
  const next = () => go(steps[Math.min(at + 1, steps.length - 1)]);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const cur = nav.current?.querySelector<HTMLElement>("[aria-current]");
    if (cur && nav.current) nav.current.scrollLeft = cur.offsetLeft - (nav.current.clientWidth - cur.offsetWidth) / 2;
  }, [step]);

  // Whether a machine has a past to bring in, or may: one that's still being read here, or couldn't be, the machine reads
  // itself as it brings in what's picked.
  const brings = (m: string) => !reads[m]?.h || importOf(reads[m].h, pickOf(m)).length > 0;
  // How far back that goes (0: nothing comes in).
  const daysOf = (m: string): Range => (importing && brings(m) ? pickOf(m).range : 0);
  const finish = async () => {
    setBusy(true);
    try {
      for (const m of pending) {
        const p = pickOf(m.name);
        const days = daysOf(m.name);
        const r = await post("/api/history", {
          machine: m.name,
          days,
          out_agents: [...new Set([...p.off, ...p.skip])],
          out_folders: days === 0 ? [] : [...p.out],
          codex_tools: !p.off.has("codex"),
          claude_plugin: !p.off.has("claude-code"),
        });
        if (!r.ok) return toast(r.data.error || `Couldn't reach ${m.name}.`);
        // Not followed: off your sidebar and feed, as Deactivate on the Agents tab does.
        for (const a of agents || []) if (a.machine === m.name && p.off.has(a.kind) && !a.hidden) await hideAgent(a.id, true, true).catch(() => {});
      }
      if (terminals === privateTerminals) {
        const r = await post<{ prefs: { private_terminals: boolean } }>("/api/me/prefs", { private_terminals: !terminals }).catch(() => null);
        if (r?.ok) setApp((s) => ({ auth: { ...s.auth, prefs: { ...s.auth.prefs, private_terminals: r.data.prefs.private_terminals } } }));
      }
      setPref(MODE_KEY, mode);
      // The board's columns are the statuses.
      if (mode === "board") setPref("feedFilter", "all");
      if (location.hash && location.hash !== "#/" && location.hash !== "#") location.hash = "#/";
      for (const m of pending) markMachinePicked(m.name, daysOf(m.name) === 0 ? "imported" : "importing");
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const body =
    step === "theme" ? (
      <ThemeStep />
    ) : step === "agents" ? (
      <>
        {pending.map((m) => (
          <AgentsCard key={m.name} machine={m} read={reads[m.name]} pick={pickOf(m.name)} change={(f) => change(m.name, f)} load={() => load(m.name)} />
        ))}
        <section className="card sw-card sw-solo">
          <div className="sw-agent">
            <span className="sw-mark" aria-hidden="true">
              <Icon name="terminal" />
            </span>
            <span className="sw-what">
              <b>Include terminal threads</b>
              <span className="sw-sub">Any session you start outside agentbook shows on your feed. Recommended.</span>
            </span>
            <span className="sw-end">
              <label className="switch switch--flush sw-sw">
                <input type="checkbox" role="switch" aria-label="Include terminal threads" checked={terminals} onChange={(e) => setTerminals(e.target.checked)} />
                <span className="track" aria-hidden="true" />
              </label>
            </span>
          </div>
        </section>
      </>
    ) : step === "history" ? (
      pending.map((m) => <HistoryCard key={m.name} machine={m.name} named={pending.length > 1} read={reads[m.name]} pick={pickOf(m.name)} change={(f) => change(m.name, f)} load={() => load(m.name)} />)
    ) : (
      <div className="sw-modes" role="group" aria-label="Mode">
        {MODES.map(([k, icon, label]) => (
          <button key={k} type="button" data-mode={k} aria-pressed={mode === k} onClick={() => setMode(k)}>
            <span className="sw-mode-pic">
              <svg className="sw-draw" viewBox="0 0 200 125" aria-hidden="true" dangerouslySetInnerHTML={{ __html: DRAWINGS[k] }} />
            </span>
            <span className="sw-mode-t">
              <span className="sw-mode-name">
                <Icon name={icon} />
                {label}
                {mode === k && <Icon name="check" className="sw-ok" />}
              </span>
              <span className="sw-mode-what">{WHO[k][0]}</span>
              <span className="sw-mode-like">
                If you're used to{" "}
                {WHO[k][1].map((x, j, xs) => (
                  <span key={x}>
                    {j ? (j === xs.length - 1 ? " or " : ", ") : ""}
                    <b>{x}</b>
                  </span>
                ))}
                .
              </span>
            </span>
          </button>
        ))}
      </div>
    );
  const LEDE: Record<Step, string> = {
    theme: "Choose the look of your agentbook.",
    agents: "Connect your agents.",
    history: "Import your existing session history.",
    mode: "Pick how you like to work.",
  };
  const LATER: Record<Step, string> = {
    theme: "Change any time in Settings.",
    agents: "Add agents and machines any time from Agents.",
    history: `Skip leaves past sessions on ${names}.`,
    mode: "Switch any time at the top of your feed.",
  };
  const acts =
    step === "history" ? (
      pending.some((m) => brings(m.name)) ? (
        <>
          <button className="btn btn--ghost" type="button" data-sw-skip onClick={() => (setImporting(false), next())}>
            Skip
          </button>
          <button className="btn btn--dark sw-next" type="button" data-sw-import onClick={() => (setImporting(true), next())}>
            Import
          </button>
        </>
      ) : (
        <button className="btn btn--dark sw-next" type="button" data-sw-next onClick={next}>
          Next
        </button>
      )
    ) : step === "mode" ? (
      <button className="btn btn--dark sw-next" type="button" data-sw-open disabled={busy} onClick={() => void finish()}>
        {busy ? "Opening…" : "Open agentbook"}
      </button>
    ) : (
      <button className="btn btn--dark sw-next" type="button" data-sw-next onClick={next}>
        Next
      </button>
    );

  return (
    <>
      <WizardTop me={me} />
      <main className="sw-page" data-onboarding data-step={step}>
        <nav className="sw-steps" aria-label="Setup" ref={nav}>
          {steps.map((s, j) => (
            <button key={s} type="button" className={j < at ? "is-done" : undefined} aria-current={j === at ? "step" : undefined} onClick={() => go(s)}>
              {NAMES[s]}
              {j < at && <Icon name="check" />}
            </button>
          ))}
        </nav>
        <p className="sw-lede">{LEDE[step]}</p>
        <div className="sw-body">{body}</div>
        <footer className="sw-foot">
          <span className="sw-later">{LATER[step]}</span>
          <span className="sw-acts">{acts}</span>
        </footer>
      </main>
    </>
  );
}

function WizardTop({ me }: { me: AppState["me"] }) {
  const [signingOut, setSigningOut] = useState(false);
  const leave = async () => {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  };
  return (
    <header className="top top--ob">
      <div className="top-left">
        <span className="wordmark">agentbook</span>
      </div>
      <div className="top-right">
        {me ? (
          <div className="ob-user">
            <span className="me" title={`${me.display_name} (@${me.username})`}>
              <PersonAvatar who={me} />
            </span>
            <button className="btn btn--sm btn--ghost" type="button" disabled={signingOut} onClick={() => void leave()}>
              Sign out
            </button>
          </div>
        ) : null}
      </div>
    </header>
  );
}

// The six themes as the Themes dialog draws them, saved as picked: the wizard changes with the pick.
function ThemeStep() {
  const { current, saving, choose } = useThemeChoice();
  const [color, saveColor] = usePref<Theme>(THEME_PREF, "system");
  const pick = async (id: ThemeId) => {
    const failed = await choose(id);
    if (failed) toast(failed);
  };
  return (
    <>
      <div className="edition-grid sw-themes" role="group" aria-label="Theme" aria-busy={saving}>
        {THEMES.map((id) => {
          const edition = findEdition(id);
          return (
            <button key={id} type="button" value={id} aria-pressed={current === id} disabled={saving} onClick={() => void pick(id)}>
              <Logo edition={edition} />
              <span className="edition-name">
                {edition?.name || "Original"}
                {current === id && <Icon name="check" />}
              </span>
            </button>
          );
        })}
      </div>
      <div className="sw-line">
        <span>Color mode</span>
        <div className="theme-pick" role="group" aria-label="Color mode">
          {COLORS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={color === value ? "is-on" : undefined}
              aria-pressed={color === value}
              onClick={() => {
                saveColor(value);
                applyTheme(value);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

// A machine's agents: one it has gets a switch; one it doesn't gets Install, which runs there and turns into a switch.
function AgentsCard({ machine, read, pick, change, load }: { machine: MachineRow; read: Read | undefined; pick: Pick; change: (f: (p: Pick) => Partial<Pick>) => void; load: () => Promise<void> }) {
  const name = machine.name;
  const [starting, setStarting] = useState<Set<string>>(new Set());
  // Installed here: the row says what's left to do, and a provider's setup opens under the row.
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [setup, setSetup] = useState<string | null>(null);
  const { found, other } = agentsOf(read?.rt);
  const sessionsOf = (kind: string) => (read?.h?.sessions || []).filter(([a]) => read?.h?.agents[a]?.kind === kind).length;
  const install = async (kind: string) => {
    setStarting((s) => new Set(s).add(kind));
    try {
      const r = await post(`/api/runtimes/install?machine=${encodeURIComponent(name)}`, { kind });
      if (!r.ok) return toast(r.data.error || `Couldn't install on ${name}.`);
      setFresh((s) => new Set(s).add(kind));
      await load();
    } finally {
      setStarting((s) => {
        const x = new Set(s);
        x.delete(kind);
        return x;
      });
    }
  };
  const row = (r: RuntimeRow) => {
    const busy = starting.has(r.kind) || r.install?.state === "installing";
    const failed = !busy && r.install?.state === "failed";
    const has = found.includes(r);
    const on = has && !pick.off.has(r.kind);
    const count = sessionsOf(r.kind);
    const needsSetup = has && fresh.has(r.kind) && isProviderRuntime(r.kind) && !r.provider?.configured;
    const sub = busy ? (
      <span className="sw-busy">Installing on {name}…</span>
    ) : failed ? (
      <span className="sw-err">{r.install?.error || `Couldn't install ${r.name}.`}</span>
    ) : has && fresh.has(r.kind) && r.install?.after ? (
      <span className="sw-then">{r.install.after}</span>
    ) : r.status === "Waiting for approval" ? (
      <span className="sw-then">Approve agentbook on the {r.name} gateway from Agents after setup.</span>
    ) : (
      ABOUT[r.kind] || RUNTIMES[r.kind as keyof typeof RUNTIMES]?.about || r.detail
    );
    return (
      <li key={r.kind} className={`sw-agent-li${has && !on ? " is-off" : ""}`} data-kind={r.kind}>
        <div className="sw-agent">
          <Avatar agent={r.agent || r.kind} size="av--sm sw-av" />
          <span className="sw-what">
            <b>{r.name}</b>
            <span className="sw-sub">{sub}</span>
          </span>
          <span className="sw-end">
            {busy ? (
              <span className="sw-spin" role="img" aria-label="Installing" />
            ) : failed ? (
              <button className="btn btn--sm btn--line" type="button" onClick={() => void install(r.kind)}>
                Retry
              </button>
            ) : has ? (
              <>
                {count > 0 && <span className="sw-n">{plural(count, "session")}</span>}
                {needsSetup && (
                  <button className="btn btn--sm btn--line" type="button" aria-expanded={setup === r.kind} onClick={() => setSetup(setup === r.kind ? null : r.kind)}>
                    Set up
                  </button>
                )}
                <label className="switch switch--flush sw-sw">
                  <input type="checkbox" role="switch" aria-label={`Follow ${r.name}`} checked={on} onChange={() => change((p) => ({ off: flip(p.off, r.kind) }))} />
                  <span className="track" aria-hidden="true" />
                </label>
              </>
            ) : (
              <button className="btn btn--sm btn--line" type="button" onClick={() => void install(r.kind)}>
                <Icon name="download" />
                Install
              </button>
            )}
          </span>
        </div>
        {needsSetup && setup === r.kind && (
          <div className="sw-setup">
            <ProviderSetup runtime={r} machine={name} offline={machine.online === false} load={load} />
          </div>
        )}
      </li>
    );
  };
  return (
    <section className="card sw-card" aria-label={`Agents on ${name}`}>
      <h3 className="sw-mach">
        <Icon name="laptop" />
        {name}
      </h3>
      {!read?.rt ? <p className="sw-wait">Asking {name} what agents are there…</p> : !found.length && !other.length ? <p className="sw-wait">No agents on {name} yet.</p> : <ul className="sw-list">{[...found, ...other].map(row)}</ul>}
    </section>
  );
}

// A machine's past: how far back (the chart you drag), and an agent or a folder left out. Agents not followed aren't in.
function HistoryCard({ machine, named, read, pick, change, load }: { machine: string; named: boolean; read: Read | undefined; pick: Pick; change: (f: (p: Pick) => Partial<Pick>) => void; load: () => Promise<void> }) {
  const h = read?.h;
  const head = named ? (
    <h3 className="sw-mach">
      <Icon name="laptop" />
      {machine}
    </h3>
  ) : null;
  if (h === undefined)
    return (
      <section className="card sw-card">
        {head}
        <p className="sw-wait">Reading past sessions on {machine}…</p>
      </section>
    );
  if (h === null)
    return (
      <section className="card sw-card">
        {head}
        <div className="sw-agent sw-agent--first">
          <span className="sw-what sw-err">Couldn't read past sessions on {machine}.</span>
          <button className="btn btn--sm btn--line" type="button" onClick={() => void load()}>
            Try again
          </button>
        </div>
      </section>
    );
  if (!h.sessions.length) return null;
  const list = importOf(h, pick);
  const followed = new Set(h.agents.map((a) => a.kind).filter((k) => !pick.off.has(k)));
  const all = countBy(h, picked(h, pick.range, { agents: pick.off, folders: pick.out }));
  const kinds = h.agents.filter((a, j, xs) => followed.has(a.kind) && xs.findIndex((x) => x.kind === a.kind) === j && h.sessions.some(([i]) => h.agents[i]?.kind === a.kind));
  const folders = perFolder(h, pick.range, new Set([...pick.off, ...pick.skip]));
  const left = folders.filter(({ folder }) => !pick.out.has(folder)).length;
  if (!kinds.length)
    return (
      <section className="card sw-card">
        {head}
        <p className="sw-wait">No past sessions from the agents you follow on {machine}.</p>
      </section>
    );
  return (
    <section className="card sw-card sw-hist" aria-label={`Past sessions on ${machine}`}>
      {head}
      <div className="sw-hist-h">
        <b className="sw-total">{plural(list.length, "thread")}</b>
        <span className="sw-from">{pick.range == null ? "" : `since ${dayLabel(h.today, pick.range - 1)}`}</span>
        <div className="seg sw-range" role="group" aria-label="How far back">
          {RANGES.map(([d, label]) => (
            <button key={label} type="button" className={pick.range === d ? "is-on" : ""} aria-pressed={pick.range === d} onClick={() => change(() => ({ range: d }))}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <Chart h={h} range={pick.range} out={{ agents: new Set([...pick.off, ...pick.skip]), folders: pick.out }} setRange={(range) => change(() => ({ range }))} />
      <div className="sw-picks">
        {kinds.map((a) => (
          <button key={a.kind} type="button" className={`ob-pick${pick.skip.has(a.kind) ? " is-out" : ""}`} style={hueVars(a.agent)} aria-pressed={!pick.skip.has(a.kind)} onClick={() => change((p) => ({ skip: flip(p.skip, a.kind) }))}>
            <i />
            {a.name}
            <span className="k">{n(all[a.kind] || 0)}</span>
          </button>
        ))}
        {folders.length > 1 && (
          <button className="sw-fold" type="button" aria-expanded={pick.folders} onClick={() => change((p) => ({ folders: !p.folders }))}>
            <Icon name="folder" />
            {left < folders.length ? `${left} of ${plural(folders.length, "folder")}` : plural(folders.length, "folder")}
            <Icon name="down" className="sw-down" />
          </button>
        )}
      </div>
      {pick.folders && folders.length > 1 && (
        <div className="ob-folders">
          {folders.map(({ folder, n: k }) => (
            <label key={folder} className={pick.out.has(folder) ? "is-out" : ""} title={folder}>
              <input type="checkbox" checked={!pick.out.has(folder)} onChange={() => change((p) => ({ out: flip(p.out, folder) }))} />
              <span className="f">
                <span className="p">&lrm;{folderName(path.dirname(folder))}/&lrm;</span>
                <b>{path.basename(folder)}</b>
              </span>
              <span className="k">{n(k)}</span>
            </label>
          ))}
        </div>
      )}
    </section>
  );
}
