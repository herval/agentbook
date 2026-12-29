// How many steps a thread took from its start, how many of them failed and how long it worked (shared/tally.ts).
//
// agentbook-cli follows a thread from where it finds it: of a long Claude Code transcript it reads the newest part
// (transcript.ts's FIRST_READ), and of a Codex thread it hears what Codex says from then on. So what a thread did
// before that is counted apart, or each restart would leave it with only its latest steps:
// - A transcript's older part is read here, in the background, resting longer than it works. What it came to is kept
//   (storage/work.ts), with how far it was read, so the next start only counts what was added since.
// - Codex has its threads' history (codex.ts), and counts them from that.
// The threads nobody is on, whose numbers an agentbook from before this may have cut short, are counted again once each.

import fs from "node:fs";
import path from "node:path";
import { WorkTables } from "../shared/storage/work.ts";
import type { Counted } from "../shared/storage/work.ts";
import type { Store } from "../shared/store.ts";
import type { Session } from "../shared/types.ts";
import { NONE, plus, saidOf, tallyOf } from "../shared/tally.ts";
import type { Tally } from "../shared/tally.ts";
import { plural } from "../shared/text.ts";
import { eachLine, REST } from "./log-tokens.ts";
import type { Runtime } from "./runtimes/runtime.ts";
import { counting, FIRST_READ } from "./transcript.ts";
import type { Midway } from "./transcript.ts";

const START_MS = () => Number(process.env.AGENTBOOK_FILL_MS || 30e3); // after agentbook-cli starts, before it counts
// The lines of a transcript that count: its tool calls, the results that say one failed, and how long each turn took.
const COUNT = ['"type":"tool_use"', '"is_error":true', '"turn_duration"'];

// What the lines of a transcript that begin at byte `from` or later, and before byte `to`, come to. `since`: when a side
// thread was made: what's from before that is the conversation it was made from.
export async function tallyIn(file: string, { from = 0, to = Infinity, since = null, rest }: { from?: number; to?: number; since?: string | null; rest?: number } = {}): Promise<Tally> {
  const part = counting(file, { midway: from > 0, since });
  await eachLine(file, COUNT, part.line, { from, to, rest });
  return part.tally();
}

interface CountsOpts {
  store: Store;
  // A Claude Code thread's transcript, and whether a digest follows it (transcript.ts).
  locate: (s: Session) => string | null;
  following: (s: Session) => boolean;
  runtimeOf: (s: Session) => Runtime | null;
  log?: (line: string) => void;
  // How many times as long as it worked it rests (log-tokens.ts).
  rest?: number;
}

export function createCounts({ store, locate, following, runtimeOf, log = () => {}, rest = REST }: CountsOpts) {
  const { state } = store;
  const tables = store.storage.use(WorkTables, store.scope);

  // Numbers worked out later go on the thread as of when it last moved: they don't bring it up its person's feed.
  function save(post: string, t: Tally, files?: number): void {
    const s = state.sessions[post];
    if (!s || s.off) return;
    const was = saidOf(s);
    const stats = { ...s.stats, steps: t.steps, errors: t.errors, worked_ms: t.worked, ...(files ? { files } : {}) };
    if (JSON.stringify([was, s.stats]) === JSON.stringify([t, stats])) return;
    store.ingest({ t: "session.snapshot", post, stats, ...(Object.keys(t.skills).length ? { skill_uses: t.skills } : {}), ...(Object.keys(t.mcps).length ? { mcp_uses: t.mcps } : {}), at: s.updated });
  }

  // What a thread's transcript comes to before byte `to`: what was kept of it, and what was added since.
  async function upTo(s: Session, file: string, to: number, since: string | null): Promise<Tally> {
    const name = path.basename(file); // its folder changes as its session moves to a worktree
    const had = tables.counted(s.id);
    const kept = had?.file === name && had.to <= to ? had : null;
    if (kept?.to === to) return kept.tally;
    const tally = plus(kept?.tally || NONE, await tallyIn(file, { from: kept?.to || 0, to, since, rest }));
    if (state.sessions[s.id]) tables.keepCounted(s.id, { file: name, to, tally });
    return tally;
  }

  // One thing at a time, the threads being followed first.
  let turn: Promise<unknown> = new Promise((r) => setTimeout(r, START_MS()).unref?.());
  function midway(s: Session, d: Midway): void {
    const { file, from, since } = d;
    turn = turn.then(async () => {
      if (d.from !== from || !state.sessions[s.id]) return; // its transcript was written over, or it's gone
      const before = await upTo(s, file, from, since);
      if (d.from !== from) return;
      d.before = before;
      save(s.id, plus(before, tallyOf(d)));
    }).catch((e) => log(`steps of ${s.id}: ${e.message}`));
  }

  // The rest, once each, the latest first.
  async function fillIn(): Promise<void> {
    const began = Date.now();
    let n = 0;
    for (const { id } of Object.values(state.sessions).sort((a, b) => String(b.updated).localeCompare(String(a.updated)))) {
      await turn;
      const s = state.sessions[id];
      if (!s || s.cloud || s.off || tables.counted(id) || following(s)) continue;
      if (await recount(s).catch((e): boolean => (log(`steps of ${id}: ${e.message}`), false))) n++;
    }
    if (n) log(`counted the steps of ${plural(n, "thread")} from their start, in ${Math.round((Date.now() - began) / 1000)} s`);
  }
  async function recount(s: Session): Promise<boolean> {
    const rt = runtimeOf(s);
    if (rt?.recount) {
      const began = performance.now();
      const done = await rt.recount(s.id);
      if (done && state.sessions[s.id]) tables.keepCounted(s.id, { tally: saidOf(state.sessions[s.id]) });
      await new Promise((r) => setTimeout(r, rest * (performance.now() - began)));
      return done;
    }
    const file = rt?.id === "claude-code" ? locate(s) : null;
    const size = file ? (await fs.promises.stat(file)).size : 0;
    if (size <= FIRST_READ) return false; // read whole each time
    // In the two parts a digest made now would begin between, so one made later goes on from here.
    const to = size - FIRST_READ + 1;
    const since = s.side_at || null;
    const all = plus(await upTo(s, file, to, since), await tallyIn(file, { from: to, since, rest }));
    // One that has more was counted from a transcript that said more.
    if (!following(s) && all.steps > saidOf(state.sessions[s.id] || s).steps) save(s.id, all);
    return true;
  }

  return { midway, fillIn, save };
}
