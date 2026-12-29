// What starts a workflow by itself. An automation in the repository says when
// and with what input, and starts nothing on its own: anyone who can push could
// have written it. Its owner turns it on for one checkout, and this machine
// keeps that. From then on every start is of the commit the checkout has at
// that moment: the times, the input, the steps and who does them. While that
// commit has no such schedule, or can't run, it stays on and starts nothing.
// Where a step can change files, it starts only the workflow its owner turned it
// on for or saved since: another commit may be anyone's.
import fs from "node:fs";
import { uuidv7 } from "../../shared/ids.ts";
import { changesFiles, firstStage, nextStart } from "../../shared/pipelines.ts";
import type { Pipeline, PipelineAutomation, PipelineRecord as Run, PipelineSchedule, PipelineScheduleRecord as Schedule } from "../../shared/pipelines.ts";
import type { PipelineHistory } from "../../shared/storage/pipelines.ts";
import type { Start } from "./engine.ts";

type Services = {
  db: () => PipelineHistory;
  // The commit a checkout has now.
  newest: (root: string) => Promise<string>;
  // A definition of that commit, or none when it has nothing there. Another `revision` than that commit is an error.
  definition: (root: string, path: string, revision?: string) => Promise<{ revision: string; definition?: Pipeline }>;
  // Who does each step, by the step's id, or why nobody does one. `before`: whom the schedule has, or is turned on with.
  staff: (definition: Pipeline, root: string, before?: Record<string, string>) => { agents: Record<string, string>; missing: string };
  // The run a start would be, or an error saying what it lacks.
  ready: (a: Start, definition: Pipeline) => Run;
  launch: (r: Run) => Promise<void>;
  // Whether this machine takes a start in its owner's name now: null, or why not.
  permit: (a: Start, by: string) => Promise<{ error: string } | null>;
  changed: () => void;
};

const DAY = 864e5;

// Why a commit's workflow can't start on its schedule, in the page's words.
function lacks(def?: Pipeline, automation?: PipelineAutomation) {
  if (!def) return "The workflow isn't in the newest commit.";
  if (def.problems.length) return def.problems[0];
  if (!automation) return "The schedule isn't in the newest commit.";
  const needs = [...def.needs, ...automation.needs];
  return needs.length ? `Preview only · ${needs.join(", ")}` : "";
}

