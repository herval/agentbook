// What starts a pipeline by itself. One that's kept says when, and with what input, and starts nothing on its own: its
// owner turns it on for a checkout, and this machine keeps that with the version they signed, whole. Every start from then
// on is of that version, whatever became of the pipeline since, until they sign another one, which the page has them do as
// they save the pipeline or put another version in use.
import fs from "node:fs";
import { uuidv7 } from "../../shared/ids.ts";
import { readPipeline } from "../../shared/pipeline-draft.ts";
import { nextStart } from "../../shared/pipelines.ts";
import type { Pipeline, PipelineRecord as Run, PipelineSchedule, PipelineScheduleRecord as Schedule } from "../../shared/pipelines.ts";
import type { PipelineHistory } from "../../shared/storage/pipelines.ts";
import type { Start } from "./engine.ts";

type Services = {
  db: () => PipelineHistory;
  // The run a start would be, or an error saying what it lacks.
  ready: (a: Start, definition: Pipeline) => Run;
  prepare: (r: Run) => void;
  pin: (r: Run) => Promise<void>;
  launch: (r: Run, previous?: Run) => Promise<void>;
  // Whether this machine takes a start in its owner's name now: null, or why not.
  permit: (a: Start, by: string) => Promise<{ error: string } | null>;
  changed: () => void;
};

const DAY = 864e5;
// What one from before agentbook kept pipelines says from then on, whatever its last start came to: it starts nothing.
const TO_IMPORT = "Import the pipeline, then turn the schedule on again.";

export function createSchedules({ db, ready, prepare, pin, launch, permit, changed }: Services) {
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
  const current = (s: Schedule) => all().find((x) => x.root === s.root && x.pipeline === s.pipeline && x.automation === s.automation);
  function mark(s: Schedule, change: Partial<Schedule>) {
    const now = current(s);
    if (now) write((t) => t.keep({ ...now, ...change }));
  }

  // The ones of a pipeline that are on in a checkout from now on, all of one version, or an error saying why one can't be.
  // The rest are off. With no definition nothing is turned on: the ones that are, of those named, stay as they were signed.
  // `path`: the pipeline's file, whose schedules from before agentbook kept pipelines these replace.
  function turn(a: Start, by: string) {
    const { root, workspace, pipeline, v, path, on = [], agent } = a;
    const had = all().filter((s) => s.root === root && (s.pipeline === pipeline || (!s.definition && s.pipeline === path)));
    if (!a.definition) {
      write((t) => t.replace(had.filter((s) => !s.definition || !on.includes(s.automation)), []));
      return { id: a.id };
    }
    const definition = readPipeline(a.definition);
    const next = on.map((id): Schedule => {
      const automation = definition.automations?.find((x) => x.id === id);
      if (!automation || automation.needs.length) throw Error(automation ? `The schedule needs ${automation.needs.join(", ")}.` : `${definition.name} has no such schedule.`);
      const { crons, input } = automation;
      const { agents } = ready({ ...a, action: "run", input }, definition);
      const was = had.find((s) => s.definition && s.automation === id);
      return {
        id: uuidv7(), root, workspace, pipeline, v, automation: id, name: definition.name, definition, crons, input, agent, agents, by, since: new Date().toISOString(),
        // Changed times count from now, or from a start that's due already, which still happens when they have it too.
        next: was?.claim ? nextStart(crons) : was?.crons.join() === crons.join() ? was.next : nextStart(crons, was ? Math.min(Date.now(), Date.parse(was.next) - 1) : undefined),
        ...(was?.claim ? { last: { at: was.next, error: "The schedule was turned on again first." } } : was?.last && !was.last.error ? { last: was.last } : {}),
      };
    });
    write((t) => t.replace(had, next));
    return { id: a.id };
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
    const next = nextStart(s.crons);
    if (db().occurred(s)) return mark(s, { next, claim: undefined });
    const open = db().open(s.root, s.pipeline, s.automation);
    const old = open && db().get(open);
    const skip = () => write((t) => t.missed(current(s), { ...s, next, claim: undefined, last: { at: s.next, run: open, skipped: true } },
      old?.status === "waiting" ? "The previous approval changed." : "The previous run was still working.", false));
    if (old && old.status !== "waiting") return skip();
    const missed = (error: string, retry = false) => {
      const last = { at: s.last?.error === error ? s.last.at : s.next, error };
      if (retry) mark(s, { claim: undefined, last });
      else write((t) => t.missed(current(s), { ...s, next, claim: undefined, last }, error, true));
    };
    // A disconnected drive keeps the due instant until the folder returns.
    if (!fs.existsSync(s.root)) {
      const error = `No folder at ${s.root}.`;
      if (s.last?.error !== error) missed(error, true);
      return;
    }
    const id = uuidv7();
    mark(s, { claim: id });
    const valid = () => current(s)?.id === s.id && current(s).claim === id && current(s).next === s.next;
    let r: Run;
    try {
      const { root, workspace, pipeline, v, input, agent, agents: picks, definition } = s;
      const a: Start = { action: "run", id, version: 0, root, workspace, pipeline, v, input, agent, picks };
      ready(a, definition);
      const refused = await permit({ ...a, definition }, s.by);
      if (!valid()) return;
      if (refused) throw Error(refused.error.replace(/^./, (c) => c.toUpperCase()));
      if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw Error(`No folder at ${root}.`);
      if (old && db().get(old.id)?.version !== old.version) return skip();
      r = { ...ready(a, definition), automation: s.automation };
      await pin(r);
      if (!valid()) return;
      if (old && db().get(old.id)?.version !== old.version) return skip();
      prepare(r);
      write((t) => t.admit(r, old || undefined, { schedule: s, next }));
    } catch (e) {
      if (valid()) missed(e.message);
      return;
    }
    await launch(r, old || undefined);
  }

  // Start what's due. One that came due while this machine was off starts once, now.
  const looking = new Set<string>();
  async function tick() {
    await Promise.all(all().map(async (s) => {
      if (!s.definition || looking.has(s.id)) return;
      looking.add(s.id);
      try {
        const next = upcoming(s);
        if (next !== s.next) mark(s, { next });
        else if (Date.parse(next) <= Date.now()) await start(s);
      } finally {
        looking.delete(s.id);
      }
    }));
  }

  return {
    turn, tick,
    // A run it started that failed before it had a thread, which would have said so.
    failed(r: Run) {
      const s = all().find((s) => s.last?.run === r.id);
      if (s) mark(s, { last: { ...s.last, error: r.error } });
    },
    // As this machine starts: a start it stopped in the middle of, and one from before agentbook kept pipelines.
    recover() {
      for (const s of all()) {
        if (!s.definition) {
          if (s.last?.error !== TO_IMPORT) mark(s, { last: { at: new Date().toISOString(), error: TO_IMPORT } });
        } else if (s.claim) {
          const error = "The start was interrupted.";
          write((t) => t.missed(s, { ...s, claim: undefined, next: nextStart(s.crons), last: { at: s.next, error } }, error, true));
        }
        else if (s.last?.run && !db().get(s.last.run)) mark(s, { last: { at: s.last.at, error: "The start was interrupted." } });
      }
    },
    forget: (what: "workspace" | "pipeline", id: string) => write((t) => t.forget(what, id)),
    failing: () => all().filter(stuck),
    // The ones that are on, as the page shows them.
    on: () => all().filter((s) => s.definition).map((s): PipelineSchedule => {
      const { pipeline, v, root, automation, crons, next, last } = s;
      return { pipeline, v, root, automation, crons, next, ...(last && (!last.error || stuck(s)) ? { last } : {}) };
    }),
  };
}
