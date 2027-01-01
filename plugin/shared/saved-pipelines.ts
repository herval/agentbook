// Pipelines as agentbook keeps them: in its page's own database, one record for each however many machines have its
// workspace, with a version for every time it was saved or imported. One that's in a repository is read there as it's
// imported, and again only when its person looks for a newer one: no list, map or run waits for a machine to read files.
// A version never changes once it's made. The one in use is what Run and the pipeline's schedules start, and going back
// to an older one is using that again. Records travel to their person's other pages as pages do (server/records.ts).
import type { Pipeline } from "./pipelines.ts";
import type { Iso, State } from "./types.ts";

export interface SavedPipeline {
  id: string;
  owner: string;
  workspace: string;
  // The version in use, by its id.
  live: string;
  feed?: boolean;
  // A converted checkout flow keeps the same runner key and version ids.
  // The source revision set is frozen, so a rollback never guesses which
  // version the previous editor had in use. No new clock is created.
  previous?: { source: string; live: string; versions: string[] };
  generation?: number;
  serial?: number;
  flow_home?: string | null;
  archived?: boolean;
  // Where it is in the repository, for one that was imported: "….agents/pipelines/review/factory.yaml".
  path?: string;
  // Which agent does a step, where its person picked one of several of its kind: by the machine (its id on their
  // account, or its name here), then the step's id. What's in the repository doesn't say: others read that.
  picks?: Record<string, Record<string, string>>;
  created: Iso;
  machine?: string | null;
  changed?: Iso;
  alias?: string;
}
// The commit a version was imported from. `at`: when the pipeline's files last changed there, by that commit. `digest`: of
// what's in them, so the same files in another commit or on another branch are the same version.
export type PipelineOrigin = { commit: string; at: Iso; digest: string; subject?: string; branch?: string };
export interface PipelineVersion {
  id: string;
  pipeline: string;
  v: number;
  at: Iso;
  from?: PipelineOrigin;
  definition: Pipeline;
}

export type PipelineOp =
  // One made, or changed: a new version, which is in use from then on, who does its steps on the machines `picks` names, or
  // the workspace it's in.
  | { t: "pipeline.save"; pid: string; owner: string; workspace: string; path?: string; version?: { id: string; definition: Pipeline; from?: PipelineOrigin }; picks?: SavedPipeline["picks"]; machine?: string | null; feed?: boolean; adopt?: { home: string | null }; archived?: boolean }
  // Another of its versions in use.
  | { t: "pipeline.use"; pid: string; version: string }
  // Deleted for good, with all of its versions.
  | { t: "pipeline.remove"; pid: string; machine?: string | null };

type Kept = Pick<State, "pipelines" | "pipeline_versions">;
// The oldest go past this many, never the one in use.
export const VERSIONS_KEPT = 100;
// Oldest first.
export const versionsOf = ({ pipeline_versions }: Kept, pid: string) => pipeline_versions.filter((v) => v.pipeline === pid);
export function liveOf(state: Kept, p: SavedPipeline): PipelineVersion | undefined {
  return state.pipeline_versions.find((v) => v.pipeline === p.id && v.id === p.live) || versionsOf(state, p.id).at(-1);
}

// What a repository has of a pipeline that was imported from it: a newer version than any that was imported, if it is one.
// Files that say the same as an imported version aren't new, whichever commit has them, and neither is a commit from before
// the last one that was imported: a machine's checkout can be behind.
export function isNewer(mine: Pick<PipelineVersion, "from">[], found: { digest?: string; at?: string }): boolean {
  const from = mine.flatMap((v) => v.from || []);
  return !!found.digest && !!found.at && !from.some((x) => x.digest === found.digest) && from.every((x) => Date.parse(found.at!) >= Date.parse(x.at));
}

export function applyPipeline(state: Kept, op: PipelineOp, now: Iso): void {
  switch (op.t) {
    case "pipeline.save": {
      const { pid, owner, workspace, path, version, picks } = op;
      if (!state.pipelines[pid] && !version) break;
      const p = state.pipelines[pid] ||= { id: pid, owner, workspace, live: "", created: now };
      if (op.adopt && !p.generation) {
        p.flow_home = op.adopt.home;
        p.generation = 1;
        if (p.live) p.previous = { source: "pipeline:" + (p.alias || pid), live: p.live, versions: versionsOf(state, pid).map((v) => v.id) };
      } else if (p.generation && (version || picks || op.archived !== undefined || p.workspace !== workspace)) p.generation++;
      if (op.archived !== undefined) p.archived = op.archived;
      Object.assign(p, { workspace, ...(path ? { path } : {}) });
      if (typeof op.feed === "boolean") p.feed = op.feed;
      if (picks) p.picks = Object.fromEntries(Object.entries({ ...p.picks, ...picks }).filter(([, agents]) => Object.keys(agents).length));
      if (!version) break;
      const mine = versionsOf(state, pid);
      const { id, definition, from } = version;
      state.pipeline_versions.push({ id, pipeline: pid, v: 1 + Math.max(0, ...mine.map((x) => x.v)), at: now, ...(from ? { from } : {}), definition });
      p.live = id;
      if (p.generation) break;
      const old = new Set(mine.slice(0, Math.max(0, mine.length + 1 - VERSIONS_KEPT)));
      if (old.size) state.pipeline_versions = state.pipeline_versions.filter((x) => !old.has(x));
      break;
    }
    case "pipeline.use": {
      const p = state.pipelines[op.pid];
      if (p && p.live !== op.version && versionsOf(state, op.pid).some((x) => x.id === op.version)) {
        p.live = op.version;
        if (p.generation) p.generation++;
      }
      break;
    }
    case "pipeline.remove": {
      if (state.pipelines[op.pid]?.generation) {
        state.pipelines[op.pid].archived = true;
        state.pipelines[op.pid].generation++;
        break;
      }
      delete state.pipelines[op.pid];
      state.pipeline_versions = state.pipeline_versions.filter((v) => v.pipeline !== op.pid);
      break;
    }
    default:
      op satisfies never;
  }
}
