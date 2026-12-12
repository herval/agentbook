// New, on Routines (design/watchers.md, "Making one"), and changing a watcher: one sentence, "every weekday at 9,
// have Claude post a digest" or "watch for this, and do that", read into a setup shown as pills: When (its schedule,
// or what it watches) and Then (who runs it, where, and what it does). What was guessed is underlined; what
// agentbook couldn't place stays yellow, in their words, with what it does meanwhile and the fixes. Every pill opens
// its field below. A watcher's Test runs it once for real and does nothing with what it finds; Turn it on says what
// it'll do first. The full form (RoutineForm.tsx) is a click away, for links and continuing a thread.
import { useEffect, useRef, useState } from "react";
import { getJSON, post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { go } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import type { RoutineRow } from "../../../plugin/shared/api.ts";
import type { RoutineWatch, WatchPart } from "../../../plugin/shared/types.ts";
import { nextCron } from "../../../plugin/shared/cron.ts";
import { runsPerDay, scheduleFrom } from "../../../plugin/shared/routines.ts";
import { everyWords, WATCH_HOURLY, watchPills } from "../../../plugin/shared/watch.ts";
import type { WatchPill } from "../../../plugin/shared/watch.ts";
import { Icon } from "../Icon.tsx";
import { bumpRoutines, formSchedule, formScheduleWords, openRoutineForm, scheduleOfForm, setRoutineUi } from "./routines.ts";
import { SayBox } from "./SayBox.tsx";
import type { Ref } from "./SayBox.tsx";
import { SchedulePicker } from "./SchedulePicker.tsx";
import type { SchedForm } from "./SchedulePicker.tsx";
import type { RoutineForm } from "../../lib/types.ts";

interface Catalog {
  connectors: { id: string; kind: string; name: string; usable: boolean }[];
  tools?: { id: string; kind: string; name: string }[];
  repos: string[];
  workspaces: { id: string; name: string; repo: string | null; folders: { machine: string; path: string }[] }[];
  agents: { id: string; name: string; kind: string; machine: string; online: boolean; model?: string | null }[];
  notes: { id: string; title: string }[];
  pages?: { id: string; title: string }[];
  decider: boolean;
  presets: { id: string; source: string; name: string; said: string }[];
  reader: "rules" | "model";
}
interface Draft {
  said: string;
  kind: "agent";
  name: string;
  watch: RoutineWatch | null;
  schedule: string | null;
  agent: { agent: string | null; root: string | null; workspace: string | null; model: string | null; prompt: string } | null;
  links?: { kind: "page"; id: string }[];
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
  matches: { id: string; key: string; title: string; url: string; why: string | null }[];
  misses: { key: string; title: string; url: string; why: string }[];
  missed: number;
  ask_note: string | null;
  on_turn_on: string;
  now: number;
}
// What's being set up: the reader's draft, as changed here. Either a routine on a schedule (`mode` "schedule",
// `sched` its schedule, null until said), a run each time; or a watcher, a run for each new match. Both runs are an
// agent's. (A code routine or watcher is its agent's to write, with ab_routine_write.)
interface Setup {
  mode: "schedule" | "watch";
  name: string;
  sched: SchedForm | null;
  watch: RoutineWatch | null;
  agent: { agent: string; workspace: string; root: string; prompt: string; model: string | null };
  // Pages picked from @, linked to it; null leaves a saved one's links as they are.
  links: { kind: "page"; id: string }[] | null;
  most: number;
  alsoNow: boolean;
}
const schedOf = (x: string) => {
  try {
    return formSchedule(scheduleFrom(x));
  } catch {
    return null;
  }
};
const setupOf = (d: Pick<Draft, "name" | "watch" | "agent"> & Partial<Pick<Draft, "schedule" | "unsure" | "links">>, prev?: Setup): Setup => ({
  mode: d.watch || !(d.schedule || (d.unsure || []).some((u) => u.field === "schedule")) ? "watch" : "schedule",
  name: d.name || prev?.name || "",
  sched: d.schedule ? schedOf(d.schedule) : null,
  watch: d.watch,
  agent: { agent: d.agent?.agent || prev?.agent.agent || "", workspace: d.agent?.workspace || prev?.agent.workspace || "", root: d.agent?.root || prev?.agent.root || "", prompt: d.agent?.prompt || prev?.agent.prompt || "", model: d.agent?.model || null },
  links: d.links?.length ? d.links : null,
  most: d.watch?.most_an_hour || prev?.most || WATCH_HOURLY,
  alsoNow: !!d.watch?.also_now,
});
// A saved watcher as the form's setup.
const setupOfRow = (r: RoutineRow): Setup =>
  setupOf({ name: r.name, watch: r.watch || null, agent: { agent: r.runs_as || r.agent || null, root: r.root || null, workspace: null, model: r.model || null, prompt: r.prompt || "" } });

export function WatcherForm({ r, onDone }: { r?: RoutineRow | null; onDone: () => void }) {
  const [cat, setCat] = useState<Catalog | null>(null);
  const [said, setSaid] = useState(r?.said || "");
  // What was picked from the box's @ list: its words, and what they stand for.
  const [refs, setRefs] = useState<Ref[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState<Draft | null>(null);
  const [setup, setSetup] = useState<Setup | null>(r ? setupOfRow(r) : null);
  const [guessed, setGuessed] = useState<string[]>(r?.guessed || []);
  const [unsure, setUnsure] = useState<WatchPart[]>(r?.unsure || []);
  const [test, setTest] = useState<TestOut | null>(null);
  const [busy, setBusy] = useState<"" | "read" | "test" | "save">("");
  const [err, setErr] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [focus, setFocus] = useState<string>("");
  useEffect(() => {
    getJSON<Catalog>("/api/watchers/setup").then((c) => setCat(c));
  }, []);
  const readIt = async (text = said, picked = refs) => {
    if (!text.trim()) return;
    setBusy("read");
    setErr("");
    const { ok, data } = await post<Draft>("/api/watchers/read", { said: text, refs: picked }, { quiet: true });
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
  const routine = setup?.mode === "schedule";
  const blocked = !setup
    ? "Say what to run, and when."
    : routine
      ? !setup.sched
        ? "Say when it runs."
        : !setup.agent.agent
          ? "Pick the agent that runs it."
          : !setup.agent.prompt.trim()
            ? "Say what the agent does each time."
            : !setup.name.trim()
              ? "Name it."
              : null
      : !setup.watch
      ? read?.blocked || "What it watches isn't placed yet, so there's nothing to check."
      : !setup.agent.agent
        ? "Pick the agent that runs on each match."
        : !setup.agent.prompt.trim()
          ? "Say what the agent does with each match."
          : !rootFor(setup)
            ? "Pick a workspace with a folder on that agent's machine, for its runs to start in."
            : !setup.name.trim()
              ? "Name it."
              : null;
  const body = (s: Setup) => {
    // Left out (undefined), a saved one's links stay as they are.
    const links = s.links || undefined;
    if (s.mode === "schedule") return { name: s.name.trim(), said: said.trim() || null, guessed, unsure, kind: "agent", schedule: scheduleOfForm(s.sched as RoutineForm), prompt: s.agent.prompt, agent: s.agent.agent, root: rootFor(s) || null, model: s.agent.model, links };
    const watch = { ...s.watch, most_an_hour: s.most, also_now: s.alsoNow };
    return { name: s.name.trim(), said: said.trim() || null, guessed, unsure, schedule: { kind: "watch" }, watch, kind: "agent", prompt: s.agent.prompt, agent: s.agent.agent, root: rootFor(s), model: s.agent.model, links };
  };
  const runTest = async () => {
    if (!setup?.watch) return;
    setBusy("test");
    setErr("");
    const { ok, data } = await post<TestOut>("/api/watchers/test", { kind: "agent", watch: body(setup).watch, rid: r?.id }, { quiet: true });
    setBusy("");
    if (!ok) return setErr(data.error || "The test didn't run.");
    setTest(data);
    return data;
  };
  const turnOn = async () => {
    if (!setup || blocked) return;
    if (!confirm) {
      const t = routine || test || (await runTest());
      if (t) setConfirm(true);
      return;
    }
    setBusy("save");
    const { ok, data } = await post<{ id?: string; name?: string }>(r ? `/api/routines/${encodeURIComponent(r.id)}` : "/api/routines", body(setup), { quiet: true });
    setBusy("");
    if (!ok) return setErr(data.passkey ? "" : data.error || "Something went wrong.");
    toast(r ? "Saved. Its next check uses it." : routine ? `${data.name || "It"} is on. ${firstRun(setup)}` : `${data.name || "It"} is on. It checks every 2 minutes.`);
    onDone();
    bumpRoutines();
    if (!r && data.id) go(`#/routines/${encodeURIComponent(data.id)}`);
  };
  const fix = (u: WatchPart, x: { label: string; set?: Record<string, unknown> }) => {
    const set = x.set || {};
    const drop = () => setUnsure((list) => list.filter((y) => y !== u));
    if (set.write_check) return writeCheck();
    if (typeof set.schedule === "string") {
      const sched = schedOf(set.schedule);
      change("schedule", (s) => ({ ...s, mode: "schedule", sched }));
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
    if (/^rephrase/i.test(x.label)) return box.current?.querySelector("textarea")?.focus();
    setFocus(u.field.startsWith("watch") ? "watch.query" : u.field);
  };
  // What only a check can watch: an agent of theirs writes the watcher, check and all, and its OK comes to them.
  const writeCheck = async () => {
    const a = (setup?.agent.agent && agentOf(setup.agent.agent)) || cat?.agents.find((x) => x.online) || cat?.agents[0];
    if (!a) return setErr("You have no agent to write it: connect a machine with one first.");
    const then = setup?.agent.prompt.trim();
    const prompt = [
      `Make me a watcher with ab_routine_write, from what I asked: “${said.trim()}”.`,
      `What it watches isn't on GitHub or Linear, so give it a check: watch: { source: "check", query: "<what it checks, in a few words>", check: { code, reach, every, machine } }. The check's code runs on my machine named in \`machine\` (where the thing it checks is), with no model, every \`every\` seconds, and returns { matches: [{ id, title }] }: one match for each thing that's true now, an empty list when nothing is. Name in reach only the commands or tools it needs.`,
      `What happens on a new match is the routine's: kind "agent" with a prompt (a run, in a new thread, for each new match)${then ? `, here: “${then}”` : ""}, or kind "code" (ctx.event says what started and stopped matching).`,
      "Try it with test: true before you save it. I'll OK it on agentbook.",
    ].join("\n\n");
    setBusy("save");
    const { ok, data } = await post<{ error?: string }>("/api/launch", { prompt, agent: a.id }, { quiet: true });
    setBusy("");
    if (!ok) return setErr(data.error || "The agent didn't start.");
    toast(`${a.name} is writing the check. You'll be asked to OK it.`);
    onDone();
  };
  const guess = (field: string) => guessed.some((g) => g === field || field.startsWith(`${g}.`) || g.startsWith(`${field}.`));
  const pill = (p: WatchPill, i: number) => (
    <button key={`${p.field}:${i}`} type="button" className={`wch-pill wch-pill--${p.color}${guess(p.field) ? " is-guess" : ""}${focus === p.field ? " is-on" : ""}`} title={p.q ? `${p.q}${guess(p.field) ? " · guessed" : ""}` : guess(p.field) ? "Guessed" : undefined} onClick={() => setFocus(focus === p.field ? "" : p.field)}>
      {p.text}
    </button>
  );
  const thenPills = (s: Setup): WatchPill[] => {
    const a = agentOf(s.agent.agent);
    return [
      { field: "agent.agent", text: a ? a.name : "an agent", color: "who" },
      ...(a ? [{ field: "agent.agent", text: a.machine, color: "who" as const }] : []),
      { field: "agent.workspace", text: wsOf(s.agent.workspace)?.name || (rootFor(s) ? rootFor(s).split("/").pop() : s.mode === "schedule" ? "its home folder" : "a workspace"), color: "cond" },
      { field: "agent.prompt", text: s.agent.prompt ? (s.agent.prompt.length > 70 ? `${s.agent.prompt.slice(0, 69)}…` : s.agent.prompt) : "says what to do", color: "cond" },
      ...(s.mode === "schedule"
        ? [{ field: "agent.thread", text: "a new thread each run", color: "meta" as const }]
        : [
            { field: "agent.thread", text: "a new thread for each", color: "meta" as const },
            { field: "watch.most_an_hour", text: `at most ${s.most} an hour`, color: "meta" as const },
          ]),
    ];
  };
  const fields = setup ? (
    <dl className="rtf-grid wch-fields">
      <dt>Name</dt>
      <dd>
        <input className="wch-in" value={setup.name} maxLength={80} placeholder="PRs in storefront that touch billing" onChange={(e) => change("name", (s) => ({ ...s, name: e.target.value }))} />
      </dd>
      {routine ? (
        <>
          <dt>When</dt>
          <dd>
            <SchedulePicker f={setup.sched || formSchedule(null)} on={focus === "schedule"} set={(p) => change("schedule", (x) => ({ ...x, sched: { ...(x.sched || formSchedule(null)), ...p } }))} />
          </dd>
        </>
      ) : (
        <>
      <dt>Watches</dt>
      {setup.watch?.source === "check" && setup.watch.check ? (
        <dd>
          <p className="wch-note">
            A check every {everyWords(setup.watch.check.every)}
            {setup.watch.check.machine ? ` on ${setup.watch.check.machine}` : ""}
            {setup.watch.query ? `: ${setup.watch.query}` : ""}.
          </p>
          <small className="rtf-help">Its code is its agent's to change: ask in its thread.</small>
        </dd>
      ) : (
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
      )}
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
        </>
      )}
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
          <option value="">{routine ? "Its home folder" : "Pick a workspace…"}</option>
          {(cat?.workspaces || []).map((w) => (
            <option key={w.id} value={w.id} disabled={!!setup.agent.agent && !w.folders.some((f) => f.machine === agentOf(setup.agent.agent)?.machine)}>
              {w.name}
            </option>
          ))}
        </select>
        {rootFor(setup) ? <small className="rtf-help">Each run starts in {rootFor(setup)}.</small> : routine ? <small className="rtf-help">None: each run starts in its machine's home folder.</small> : null}
      </dd>
      <dt>Does</dt>
      <dd>
        <textarea className={`rtf-prompt${focus === "agent.prompt" ? " is-on" : ""}`} rows={3} placeholder="Review it against our style guide, and post what you'd change." value={setup.agent.prompt} onChange={(e) => change("agent.prompt", (s) => ({ ...s, agent: { ...s.agent, prompt: e.target.value } }))} />
        <small className="rtf-help">{routine ? "Each run starts a new thread with these words." : "Each run gets the match it's for (its title and link), apart from these words."}</small>
      </dd>
      {routine ? null : (
        <>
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
        <h2>{r ? "Change this watcher" : "New"}</h2>
        {r ? null : (
          <button className="btn btn--line btn--sm" type="button" onClick={() => (onDone(), openRoutineForm(null))}>
            Fill in a form instead
          </button>
        )}
      </div>
      <div className="wch-say" ref={box}>
        <SayBox
          value={said}
          refs={refs}
          cat={cat}
          placeholder={r ? "Watch for PRs in storefront that touch billing, and have Claude review them" : "Every weekday at 9, have Claude post a digest of what my agents did. Or: watch for PRs in storefront that touch billing, and have Claude review them."}
          label="What to run, and when"
          autoFocus={!r}
          onChange={(text, picked) => (setSaid(text), setRefs(picked))}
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
      {setup ? null : <small className="say-hint">Type @ to name one of your agents, machines, workspaces, repos, connectors, notes or pages.</small>}
      {!setup && cat?.presets.length ? (
        <div className="wch-presets">
          <small className="muted">Or start from</small>
          {cat.presets.map((p) => (
            <button key={p.id} type="button" className="pill" onClick={() => (setSaid(p.said), setRefs([]), readIt(p.said, []))}>
              {p.name}
            </button>
          ))}
        </div>
      ) : null}
      {cat && !cat.connectors.length && setup?.mode === "watch" ? (
        <p className="wch-note">
          Nothing can be watched yet: connect GitHub or Linear on <a href="#/connectors">Connectors</a> first.
        </p>
      ) : null}
      {setup ? (
        <div className="wch-lines">
          <div className="wch-line">
            <b>When</b>
            <div>{routine ? (setup.sched ? pill({ field: "schedule", text: formScheduleWords(setup.sched as RoutineForm), color: "src" }, 0) : <span className="wch-pill wch-pill--yellow">when it runs isn't said yet</span>) : setup.watch ? watchPills(setup.watch, conn?.name).map(pill) : <span className="wch-pill wch-pill--yellow">nothing it can watch yet</span>}</div>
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
      {test ? <TestResult t={test} /> : null}
      {confirm && (test || routine) && !blocked ? (
        <div className="wch-confirm">
          <p>
            <b>Turn it on?</b> {routine ? `${agentOf(setup.agent.agent)?.name || "Its agent"} on ${agentOf(setup.agent.agent)?.machine || "its machine"} runs it ${formScheduleWords(setup.sched as RoutineForm)}, each time in a new thread${rootFor(setup) ? `, in ${rootFor(setup)}` : ""}. ${firstRun(setup)}` : test?.on_turn_on}
          </p>
        </div>
      ) : null}
      {err ? <p className="rtf-err">{err}</p> : null}
      <div className="rtf-foot">
        <small>{blocked || (routine ? "Each run starts a new thread, as the agent you picked." : "Each new match starts a run, as the agent you picked.")}</small>
        <button className="btn btn--line" type="button" onClick={onDone}>
          Cancel
        </button>
        {routine ? null : (
          <button className="btn btn--line" type="button" disabled={!setup?.watch || busy === "test"} onClick={runTest}>
            <Icon name="play" />
            {busy === "test" ? "Testing…" : "Test"}
          </button>
        )}
        <button className="btn btn--dark" type="button" disabled={!!blocked || !!busy} onClick={turnOn}>
          {busy === "save" ? "Turning on…" : confirm ? "Yes, turn it on" : r ? "Save" : "Turn it on"}
        </button>
      </div>
    </section>
  );
}

// When a routine on a schedule first runs, and what that costs: "Its first run is Mon 09:00, about 5 model runs a
// week." A manual one runs when you press Run.
function firstRun(s: Setup | null): string {
  if (!s?.sched) return "";
  try {
    const sc = scheduleFrom(scheduleOfForm(s.sched as RoutineForm));
    if (sc.kind === "manual") return "It runs only when you press Run.";
    const at = sc.kind === "cron" ? nextCron(sc.expr) : sc.kind === "every" ? new Date(Date.now() + sc.everyMs).toISOString() : null;
    const per = runsPerDay(sc);
    const when = at ? new Date(at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "";
    const n = per >= 1 ? Math.round(per) : 0;
    return `${when ? `Its first run is ${when}` : "It runs on its schedule"}${per ? `, about ${n ? `${n} model run${n === 1 ? "" : "s"} a day` : `${Math.round(per * 7)} model run${Math.round(per * 7) === 1 ? "" : "s"} a week`}` : ""}.`;
  } catch {
    return "";
  }
}

// What a test found: how many matched of how many it pulled, each match and why, the first few that didn't and the
// condition each failed.
function TestResult({ t }: { t: TestOut }) {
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
            <span className="wch-pill wch-pill--src">{r.kind === "agent" ? "start a run for each new match" : "run its code on what starts or stops matching"}</span>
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
