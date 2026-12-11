// New watcher, and changing one (design/tasks-from-watchers.md, "Making one"): a sentence, "watch for this, and do
// that", read into a setup shown as pills: When (what it watches) and Then (what each match does). What was guessed
// is underlined; what agentbook couldn't place stays yellow, in their words, with what it does meanwhile and the
// fixes. Every pill opens its field below. Test runs it once for real and does nothing with what it finds; Turn it on
// says what it'll do first.
import { useEffect, useRef, useState } from "react";
import { getJSON, post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { go } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import type { RoutineRow } from "../../../plugin/shared/api.ts";
import type { RoutineTasksThen, RoutineWatch, WatchPart } from "../../../plugin/shared/types.ts";
import { WATCH_HOURLY, watchPills } from "../../../plugin/shared/watch.ts";
import type { WatchPill } from "../../../plugin/shared/watch.ts";
import { Icon } from "../Icon.tsx";
import { bumpRoutines, setRoutineUi } from "./routines.ts";

interface Catalog {
  connectors: { id: string; kind: string; name: string; usable: boolean }[];
  repos: string[];
  workspaces: { id: string; name: string; repo: string | null; folders: { machine: string; path: string }[] }[];
  agents: { id: string; name: string; kind: string; machine: string; online: boolean; model?: string | null }[];
  notes: { id: string; title: string }[];
  decider: boolean;
  presets: { id: string; source: string; name: string; said: string }[];
  reader: "rules" | "model";
}
interface Draft {
  said: string;
  kind: "tasks" | "agent";
  name: string;
  watch: RoutineWatch | null;
  tasks: RoutineTasksThen | null;
  agent: { agent: string | null; root: string | null; workspace: string | null; model: string | null; prompt: string } | null;
  guessed: string[];
  unsure: WatchPart[];
  blocked: string | null;
  reader: "rules" | "model";
}
interface TestOut {
  ok: boolean;
  error: string | null;
  part: string | null;
  ms: number;
  pulled: number;
  total: number;
  matches: { id: string; key: string; title: string; url: string; why: string | null; on_tasks?: boolean }[];
  misses: { key: string; title: string; url: string; why: string }[];
  missed: number;
  ask_note: string | null;
  on_turn_on: string;
  now: number;
}
// What's being set up: the reader's draft, as changed here.
interface Setup {
  name: string;
  kind: "tasks" | "agent";
  watch: RoutineWatch | null;
  tasks: RoutineTasksThen;
  agent: { agent: string; workspace: string; root: string; prompt: string; model: string | null };
  most: number;
  alsoNow: boolean;
}
const NO_TASKS: RoutineTasksThen = { workspace: "repo", agent: null, close: false };
const setupOf = (d: Pick<Draft, "name" | "kind" | "watch" | "tasks" | "agent">, prev?: Setup): Setup => ({
  name: d.name || prev?.name || "",
  kind: d.kind,
  watch: d.watch,
  tasks: d.tasks || prev?.tasks || NO_TASKS,
  agent: { agent: d.agent?.agent || prev?.agent.agent || "", workspace: d.agent?.workspace || prev?.agent.workspace || "", root: d.agent?.root || prev?.agent.root || "", prompt: d.agent?.prompt || prev?.agent.prompt || "", model: d.agent?.model || null },
  most: d.watch?.most_an_hour || prev?.most || WATCH_HOURLY,
  alsoNow: !!d.watch?.also_now,
});
// A saved watcher as the form's setup.
const setupOfRow = (r: RoutineRow): Setup =>
  setupOf({ name: r.name, kind: r.kind === "agent" ? "agent" : "tasks", watch: r.watch || null, tasks: r.tasks || null, agent: r.kind === "agent" ? { agent: r.runs_as || r.agent || null, root: r.root || null, workspace: null, model: r.model || null, prompt: r.prompt || "" } : null });

export function WatcherForm({ r, onDone }: { r?: RoutineRow | null; onDone: () => void }) {
  const [cat, setCat] = useState<Catalog | null>(null);
  const [said, setSaid] = useState(r?.said || "");
  const [read, setRead] = useState<Draft | null>(null);
  const [setup, setSetup] = useState<Setup | null>(r ? setupOfRow(r) : null);
  const [guessed, setGuessed] = useState<string[]>(r?.guessed || []);
  const [unsure, setUnsure] = useState<WatchPart[]>(r?.unsure || []);
  const [test, setTest] = useState<TestOut | null>(null);
  const [busy, setBusy] = useState<"" | "read" | "test" | "save">("");
  const [err, setErr] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [focus, setFocus] = useState<string>("");
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    getJSON<Catalog>("/api/watchers/setup").then((c) => setCat(c));
  }, []);
  const readIt = async (text = said) => {
    if (!text.trim()) return;
    setBusy("read");
    setErr("");
    const { ok, data } = await post<Draft>("/api/watchers/read", { said: text }, { quiet: true });
    setBusy("");
    if (!ok) return setErr(data.error || "agentbook couldn't read that.");
    setRead(data);
    setSetup((s) => setupOf(data, s || undefined));
    setGuessed(data.guessed);
    setUnsure(data.unsure);
    setTest(null);
    setConfirm(false);
  };
  // A field changed by hand is no longer a guess, and Test has to run again.
  const change = (field: string, f: (s: Setup) => Setup) => {
    setSetup((s) => (s ? f(s) : s));
    setGuessed((g) => g.filter((x) => x !== field && !x.startsWith(`${field}.`)));
    setTest(null);
    setConfirm(false);
  };
  const conn = setup?.watch && cat?.connectors.find((c) => c.id === setup.watch?.connector) || (setup?.watch && cat?.connectors.find((c) => c.kind === setup.watch?.source));
  const agentOf = (id: string) => cat?.agents.find((a) => a.id === id);
  const wsOf = (id: string) => cat?.workspaces.find((w) => w.id === id);
  // Where an agent watcher's runs start: the workspace's folder on the agent's machine.
  const rootFor = (s: Setup) => s.agent.root || (wsOf(s.agent.workspace)?.folders.find((f) => f.machine === agentOf(s.agent.agent)?.machine)?.path ?? "");
  const blocked = !setup
    ? "Say what to watch for first."
    : !setup.watch
      ? read?.blocked || "What it watches isn't placed yet, so there's nothing to check."
      : setup.kind === "agent" && !setup.agent.agent
        ? "Pick the agent that runs on each match."
        : setup.kind === "agent" && !setup.agent.prompt.trim()
          ? "Say what the agent does with each match."
          : setup.kind === "agent" && !rootFor(setup)
            ? "Pick a workspace with a folder on that agent's machine, for its runs to start in."
            : !setup.name.trim()
              ? "Name it."
              : null;
  const body = (s: Setup) => {
    const watch = { ...s.watch, ...(s.kind === "agent" ? { most_an_hour: s.most, also_now: s.alsoNow } : {}) };
    const common = { name: s.name.trim(), said: said.trim() || null, guessed, unsure, schedule: { kind: "watch" }, watch };
    return s.kind === "tasks" ? { ...common, kind: "tasks", tasks: s.tasks } : { ...common, kind: "agent", prompt: s.agent.prompt, agent: s.agent.agent, root: rootFor(s), model: s.agent.model };
  };
  const runTest = async () => {
    if (!setup?.watch) return;
    setBusy("test");
    setErr("");
    const { ok, data } = await post<TestOut>("/api/watchers/test", { kind: setup.kind, watch: body(setup).watch, rid: r?.id }, { quiet: true });
    setBusy("");
    if (!ok) return setErr(data.error || "The test didn't run.");
    setTest(data);
    return data;
  };
  const turnOn = async () => {
    if (!setup || blocked) return;
    if (!confirm) {
      const t = test || (await runTest());
      if (t) setConfirm(true);
      return;
    }
    setBusy("save");
    const { ok, data } = await post<{ id?: string; name?: string }>(r ? `/api/routines/${encodeURIComponent(r.id)}` : "/api/routines", body(setup), { quiet: true });
    setBusy("");
    if (!ok) return setErr(data.passkey ? "" : data.error || "Something went wrong.");
    toast(r ? "Saved. Its next check uses it." : `${data.name || "It"} is on. It checks every 2 minutes.`);
    onDone();
    bumpRoutines();
    if (!r && data.id) go(`#/routines/${encodeURIComponent(data.id)}`);
  };
  const fix = (u: WatchPart, x: { label: string; set?: Record<string, unknown> }) => {
    const set = x.set || {};
    const drop = () => setUnsure((list) => list.filter((y) => y !== u));
    if (set.kind === "tasks" || set.kind === "agent") {
      change("kind", (s) => ({ ...s, kind: set.kind as "tasks" | "agent" }));
      return drop();
    }
    if (typeof set.source === "string") {
      const c = cat?.connectors.find((k) => k.kind === set.source && k.usable) || cat?.connectors.find((k) => k.kind === set.source);
      const query = set.source === "linear" ? "assignee:me state:unstarted,started" : `${String(set.what || "is:pr is:open")} archived:false`;
      change("watch", (s) => ({ ...s, watch: { source: String(set.source), connector: c?.id || null, query } as RoutineWatch }));
      return drop();
    }
    if (/^connect/i.test(x.label)) return go("#/connectors");
    if (/^drop/i.test(x.label)) return drop();
    if (/^rephrase/i.test(x.label)) return box.current?.focus();
    setFocus(u.field.startsWith("watch") ? "watch.query" : u.field);
  };
  const guess = (field: string) => guessed.some((g) => g === field || field.startsWith(`${g}.`) || g.startsWith(`${field}.`));
  const pill = (p: WatchPill, i: number) => (
    <button key={`${p.field}:${i}`} type="button" className={`wch-pill wch-pill--${p.color}${guess(p.field) ? " is-guess" : ""}${focus === p.field ? " is-on" : ""}`} title={p.q ? `${p.q}${guess(p.field) ? " · guessed" : ""}` : guess(p.field) ? "Guessed" : undefined} onClick={() => setFocus(focus === p.field ? "" : p.field)}>
      {p.text}
    </button>
  );
  const thenPills = (s: Setup): WatchPill[] => {
    if (s.kind === "tasks") {
      const w = s.tasks.workspace;
      return [
        { field: "kind", text: "put each on Tasks", color: "src" },
        { field: "tasks.workspace", text: w === "repo" ? "in its repo's workspace" : w ? `in ${wsOf(w)?.name || "a workspace"}` : "in no workspace", color: "cond" },
        ...(s.tasks.agent ? [{ field: "tasks.agent", text: `for ${agentOf(s.tasks.agent)?.name || "an agent"}`, color: "who" as const }] : []),
        ...(s.tasks.close ? [{ field: "tasks.close", text: "closing it there when you tick it", color: "meta" as const }] : []),
      ];
    }
    const a = agentOf(s.agent.agent);
    return [
      { field: "agent.agent", text: a ? a.name : "an agent", color: "who" },
      ...(a ? [{ field: "agent.agent", text: a.machine, color: "who" as const }] : []),
      { field: "agent.workspace", text: wsOf(s.agent.workspace)?.name || (rootFor(s) ? rootFor(s).split("/").pop() : "a workspace"), color: "cond" },
      { field: "agent.prompt", text: s.agent.prompt ? (s.agent.prompt.length > 70 ? `${s.agent.prompt.slice(0, 69)}…` : s.agent.prompt) : "says what to do", color: "cond" },
      { field: "agent.thread", text: "a new thread for each", color: "meta" },
      { field: "watch.most_an_hour", text: `at most ${s.most} an hour`, color: "meta" },
    ];
  };
  const fields = setup ? (
    <dl className="rtf-grid wch-fields">
      <dt>Name</dt>
      <dd>
        <input className="wch-in" value={setup.name} maxLength={80} placeholder="PRs in storefront that touch billing" onChange={(e) => change("name", (s) => ({ ...s, name: e.target.value }))} />
      </dd>
      <dt>Watches</dt>
      <dd>
        <div className="wch-row">
          <select aria-label="Connector" value={setup.watch?.connector || ""} onChange={(e) => {
            const c = cat?.connectors.find((k) => k.id === e.target.value);
            if (c) change("watch", (s) => ({ ...s, watch: { ...(s.watch?.source === c.kind ? s.watch : { query: c.kind === "linear" ? "assignee:me state:unstarted,started" : "is:pr is:open archived:false" }), source: c.kind, connector: c.id } as RoutineWatch }));
          }}>
            {setup.watch?.connector ? null : <option value="">Pick a connector…</option>}
            {(cat?.connectors || []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.usable ? "" : " (not signed in)"}
              </option>
            ))}
          </select>
          <input className={`wch-in wch-q${focus.startsWith("watch.") && focus !== "watch.filter" && focus !== "watch.ask" && focus !== "watch.most_an_hour" ? " is-on" : ""}`} aria-label="Query" spellCheck={false} value={setup.watch?.query || ""} disabled={!setup.watch} placeholder={setup.watch?.source === "linear" ? "assignee:me state:unstarted,started team:ENG" : "is:pr is:open review-requested:@me"} onChange={(e) => change("watch.query", (s) => ({ ...s, watch: s.watch && { ...s.watch, query: e.target.value } }))} />
        </div>
        <small className="rtf-help">{setup.watch?.source === "linear" ? "Linear's words: assignee:me, state:, team:, label:." : "A GitHub search, as on github.com/search."}</small>
      </dd>
      {setup.watch?.source === "github" ? (
        <>
          <dt>Only if it changes</dt>
          <dd>
            <input className={`wch-in${focus === "watch.filter" ? " is-on" : ""}`} placeholder="billing/, api/payments/ (blank: any files)" value={(setup.watch.filter?.files || []).join(", ")} onChange={(e) => change("watch.filter", (s) => ({ ...s, watch: s.watch && { ...s.watch, filter: e.target.value.trim() ? { files: e.target.value.split(/[,\s]+/).filter(Boolean) } : null } }))} />
          </dd>
        </>
      ) : null}
      <dt>And asks</dt>
      <dd>
        <input className={`wch-in${focus === "watch.ask" ? " is-on" : ""}`} disabled={!setup.watch} placeholder={cat?.decider ? "does it look risky? (blank: no question)" : "Needs a decider (Jev, OpenAI or Gemini with Decide on)"} value={setup.watch?.ask || ""} onChange={(e) => change("watch.ask", (s) => ({ ...s, watch: s.watch && { ...s.watch, ask: e.target.value || null } }))} />
      </dd>
      <dt>Then</dt>
      <dd>
        <div className="rtf-kinds">
          {(["tasks", "agent"] as const).map((k) => (
            <button key={k} type="button" className={`pill${setup.kind === k ? " is-on" : ""}${guess("kind") && setup.kind === k ? " is-guess" : ""}`} onClick={() => change("kind", (s) => ({ ...s, kind: k }))}>
              {k === "tasks" ? "Put each on Tasks" : "Start an agent on each"}
            </button>
          ))}
        </div>
      </dd>
      {setup.kind === "tasks" ? (
        <>
          <dt>In</dt>
          <dd>
            <select className={focus === "tasks.workspace" ? "is-on" : ""} value={setup.tasks.workspace === null ? "" : setup.tasks.workspace} onChange={(e) => change("tasks.workspace", (s) => ({ ...s, tasks: { ...s.tasks, workspace: e.target.value || null } }))}>
              {setup.watch?.source === "github" ? <option value="repo">Its repo's workspace</option> : null}
              <option value="">No workspace</option>
              {(cat?.workspaces || []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <label className="wch-check">
              <input type="checkbox" checked={setup.tasks.close} onChange={(e) => change("tasks.close", (s) => ({ ...s, tasks: { ...s.tasks, close: e.target.checked } }))} />
              Ticking a task closes it there
            </label>
          </dd>
          <dt>For</dt>
          <dd>
            <select value={setup.tasks.agent || ""} onChange={(e) => change("tasks.agent", (s) => ({ ...s, tasks: { ...s.tasks, agent: e.target.value || null } }))}>
              <option value="">Nobody in particular</option>
              {(cat?.agents || []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} on {a.machine}
                </option>
              ))}
            </select>
          </dd>
        </>
      ) : (
        <>
          <dt>Who</dt>
          <dd>
            <select className={focus === "agent.agent" ? "is-on" : ""} value={setup.agent.agent} onChange={(e) => change("agent.agent", (s) => ({ ...s, agent: { ...s.agent, agent: e.target.value, root: "" } }))}>
              <option value="">Pick an agent…</option>
              {(cat?.agents || []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} on {a.machine}
                  {a.online ? "" : " (offline)"}
                </option>
              ))}
            </select>
          </dd>
          <dt>Where</dt>
          <dd>
            <select className={focus === "agent.workspace" ? "is-on" : ""} value={setup.agent.workspace} onChange={(e) => change("agent.workspace", (s) => ({ ...s, agent: { ...s.agent, workspace: e.target.value, root: "" } }))}>
              <option value="">Pick a workspace…</option>
              {(cat?.workspaces || []).map((w) => (
                <option key={w.id} value={w.id} disabled={!!setup.agent.agent && !w.folders.some((f) => f.machine === agentOf(setup.agent.agent)?.machine)}>
                  {w.name}
                </option>
              ))}
            </select>
            {rootFor(setup) ? <small className="rtf-help">Each run starts in {rootFor(setup)}.</small> : null}
          </dd>
          <dt>Does</dt>
          <dd>
            <textarea className={`rtf-prompt${focus === "agent.prompt" ? " is-on" : ""}`} rows={3} placeholder="Review it against our style guide, and post what you'd change." value={setup.agent.prompt} onChange={(e) => change("agent.prompt", (s) => ({ ...s, agent: { ...s.agent, prompt: e.target.value } }))} />
            <small className="rtf-help">Each run gets the match it's for (its title and link), apart from these words.</small>
          </dd>
          <dt>At most</dt>
          <dd>
            <select className={focus === "watch.most_an_hour" ? "is-on" : ""} value={String(setup.most)} onChange={(e) => change("watch.most_an_hour", (s) => ({ ...s, most: Number(e.target.value) }))}>
              {[1, 2, 3, 6, 10, 20].map((n) => (
                <option key={n} value={n}>
                  {n} run{n === 1 ? "" : "s"} an hour
                </option>
              ))}
            </select>
            <label className="wch-check">
              <input type="checkbox" checked={setup.alsoNow} onChange={(e) => change("watch.also_now", (s) => ({ ...s, alsoNow: e.target.checked }))} />
              Also run on what matches now
            </label>
          </dd>
        </>
      )}
    </dl>
  ) : null;
  return (
    <section className="rtf wch">
      <div className="rtf-top">
        <h2>{r ? "Change this watcher" : "New watcher"}</h2>
      </div>
      <div className="wch-say">
        <textarea
          ref={box}
          rows={2}
          value={said}
          placeholder="Watch for PRs in storefront that touch billing, and have Claude review them against our style guide"
          aria-label="What to watch for, and what to do"
          autoFocus={!r}
          onChange={(e) => setSaid(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              readIt();
            }
          }}
        />
        <button className="btn btn--dark" type="button" disabled={!said.trim() || busy === "read"} onClick={() => readIt()}>
          {busy === "read" ? "Reading…" : setup ? "Read again" : "Read it"}
        </button>
      </div>
      {!setup && cat?.presets.length ? (
        <div className="wch-presets">
          <small className="muted">Or start from</small>
          {cat.presets.map((p) => (
            <button key={p.id} type="button" className="pill" onClick={() => (setSaid(p.said), readIt(p.said))}>
              {p.name}
            </button>
          ))}
        </div>
      ) : null}
      {cat && !cat.connectors.length ? (
        <p className="wch-note">
          Nothing can be watched yet: connect GitHub or Linear on <a href="#/connectors">Connectors</a> first.
        </p>
      ) : null}
      {setup ? (
        <div className="wch-lines">
          <div className="wch-line">
            <b>When</b>
            <div>{setup.watch ? watchPills(setup.watch, conn?.name).map(pill) : <span className="wch-pill wch-pill--yellow">nothing it can watch yet</span>}</div>
          </div>
          <div className="wch-line">
            <b>Then</b>
            <div>{thenPills(setup).map(pill)}</div>
          </div>
          {guessed.length ? <small className="wch-key">Underlined: agentbook guessed it, as you didn't say. Click any part to change it.</small> : null}
        </div>
      ) : null}
      {unsure.length ? (
        <ul className="wch-unsure">
          {unsure.map((u, i) => (
            <li key={i}>
              <p>
                <mark>“{u.text}”</mark> {u.says} <span className="muted">Until you fix it: {u.does}</span>
              </p>
              <div className="wch-fixes">
                {(u.fixes || []).map((x) => (
                  <button key={x.label} type="button" className="btn btn--line btn--sm" onClick={() => fix(u, x)}>
                    {x.label}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {fields}
      {test ? <TestResult t={test} kind={setup?.kind || "tasks"} /> : null}
      {confirm && test && !blocked ? (
        <div className="wch-confirm">
          <p>
            <b>Turn it on?</b> {test.on_turn_on}
          </p>
        </div>
      ) : null}
      {err ? <p className="rtf-err">{err}</p> : null}
      <div className="rtf-foot">
        <small>{blocked || (setup?.kind === "agent" ? "Each match starts a run, as the agent you picked." : "Each match goes on your Tasks, and leaves when it stops matching.")}</small>
        <button className="btn btn--line" type="button" onClick={onDone}>
          Cancel
        </button>
        <button className="btn btn--line" type="button" disabled={!setup?.watch || busy === "test"} onClick={runTest}>
          <Icon name="play" />
          {busy === "test" ? "Testing…" : "Test"}
        </button>
        <button className="btn btn--dark" type="button" disabled={!!blocked || !!busy} onClick={turnOn}>
          {busy === "save" ? "Turning on…" : confirm ? "Yes, turn it on" : r ? "Save" : "Turn it on"}
        </button>
      </div>
    </section>
  );
}

// What a test found: how many matched of how many it pulled, each match and why, the first few that didn't and the
// condition each failed.
function TestResult({ t, kind }: { t: TestOut; kind: "tasks" | "agent" }) {
  if (!t.ok) return <p className="wch-test wch-test--bad">{t.error || "It couldn't check."}</p>;
  return (
    <div className="wch-test">
      <p>
        <b>
          {t.matches.length} match{t.matches.length === 1 ? "" : "es"}
        </b>{" "}
        of {t.pulled} pulled
        {t.total > t.pulled ? ` (${t.total} there)` : ""}, in {(t.ms / 1000).toFixed(1)}s.
        {t.ask_note ? ` ${t.ask_note}` : ""}
      </p>
      {t.matches.length ? (
        <ul>
          {t.matches.slice(0, 8).map((m) => (
            <li key={m.id}>
              <a href={m.url} target="_blank" rel="noreferrer">
                {m.key} {m.title}
              </a>
              {m.why ? <small> {m.why}</small> : null}
              {kind === "tasks" && m.on_tasks ? <small className="muted"> · on Tasks already</small> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {t.misses.length ? (
        <details>
          <summary>
            {t.misses.length + t.missed} didn't match
          </summary>
          <ul>
            {t.misses.slice(0, 6).map((m) => (
              <li key={m.key}>
                <a href={m.url} target="_blank" rel="noreferrer">
                  {m.key} {m.title}
                </a>
                <small> {m.why}</small>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

// A watcher's own lines on its page: what it watches and does, as pills, and how its last check went.
export function WatcherAbout({ r }: { r: RoutineRow }) {
  const w = r.watching;
  const s = w?.paused ? `Paused: ${w.paused}` : w?.error ? `Stuck: ${w.error}` : w?.at ? `Checked ${agoText(w.at)}: ${w.count ?? 0} match${w.count === 1 ? "" : "es"}${w.total && w.total > (w.count || 0) ? ` of ${w.total}` : ""}` : r.on ? "Not checked yet: it checks every 2 minutes." : "Off.";
  return (
    <div className="myrt-sec wch-about">
      <p className="myrt-h">Watches</p>
      {r.said ? <p className="wch-said">“{r.said}”</p> : null}
      <div className="wch-lines">
        <div className="wch-line">
          <b>When</b>
          <div>
            {watchPills(r.watch, w?.connector_name).map((p, i) => (
              <span key={i} className={`wch-pill wch-pill--${p.color}`} title={p.q}>
                {p.text}
              </span>
            ))}
          </div>
        </div>
        <div className="wch-line">
          <b>Then</b>
          <div>
            <span className="wch-pill wch-pill--src">{r.kind === "tasks" ? "put each on Tasks" : "start an agent on each"}</span>
            {r.kind === "tasks" && w?.on_tasks != null ? <span className="wch-pill wch-pill--meta">{w.on_tasks} on Tasks now</span> : null}
          </div>
        </div>
      </div>
      <p className={`wch-status${w?.error || w?.paused ? " is-bad" : ""}`}>{s}</p>
      {w?.matches?.length ? (
        <ul className="wch-matches">
          {w.matches.slice(0, 5).map((m) => (
            <li key={m.id}>
              <a href={m.url} target="_blank" rel="noreferrer">
                {m.key} {m.title}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
// Opens New watcher on Routines.
export const openWatcherForm = () => setRoutineUi({ watcher: true, form: null });