export function createSchedules({ db, newest, definition, staff, ready, launch, permit, changed }: Services) {
  // As they are on disk. Only this process writes them.
  let kept: Schedule[] | undefined;
  const all = () => kept ??= db().schedules();
  function write(change: (tables: PipelineHistory) => void) {
    change(db());
    kept = undefined;
    changed();
  }
  // The one its automation has now: none, or another, once its owner turned it
  // off, or on again, while it was starting.
  const current = (s: Schedule) => all().find((x) => x.root === s.root && x.path === s.path && x.automation === s.automation);
  function mark(s: Schedule, change: Partial<Schedule>) {
    const now = current(s);
    if (now) write((t) => t.keep({ ...now, ...change }));
  }

  // The one a definition's automation would be, turned on now, or an error saying why it can't be.
  function on(a: Start, by: string, def?: Pipeline): Schedule {
    const { root, workspace, path, revision } = a;
    const automation = def?.automations?.find((x) => x.id === a.id);
    if (!automation || automation.needs.length) throw Error("The selected schedule only supports preview.");
    const first = firstStage(def).id;
    const { agents, missing } = staff(def, root, { ...a.agents, ...a.picks, ...(a.agent ? { [first]: a.agent } : {}) });
    if (missing) throw Error(missing);
    const agent = a.agent || agents[first];
    ready({ ...a, action: "run", input: automation.input, agent, picks: { ...agents, [first]: agent } }, def);
    return {
      id: uuidv7(), root, workspace, path, automation: a.id, name: def.name, revision, crons: automation.crons,
      agent, agents, by, since: new Date().toISOString(), next: nextStart(automation.crons),
      ...(changesFiles(def) ? { digest: def.digest } : {}),
    };
  }
  const drop = (root: string, path: string, automation: string) => write((t) => t.drop(root, path, automation));

  async function turn(a: Start, by: string) {
    if (a.action === "unschedule") drop(a.root, a.path, a.id);
    else {
      const { definition: def } = await definition(a.root, a.path, a.revision);
      const s = on(a, by, def);
      write((t) => t.keep(s));
    }
    return { id: a.id };
  }

  // Take up what the newest commit says of a schedule. Changed times count from
  // now, or from a start that's due already, which still happens when they have
  // it too. A commit with no times to go by leaves the ones it had.
  async function take(s: Schedule) {
    const { revision, definition: def } = await definition(s.root, s.path);
    const automation = def?.automations?.find((a) => a.id === s.automation);
    const change: Partial<Schedule> = { revision };
    if (automation) {
      change.name = def.name;
      const next = nextStart(automation.crons, Math.min(Date.now(), Date.parse(s.next) - 1));
      if (next && automation.crons.join() !== s.crons.join()) Object.assign(change, { crons: automation.crons, next });
    }
    let why = lacks(def, automation) || (changesFiles(def) && def.digest !== s.digest ? "The workflow changes files and has a new version. Turn the schedule off and on again." : "");
    if (!why) {
      const { agents, missing } = staff(def, s.root, s.agents);
      why = missing;
      if (!why) Object.assign(change, { agents, agent: agents[firstStage(def).id] });
    }
    if (current(s)?.id === s.id) mark(s, change);
    if (why) return { why };
    return { def, start: { revision, agent: change.agent, picks: change.agents, input: automation.input } };
  }

  // A commit that can't be read now is read again at the next look.
  async function follow(s: Schedule) {
    try {
      if (await newest(s.root) !== s.revision) await take(s);
    } catch {}
  }

  // Whether the last start came to nothing. One whose run was retried or
  // stopped since is over with.
  const stuck = ({ last }: Schedule) => !!last?.error && (!last.run || db().get(last.run)?.status === "failed");

  // When it starts next, by the clock as it is now. A clock that was ahead for
  // a while left that too far off. One set back by less than a day doesn't
  // bring back a start that has been.
  function upcoming(s: Schedule) {
    const now = Date.now();
    const last = Date.parse(s.last?.at);
    const next = nextStart(s.crons, last > now && last < now + DAY ? last : now);
    return next && next < s.next ? next : s.next;
  }

  async function start(s: Schedule) {
    // The start due now came to nothing. The same trouble as last time keeps
    // its time: its owner has heard of it.
    const missed = (error: string) => mark(s, { last: { at: s.last?.error === error ? s.last.at : s.next, error } });
    const next = nextStart(s.crons);
    const open = db().open(s.root, s.path, s.automation);
    if (open) return mark(s, { next, last: { at: s.next, run: open, skipped: true } });
    // A drive that isn't plugged in: this start waits for it, and says so meanwhile.
    if (!fs.existsSync(s.root)) {
      const error = `No folder at ${s.root}.`;
      if (s.last?.error !== error) missed(error);
      return;
    }
    // Moved on before anything starts: a machine that stops here misses one rather than starting it twice.
    const run = uuidv7();
    mark(s, { next, last: { at: s.next, run } });
    try {
      const { why, def, start } = await take(current(s));
      if (why) throw Error(why);
      const a: Start = { action: "run", id: run, version: 0, root: s.root, workspace: s.workspace, path: s.path, ...start };
      ready(a, def);
      // It can wait for an OK on this machine, so the run begins after it.
      const refused = await permit(a, s.by);
      if (refused) throw Error(refused.error.replace(/^./, (c) => c.toUpperCase()));
      if (current(s)?.id !== s.id) throw Error("The schedule was turned on again first.");
      await launch({ ...ready(a, def), automation: s.automation });
    } catch (e) {
      missed(e.message);
    }
  }

  // Start what's due. One that came due while this machine was off starts once, now.
  const looking = new Set<string>();
  async function tick() {
    await Promise.all(all().map(async (was) => {
      const { id } = was;
      if (looking.has(id)) return;
      looking.add(id);
      try {
        await follow(was);
        const s = current(was);
        if (s?.id !== id) return;
        const next = upcoming(s);
        if (next !== s.next) mark(s, { next });
        else if (Date.parse(next) <= Date.now()) await start(s);
      } finally {
        looking.delete(id);
      }
    }));
  }

  return {
    turn, tick, on, drop,
    keep: (s: Schedule) => write((t) => t.keep(s)),
    // Its owner saved the workflow in the editor: a schedule that ran the one before runs this one, with the agents picked
    // there.
    saved(root: string, was: Pipeline, def: Pipeline, picks: Record<string, string>) {
      for (const s of all().filter((x) => x.root === root && x.path === def.path))
        mark(s, { agents: { ...s.agents, ...picks }, ...(changesFiles(def) && (!changesFiles(was) || s.digest === was.digest) ? { digest: def.digest } : {}) });
    },
    // A run it started that failed before it had a thread, which would have said so.
    failed(r: Run) {
      const s = all().find((s) => s.last?.run === r.id);
      if (s) mark(s, { last: { ...s.last, error: r.error } });
    },
    // As this machine starts: a start it stopped in the middle of.
    recover() {
      for (const s of all()) if (s.last?.run && !db().get(s.last.run)) mark(s, { last: { at: s.last.at, error: "The start was interrupted." } });
    },
    forget: (workspace: string) => write((t) => t.forget(workspace)),
    failing: () => all().filter(stuck),
    // As a checkout is about to be shown.
    follow: (root: string) => Promise.all(all().filter((s) => s.root === root).map(follow)),
    // The ones turned on for a workflow, by automation.
    of(root: string, path: string) {
      return Object.fromEntries(all().filter((s) => s.root === root && s.path === path).map((s) => {
        const { automation, crons, agents, next, last } = s;
        return [automation, { crons, agents, next, last: last?.error && !stuck(s) ? undefined : last } satisfies PipelineSchedule];
      }));
    },
  };
}
