// Settings › Stats (../stats.ts): your threads on every machine of yours, read once and kept for five minutes, as
// each range and time zone is worked out from the same reading.

import { STATS_RANGES } from "../../plugin/shared/api.ts";
import type { StatsRange } from "../../plugin/shared/api.ts";
import type { Device } from "../relay.ts";
import { workspacesOf } from "../feed.ts";
import { gather, once, statsOf } from "../stats.ts";
import type { StatPost, StatStore, StatThread } from "../stats.ts";
import { fail, queryRoute, str } from "../core/http.ts";
import type { Viewer } from "../core/http.ts";
import { isOwner } from "../core/refs.ts";
import { log, relay, state, work } from "../core/state.ts";
import { titleOf } from "./cli.ts";
import { viewForReq } from "./views.ts";

const KEEP_MS = 5 * 60e3;
const kept = new Map<string, { at: number; threads: Promise<StatThread[]> }>();

async function read(req: Viewer): Promise<StatThread[]> {
  const began = performance.now();
  const places = workspacesOf(viewForReq(req));
  const by = new Map<Device, StatPost[]>();
  for (const D of relay.devices.values()) {
    if (!isOwner(req, D)) continue;
    // Every machine's copy of a thread they share (allPosts has one's): once() takes the fullest.
    // Not a pipeline's run: what was done in it is its steps' threads'.
    const posts = Object.values(D.store.state.sessions).filter((s) => !s.pipeline).map((s): StatPost => {
      const [id, agent] = [relay.idOf(D, s.id), D.store.state.agents[s.agent]];
      return {
        id,
        s,
        title: titleOf(s),
        agent: agent ? { id: relay.idOf(D, s.agent), name: agent.name } : null,
        model: s.model || null,
        workspaces: places.of({ id }).map((w) => state.workspaces[w]?.name).filter(Boolean),
      };
    });
    if (posts.length) by.set(D, posts);
  }
  const out: StatThread[] = [];
  for (const [D, posts] of by) out.push(...(await gather(D.store.state as StatStore, posts, (post) => work.spent(D, post))));
  const threads = once(out);
  log("stats:", `${threads.length} threads read in ${Math.round(performance.now() - began)} ms`);
  return threads;
}

queryRoute("/api/q/stats", async (req, res, { query }) => {
  const uid = req.user?.id;
  if (!uid) return fail(res, 403, "Sign in to see your stats.");
  const range = (STATS_RANGES as readonly string[]).includes(query.get("range") || "") ? (query.get("range") as StatsRange) : "30";
  let had = kept.get(uid);
  if (!had || Date.now() - had.at > KEEP_MS) {
    had = { at: Date.now(), threads: read(req) };
    kept.set(uid, had);
    const mine = had;
    // Gone from memory once it's old, and at once when it couldn't be read.
    const drop = () => kept.get(uid) === mine && kept.delete(uid);
    setTimeout(drop, KEEP_MS).unref();
    mine.threads.catch(drop);
  }
  return statsOf(await had.threads, range, str(query.get("tz"), 60));
});
