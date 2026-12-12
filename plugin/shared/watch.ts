// Watchers (design/watchers.md): what one looks for, in each source's own words, and the presets the
// form starts from. A watcher is a routine, code or agent, whose schedule is "watch": routines.ts keeps it, the
// server checks it with its connector's sync (server/integrations/watching.ts), and its routine acts on what started
// and stopped matching. Nothing here runs anything.
//
// - GitHub's question is a GitHub search, as typed on github.com: "is:pr is:open review-requested:@me". A filter
//   says what the search can't (PRs that change files under "billing/").
// - Linear's is "assignee:me state:unstarted,started team:ENG label:bug": who it's assigned to (me, or anyone), its
//   kinds of state (triage, backlog, unstarted, started), teams by key, and labels by name.

import type { RoutineWatch, WatchCheck, WatchPart } from "./types.ts";
import { reachFrom } from "./routines.ts";

const str = (v: unknown, max: number): string => (v == null ? "" : String(v)).slice(0, max);

// The sources a watcher can watch today, by connector kind.
export const WATCH_SOURCES: Record<string, { name: string; about: string }> = {
  github: { name: "GitHub", about: "a GitHub search, as on github.com" },
  linear: { name: "Linear", about: "assignee:me state:unstarted,started team:ENG label:bug" },
  check: { name: "a check", about: "code that runs on one of your machines and returns { matches: [...] }" },
};
// A check's code, at most; how often it runs (seconds), by default and at the least.
export const CHECK_CODE_MAX = 110 * 1024;
export const CHECK_EVERY = 300;
// (Lower only in tests; this module runs in the browser too, with no process.)
export const CHECK_MIN_EVERY = Number((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.AGENTBOOK_CHECK_MIN_EVERY || 60);
// A check, checked: its code, what it may reach, how often, and where.
export function checkFrom(x: unknown): WatchCheck {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const code = typeof o.code === "string" ? o.code : "";
  if (!code.trim()) throw new Error('A check needs its code: check: { code: "export default async (ctx) => ({ matches: [...] })", reach, every }.');
  if (code.length > CHECK_CODE_MAX) throw new Error(`A check's code is ${CHECK_CODE_MAX / 1024} KB at most.`);
  const every = Number(o.every);
  const machine = str(o.machine, 80).trim() || null;
  return { code, reach: reachFrom(o.reach), every: Number.isFinite(every) && every > 0 ? Math.max(CHECK_MIN_EVERY, Math.min(86400, Math.round(every))) : CHECK_EVERY, ...(machine ? { machine } : {}) };
}
export const QUERY_MAX = 400;
export const WATCH_HOURLY = 6;
// A query's matches taken at most, the newest first.
export const WATCH_CAP = 100;

// What a watcher looks for, checked, from what a write or the form sends.
export function watchFrom(x: unknown): RoutineWatch {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const source = str(o.source, 40).trim().toLowerCase();
  if (!source) throw new Error('A watcher needs its source: watch: { source: "github", query: "is:pr is:open review-requested:@me" }.');
  if (!WATCH_SOURCES[source]) throw new Error(`agentbook can't watch "${source}" yet: ${Object.keys(WATCH_SOURCES).join(" or ")}.`);
  const check = source === "check" ? checkFrom(o.check) : null;
  const query = str(o.query, QUERY_MAX).replace(/\s+/g, " ").trim();
  if (!query && !check) throw new Error(`A watcher needs its question: ${WATCH_SOURCES[source].about}.`);
  if (source === "linear") linearFilter(query);
  const files = Array.isArray((o.filter as Record<string, unknown>)?.files) ? ((o.filter as Record<string, unknown>).files as unknown[]).map((f) => str(f, 200).trim().replace(/^\/+/, "")).filter(Boolean).slice(0, 10) : [];
  const ask = str(o.ask, 300).trim() || null;
  const most = Number(o.most_an_hour);
  return {
    source,
    connector: check ? null : str(o.connector, 80).trim() || null,
    query,
    ...(check ? { check } : {}),
    filter: files.length && !check ? { files } : null,
    ask,
    ...(Number.isFinite(most) && most > 0 ? { most_an_hour: Math.min(60, Math.round(most)) } : {}),
    ...(o.also_now ? { also_now: true } : {}),
  };
}
// The parts of a sentence agentbook couldn't place, checked.
export function unsureFrom(x: unknown): WatchPart[] {
  if (!Array.isArray(x)) return [];
  const whys = ["many", "decider", "connector", "unwatchable", "unknown"];
  return x
    .filter((p) => p && typeof p === "object")
    .slice(0, 12)
    .map((p) => ({
      text: str(p.text, 200),
      why: (whys.includes(p.why) ? p.why : "unknown") as WatchPart["why"],
      field: str(p.field, 40) || "watch.query",
      says: str(p.says, 300),
      does: str(p.does, 300),
      ...(Array.isArray(p.fixes) ? { fixes: p.fixes.slice(0, 6).map((f) => ({ label: str(f?.label, 80), ...(f?.set && typeof f.set === "object" ? { set: f.set } : {}) })) } : {}),
    }));
}
// Two watches the same, for a new version.
export const sameWatch = (a: RoutineWatch | null | undefined, b: RoutineWatch | null | undefined): boolean => JSON.stringify(a || null) === JSON.stringify(b || null);

/* ---------- each source's question ---------- */

// Linear's question as its filter: who (me, anyone), its kinds of state, teams and labels. Throws on what it can't read.
export interface LinearAsk {
  assignee: "me" | "anyone";
  states: string[];
  teams: string[];
  labels: string[];
}
export const LINEAR_STATES = ["triage", "backlog", "unstarted", "started"];
const LINEAR_STATE_WORDS: Record<string, string> = { todo: "unstarted", "to-do": "unstarted", unstarted: "unstarted", "in-progress": "started", inprogress: "started", started: "started", backlog: "backlog", triage: "triage" };
export function linearFilter(q: string): LinearAsk {
  const out: LinearAsk = { assignee: "anyone", states: [], teams: [], labels: [] };
  // "state:todo,in-progress", "label:\"needs review\"".
  for (const m of String(q).matchAll(/(\w+):("[^"]*"|\S+)/g)) {
    const [, k, raw] = m;
    const vals = raw.replace(/^"|"$/g, "").split(",").map((v) => v.trim()).filter(Boolean);
    if (k === "assignee") out.assignee = /^(me|@me)$/i.test(vals[0] || "") ? "me" : "anyone";
    else if (k === "state") {
      for (const v of vals) {
        const s = LINEAR_STATE_WORDS[v.toLowerCase().replace(/\s+/g, "-")];
        if (!s) throw new Error(`Linear's states here are ${LINEAR_STATES.join(", ")} (or todo, in-progress): not "${v}".`);
        if (!out.states.includes(s)) out.states.push(s);
      }
    } else if (k === "team") out.teams.push(...vals.map((v) => v.toUpperCase()));
    else if (k === "label") out.labels.push(...vals);
    else throw new Error(`Linear's question takes assignee:, state:, team: and label:, not "${k}:".`);
  }
  const rest = String(q).replace(/(\w+):("[^"]*"|\S+)/g, "").trim();
  if (rest) throw new Error(`Linear's question takes assignee:, state:, team: and label:: "${rest}" isn't one.`);
  if (!out.states.length) out.states = ["unstarted", "started"];
  return out;
}
export function linearQuery(a: Partial<LinearAsk>): string {
  const q = (v: string) => (/[\s,]/.test(v) ? `"${v}"` : v);
  return [`assignee:${a.assignee === "me" ? "me" : "anyone"}`, a.states?.length ? `state:${a.states.join(",")}` : "", a.teams?.length ? `team:${a.teams.join(",")}` : "", a.labels?.length ? `label:${a.labels.map(q).join(",")}` : ""].filter(Boolean).join(" ");
}
// What a GitHub search says it wants, as far as agentbook reads it: to say why an item left.
export function githubAsks(q: string) {
  const s = ` ${q} `;
  return {
    reviews: /\sreview-requested:@me\s/.test(s),
    assigned: /\sassignee:@me\s/.test(s),
    authored: /\sauthor:@me\s/.test(s),
    mentions: /\smentions:@me\s/.test(s),
    prs: /\sis:pr\s/.test(s) || /\stype:pr\s/.test(s),
    issues: /\sis:issue\s/.test(s) || /\stype:issue\s/.test(s),
    repos: [...s.matchAll(/\srepo:(\S+)/g)].map((m) => m[1].toLowerCase()),
    left: [...s.matchAll(/\s-repo:(\S+)/g)].map((m) => m[1].toLowerCase()),
    orgs: [...s.matchAll(/\sorg:(\S+)/g)].map((m) => m[1].toLowerCase()),
  };
}
// A PR's changed files against a files filter: the first path under one of its folders, or null.
export function filesMatch(paths: string[] | null | undefined, prefixes: string[] | null | undefined): string | null {
  if (!prefixes?.length) return "";
  for (const p of paths || []) for (const f of prefixes) if (p === f || p.startsWith(f.endsWith("/") ? f : `${f}/`) || (f.includes("*") && new RegExp(`^${f.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}`).test(p))) return p;
  return null;
}
// A watch in a line: "GitHub: is:pr is:open review-requested:@me, changing files under billing/".
export function watchText(w: RoutineWatch | null | undefined): string {
  if (!w) return "";
  if (w.check) return `${w.query || "what its check finds"} (a check${w.check.machine ? ` on ${w.check.machine}` : ""}, every ${everyWords(w.check.every)})${w.ask ? `, if “${w.ask}”` : ""}`;
  const src = WATCH_SOURCES[w.source]?.name || w.source;
  return `${src}: ${w.query}${w.filter?.files?.length ? `, changing files under ${w.filter.files.join(" or ")}` : ""}${w.ask ? `, if “${w.ask}”` : ""}`;
}

/* ---------- presets ---------- */

// The usual watchers, each a sentence and what it reads as, so a preset and a sentence go through the same steps.
export interface WatchPreset {
  id: string;
  source: string;
  name: string;
  said: string;
  watch: RoutineWatch;
}
export const PRESETS: WatchPreset[] = [
  { id: "gh-reviews", source: "github", name: "PRs waiting for my review", said: "Watch for PRs waiting for my review, and have Claude give each one a first review", watch: { source: "github", query: "is:pr is:open review-requested:@me archived:false" } },
  { id: "gh-assigned", source: "github", name: "Issues assigned to me", said: "Watch for GitHub issues assigned to me, and have Claude look into each one", watch: { source: "github", query: "is:issue is:open assignee:@me archived:false" } },
  { id: "gh-mentions", source: "github", name: "PRs that mention me", said: "Watch for PRs that mention me, and have Claude tell me what they need from me", watch: { source: "github", query: "is:pr is:open mentions:@me archived:false" } },
  { id: "linear-mine", source: "linear", name: "Linear issues assigned to me", said: "Watch for Linear issues assigned to me in Todo or In progress, and have Claude look into each one", watch: { source: "linear", query: "assignee:me state:unstarted,started" } },
];

// A watch as the form's When pills: the source, then each condition in plain words, the files filter and the
// question. `field`: which part of the setup a pill is (the form focuses that field when it's clicked).
export interface WatchPill {
  field: string;
  text: string;
  color: "src" | "cond" | "who" | "meta";
  q?: string;
}
const STATE_WORDS: Record<string, string> = { triage: "Triage", backlog: "Backlog", unstarted: "Todo", started: "In progress", completed: "Done", canceled: "Canceled" };
const GH_WORDS: [RegExp, (m: RegExpMatchArray) => string | null, string?][] = [
  [/^archived:false$/, () => null],
  [/^is:open$/, () => null],
  [/^is:pr$/, () => null],
  [/^is:issue$/, () => null],
  [/^is:closed$/, () => "closed", "watch.query"],
  [/^is:draft$/, () => "drafts", "watch.query"],
  [/^draft:false$/, () => "not drafts", "watch.query"],
  [/^review-requested:@me$/, () => "waiting for your review", "watch.query"],
  [/^assignee:@me$/, () => "assigned to you", "watch.query"],
  [/^author:@me$/, () => "opened by you", "watch.query"],
  [/^mentions:@me$/, () => "that mention you", "watch.query"],
  [/^involves:@me$/, () => "that involve you", "watch.query"],
  [/^repo:(\S+)$/, (m) => m[1], "watch.repo"],
  [/^-repo:(\S+)$/, (m) => `not in ${m[1]}`, "watch.repo"],
  [/^(?:org|user):(\S+)$/, (m) => `in ${m[1]}`, "watch.repo"],
  [/^label:"?([^"]+)"?$/, (m) => `labeled ${m[1]}`, "watch.query"],
  [/^-label:"?([^"]+)"?$/, (m) => `not labeled ${m[1]}`, "watch.query"],
  [/^author:(\S+)$/, (m) => `opened by ${m[1]}`, "watch.query"],
  [/^assignee:(\S+)$/, (m) => `assigned to ${m[1]}`, "watch.query"],
];
export const everyWords = (sec: number) => (sec % 3600 === 0 ? (sec === 3600 ? "hour" : `${sec / 3600} hours`) : sec % 60 === 0 ? (sec === 60 ? "minute" : `${sec / 60} minutes`) : sec === 1 ? "second" : `${sec} seconds`);
export function watchPills(w: RoutineWatch | null | undefined, connectorName?: string | null): WatchPill[] {
  if (!w) return [];
  const out: WatchPill[] = [];
  if (w.source === "check" && w.check) {
    out.push({ field: "watch.source", text: "a check", color: "src" }, { field: "watch.check", text: w.query || "what its code returns", color: "cond" });
    if (w.check.machine) out.push({ field: "watch.check.machine", text: `on ${w.check.machine}`, color: "who" });
    if (w.check.reach.commands.length || w.check.reach.tools.length) out.push({ field: "watch.check.reach", text: `runs ${[...w.check.reach.commands, ...w.check.reach.tools].join(", ")}`, color: "meta" });
    if (w.ask) out.push({ field: "watch.ask", text: `that ${w.ask}`, color: "meta" });
    out.push({ field: "schedule", text: `checked every ${everyWords(w.check.every)}`, color: "meta" });
    return out;
  }
  if (w.source === "linear") {
    out.push({ field: "watch.source", text: connectorName || "Linear", color: "src" }, { field: "watch.what", text: "issues", color: "cond" });
    try {
      const f = linearFilter(w.query);
      if (f.assignee) out.push({ field: "watch.query", text: "assigned to you", color: "who", q: "assignee:me" });
      out.push({ field: "watch.query", text: f.states.map((s) => STATE_WORDS[s] || s).join(" or "), color: "cond", q: `state:${f.states.join(",")}` });
      if (f.teams.length) out.push({ field: "watch.query", text: `team ${f.teams.join(" or ")}`, color: "cond", q: `team:${f.teams.join(",")}` });
      if (f.labels.length) out.push({ field: "watch.query", text: `labeled ${f.labels.join(" or ")}`, color: "cond", q: `label:${f.labels.join(",")}` });
    } catch {
      out.push({ field: "watch.query", text: w.query, color: "cond", q: w.query });
    }
  } else {
    const terms: string[] = w.query.match(/-?[\w-]+:"[^"]*"|\S+/g) || [];
    const pr = terms.includes("is:pr");
    out.push({ field: "watch.source", text: connectorName || "GitHub", color: "src" }, { field: "watch.what", text: `${terms.includes("is:open") ? "open " : ""}${pr ? "PRs" : terms.includes("is:issue") ? "issues" : "PRs and issues"}`, color: "cond", q: [pr ? "is:pr" : terms.includes("is:issue") ? "is:issue" : "", terms.includes("is:open") ? "is:open" : ""].filter(Boolean).join(" ") });
    for (const t of terms) {
      const hit = GH_WORDS.map(([re, say, field]) => ({ m: t.match(re), say, field })).find((x) => x.m);
      const text = hit ? hit.say(hit.m) : t;
      if (text) out.push({ field: hit?.field || "watch.query", text, color: /@me|^repo:|^org:/.test(t) ? (/@me/.test(t) ? "who" : "cond") : "cond", q: t });
    }
  }
  if (w.filter?.files?.length) out.push({ field: "watch.filter", text: `change files under ${w.filter.files.join(" or ")}`, color: "cond" });
  if (w.ask) out.push({ field: "watch.ask", text: `that ${w.ask}`, color: "meta" });
  out.push({ field: "schedule", text: "checked every 2 minutes", color: "meta" });
  return out;
}
