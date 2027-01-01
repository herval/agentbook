// Watchers' form (design/watchers.md, "Making one"): the sentence read into a setup, checked against
// what's the person's, and Test, which runs one once and changes nothing. Saving one is a routine's write
// (api/routines.ts), as anything else that runs.

import { githubRepo } from "../../plugin/shared/prs.ts";
import { isListed } from "../../plugin/shared/runtimes.ts";
import { PRESETS, watchFrom } from "../../plugin/shared/watch.ts";
import { relay, state } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import { ownerOf } from "../core/refs.ts";
import { apis, connectors } from "../core/services.ts";
import { readSentence } from "../watch-reader.ts";
import { readFlow } from "../flow-reader.ts";
import type { Catalog, ModelAsk } from "../watch-reader.ts";
import * as github from "../integrations/connectors/github.ts";

const ASKER = { post: null, agent: null, workspaces: [], via: "agentbook" as const };
// Each person's GitHub repos, kept a few minutes: what "in storefront" is checked against.
const REPOS_MS = 5 * 60e3;
const reposKept = new Map<string, { at: number; list: string[] }>();
async function reposOf(uid: string): Promise<string[]> {
  const mine = Object.values(state.workspaces || {}).filter((w) => w.owner === uid).map((w) => githubRepo(w.repo)?.slug).filter(Boolean);
  const kept = reposKept.get(uid);
  if (kept && Date.now() - kept.at < REPOS_MS) return [...new Set([...mine, ...kept.list])];
  const key = connectors.keyFor(uid, "github");
  let list: string[] = [];
  if (key) {
    try {
      list = (await Promise.race([github.repos(key), new Promise<never>((_, no) => setTimeout(() => no(new Error("slow")), 8000).unref?.())])).repos.map((r) => r.slug);
      reposKept.set(uid, { at: Date.now(), list });
    } catch {}
  }
  return [...new Set([...mine, ...list])];
}
// What's the person's, for the reader and the box's @ list: their connectors a watcher can use (and every other one),
// repos, workspaces (and their folders on each machine), agents, notes, pages, and whether a decider is on.
export async function catalogOf(uid: string): Promise<Catalog> {
  const devices = [...relay.devices.values()].filter((D) => ownerOf(D)?.id === uid);
  const checkouts = devices.flatMap((D) => (relay.infoOf(D).folders?.folders || []).map((f) => ({ machine: D.name, path: f.root, remote: f.remote })));
  const listed = apis.list(uid, ASKER).apis;
  return {
    connectors: connectors.watchable(uid).map(({ id, kind, name, usable }) => ({ id, kind, name, usable })),
    repos: await reposOf(uid),
    workspaces: Object.values(state.workspaces || {})
      .filter((w) => w.owner === uid)
      .map((w) => ({ id: w.id, name: w.name, repo: w.repo || null, folders: [...(w.folders || []), ...checkouts.filter((f) => w.repo && f.remote === w.repo && !(w.folders || []).some((x) => x.machine === f.machine)).map((f) => ({ machine: f.machine, path: f.path }))] })),
    agents: devices.flatMap((D) => Object.values(D.store.state.agents).filter((a) => isListed(a) && !a.hidden && !relay.shadowed(D, a.id)).map((a) => ({ id: relay.idOf(D, a.id), name: a.name, kind: a.kind, machine: D.name, machine_id: D.name, online: relay.online(D), model: (a as { model?: string | null }).model || null }))),
    notes: Object.values(state.notes || {}).filter((n) => n.owner === uid && !(n as { archived?: unknown }).archived).map((n) => ({ id: n.id, title: n.title })).slice(0, 300),
    decider: listed.some((a) => a.api.endsWith(".decide") && a.switch === "on"),
    tools: connectors.named(uid),
    pages: Object.values(state.pages || {}).filter((p) => p.owner === uid && !p.archived).map((p) => ({ id: p.id, title: p.title })).slice(0, 300),
  };
}
// A text API of theirs that's on, to read a sentence with: its words for the When and the Then.
function modelOf(uid: string): ModelAsk | null {
  const t = apis.list(uid, ASKER).apis.find((a) => a.api.endsWith(".text") && a.switch === "on");
  if (!t) return null;
  return async (system, prompt) => {
    const r = await apis.call(uid, ASKER, { api: t.api, input: { system, prompt, max_tokens: 400, schema: { type: "object", properties: { when: { type: "string" }, then: { type: "string" } }, required: ["when"] } } });
    const j = (r as { json?: unknown }).json as { when?: string; then?: string } | undefined;
    return j && typeof j === "object" ? j : null;
  };
}

// The usual routines on a schedule, as sentences New reads like any other.
const ROUTINE_PRESETS = [
  { id: "rt-digest", source: "schedule", name: "Daily digest", said: "Every weekday at 9, have Claude post a digest of what my agents did yesterday: what shipped, what's stuck, what needs me" },
  { id: "rt-prs", source: "schedule", name: "Weekly PR recap", said: "Every Monday at 10, have Claude summarize last week's merged PRs" },
];
// The form's start: what can be watched with, the presets, who can run a watcher, where, and whether a decider and a
// model to read with are on.
route("GET", "/api/watchers/setup", async (req, res) => {
  if (!req.user) return fail(res, 401, "Sign in first.");
  const cat = await catalogOf(req.user.id);
  ok(res, { ...cat, presets: [...ROUTINE_PRESETS, ...PRESETS.filter((p) => cat.connectors.some((c) => c.kind === p.source))], reader: modelOf(req.user.id) ? "model" : "rules" });
});
// A sentence, read: the setup it reads as, with its pills, guesses and yellow parts. Nothing is saved or run.
route("POST", "/api/flows/preview", async (req, res) => {
  if (!req.user || req.user.as) return fail(res, 403, "Sign in as the owner.");
  const b = await readBody<{ text?: string; refs?: unknown; machine?: string }>(req);
  if (!b || typeof b.text !== "string" || !b.text.trim() || b.text.length > 600) return fail(res, 400, "Enter 1 to 600 characters.");
  ok(res, await readFlow(b.text, await catalogOf(req.user.id), b.refs, str(b.machine, 200)));
});
route("POST", "/api/watchers/read", async (req, res) => {
  if (!req.user) return fail(res, 401, "Sign in first.");
  const b = await readBody<{ said?: string; refs?: unknown }>(req);
  const said = str(b.said, 600).trim();
  if (!said) return fail(res, 400, "Say what to watch for, and what to do.");
  // `refs`: what was picked from the box's @ list, its words and their ids, which the reader checks are theirs.
  ok(res, await readSentence(said, await catalogOf(req.user.id), modelOf(req.user.id), b.refs));
});
// Test: a watcher, saved or not, run once for real, with nothing done with what it finds.
route("POST", "/api/watchers/test", async (req, res) => {
  if (!req.user) return fail(res, 401, "Sign in first.");
  const b = await readBody<{ kind?: string; watch?: unknown; rid?: string }>(req);
  let watch;
  try {
    watch = watchFrom(b.watch);
  } catch (e) {
    return fail(res, 400, e.message);
  }
  const rid = b.rid && state.routines[str(b.rid, 80)]?.owner === req.user.id ? str(b.rid, 80) : null;
  const c = connectors.confFor(req.user.id, watch);
  ok(res, await connectors.watching.test(req.user.id, { kind: b.kind === "code" ? "code" : "agent", watch, rid }, c?.conf || null, c?.kind || null));
});
