// Reading a watcher's sentence (design/watchers.md, "Making one"): "watch for this, and do that", turned
// into the setup the form shows as pills. Every value is checked against what's the person's (the catalog): a repo
// their GitHub sign-in can't see, or an agent that isn't theirs, is yellow, never a pill. What it can't place stays
// in their words, yellow, with why and the fixes; what they didn't say is a guess, with why.
//
// It reads with rules, no model: the sources agentbook can watch, the conditions a GitHub search or Linear's filter
// can say, and a Then of "have <agent> [on <machine>] <do something>" (or only what to do, for an agent it picks).
// The form makes agent watchers: what to do is the prompt of a run for each new match. A model, when one is
// connected (`model`, a text API), reads first, answering in the same parts; its answer goes through the same checks,
// and anything it gets wrong falls back to the rules. Reading never runs anything: the watcher runs once it's on.

import { githubRepo } from "../plugin/shared/prs.ts";
import type { RoutineLink, RoutineWatch, WatchPart } from "../plugin/shared/types.ts";
import { linearQuery, PRESETS, WATCH_HOURLY } from "../plugin/shared/watch.ts";

// What's the person's, for the reader and its checks.
export interface Catalog {
  connectors: { id: string; kind: string; name: string; usable: boolean }[];
  // GitHub repos their sign-in sees ("owner/name"), at least their workspaces'.
  repos: string[];
  workspaces: { id: string; name: string; repo: string | null; folders: { machine: string; path: string }[] }[];
  agents: { id: string; name: string; kind: string; machine: string; machine_id: string; online: boolean; model?: string | null }[];
  notes: { id: string; title: string }[];
  decider: boolean;
  // Every connector of theirs (Slack, Notion…), not only those a watcher can watch with, and their pages: what the
  // box's @ list offers besides the above.
  tools?: { id: string; kind: string; name: string }[];
  pages?: { id: string; title: string }[];
}
// What was picked from the box's @ list (web/components/routines/SayBox.tsx): words of the sentence, and what they
// stand for, by its id, so nothing about it is a guess. An agent is who runs it, and a machine where; a connector
// GitHub or Linear is what's watched, as is a repo or a workspace's repo; a workspace is where its runs start; a
// note is a link in its prompt; a page is linked to it, so each run is told of it. Another connector (Slack) stays
// words of the prompt.
export type RefKind = "agent" | "machine" | "workspace" | "repo" | "connector" | "note" | "page";
export interface Ref {
  text: string;
  kind: RefKind;
  id: string;
}
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A ref's words in a pattern, as whole words.
const refRe = (text: string) => `(?<![\\w/-])${reEsc(text)}(?![\\w/-])`;
// The refs a request sent that are the person's and still in the sentence; the rest are dropped.
export function refsOf(said: string, refs: unknown, cat: Catalog): Ref[] {
  if (!Array.isArray(refs)) return [];
  const out: Ref[] = [];
  for (const x of refs.slice(0, 30)) {
    const { text, kind, id } = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    if (typeof text !== "string" || typeof id !== "string" || !text.trim() || !new RegExp(refRe(text), "i").test(said)) continue;
    const mine =
      kind === "agent" ? cat.agents.some((a) => a.id === id)
      : kind === "machine" ? cat.agents.some((a) => a.machine_id === id)
      : kind === "workspace" ? cat.workspaces.some((w) => w.id === id)
      : kind === "repo" ? cat.repos.includes(id)
      : kind === "connector" ? [...cat.connectors, ...(cat.tools || [])].some((c) => c.id === id)
      : kind === "note" ? cat.notes.some((n) => n.id === id)
      : kind === "page" ? (cat.pages || []).some((p) => p.id === id)
      : false;
    if (mine) out.push({ text, kind: kind as RefKind, id });
  }
  return out;
}
// A part of the When or the Then, as a pill: what it says, which part of the setup it is, the query words it makes
// (a condition's), and whether it's a guess (with why).
export interface Pill {
  field: string;
  text: string;
  color: "src" | "cond" | "who" | "meta";
  q?: string;
  value?: unknown;
  guess?: string;
}
// The setup a sentence reads as: a watcher (`watch`), or a routine on a schedule (`schedule`, as ab_routine_write
// takes it: "1h", "30m", "0 9 * * 1-5"), each run an agent's.
export interface Draft {
  said: string;
  kind: "agent";
  name: string;
  watch: RoutineWatch | null;
  schedule: string | null;
  agent: { agent: string | null; root: string | null; workspace: string | null; model: string | null; prompt: string; thread: "each" } | null;
  // Pages picked from @, linked to it.
  links: RoutineLink[];
  when: Pill[];
  then: Pill[];
  guessed: string[];
  unsure: WatchPart[];
  // Why Turn it on stays off, or null: a source, or an agent's prompt, that's yellow.
  blocked: string | null;
  reader: "rules" | "model";
}

// When a sentence says to run something, read: how often ("every 30 minutes", "hourly") or when ("every weekday at
// 9", "Mondays at 10:30", "daily at 6pm", "every morning"), as a schedule, its words, a guess when part was left
// out (the time), and what's left of the sentence. Null when it says no when.
export interface SchedRead {
  schedule: string;
  words: string;
  guess: string | null;
  rest: string;
}
const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const pad2 = (n: number) => String(n).padStart(2, "0");
// Numbers as people say them in "every two hours", "every other day", "every couple of hours".
const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, "forty-five": 45, ninety: 90, other: 2, couple: 2, few: 3 };
const NUM_RE = "\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty-five|ninety|other|(?:a\\s+)?couple(?:\\s+of)?|(?:a\\s+)?few";
const numOf = (w: string) => (/^\d/.test(w) ? Number(w) : NUM_WORDS[w.toLowerCase().replace(/^a\s+/, "").replace(/\s+of$/, "")] || 0);
// A day's name, said any of the usual ways ("Mon", "Tuesdays", "thurs").
const DAY_RE = "(?:sun|mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat)(?:day|nesday|sday|rsday|urday)?s?";
// A time of day: "9", "9am", "10:30", "6 pm", noon, midnight.
const TIME_RE = "(?:\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)?|noon|midnight)";
const hm = (h: number, m: number) => `${pad2(h)}:${pad2(m)}`;
export function readSchedule(text: string): SchedRead | null {
  let rest = ` ${text} `;
  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = rest.match(re);
    if (m) rest = rest.replace(m[0], " ");
    return m;
  };
  const guesses: string[] = [];
  const done = (schedule: string, words: string): SchedRead => ({ schedule, words, guess: guesses.join(" ") || null, rest: clean(rest.replace(/^\s*(?:,|and|then)\s+/i, "")) });
  // How often: every so many minutes, hours or days ("every 2 hours", "every two hours", "every other day"), every
  // half hour, hourly, or so many times a day.
  const often = take(new RegExp(`\\b(?:every|each)\\s+(${NUM_RE})\\s*(minutes?|mins?|m|hours?|hrs?|h|days?)\\b`, "i"));
  const n = often ? numOf(often[1]) : 0;
  if (often && !n) return null;
  if (often && /few/i.test(often[1])) guesses.push(`You said a few, so it's ${n}.`);
  const unit = often ? (/^m/i.test(often[2]) ? "m" : /^d/i.test(often[2]) ? "d" : "h") : null;
  let mins = unit === "m" ? n : unit === "h" ? n * 60 : 0;
  if (!often) {
    if (take(/\b(?:every|each)\s+half(?:\s+an)?\s+hour\b|\btwice an hour\b|\bhalf[- ]hourly\b/i)) mins = 30;
    else if (take(/\b(?:every|each)\s+quarter(?:\s+of\s+an)?\s+hour\b/i)) mins = 15;
    else if (take(/\b(?:(?:every|each)\s+hour|hourly|once an hour)\b/i)) mins = 60;
  }
  const per = !mins && unit !== "d" ? take(/\b(?:(twice)|(\d|two|three|four|six|eight|twelve)\s+times)\s+(?:a|per|each)\s+day\b|\btwice\s+daily\b/i) : null;
  const perDay = per ? (per[2] ? numOf(per[2]) : 2) : 0;
  // Which days: every so many, weekdays, weekends, named ones ("Mondays and Thursdays"), daily, weekly, monthly.
  let dow: string | null = null;
  let dayWords = "";
  let dom = "*";
  let guessAt: [number, number] = [9, 0];
  if (unit === "d") [dow, dom, dayWords] = ["*", n === 1 ? "*" : `*/${n}`, n === 1 ? "every day" : `every ${n} days`];
  else if (take(/\b(?:(?:every|each|on)\s+)?(?:week\s?days?|monday\s+(?:to|through|-)\s+friday)\b/i)) [dow, dayWords] = ["1-5", "every weekday"];
  else if (take(/\b(?:(?:every|each|on)\s+(?:the\s+)?)?week\s?ends?\b/i)) [dow, dayWords] = ["0,6", "on weekends"];
  else {
    const daily = take(/\b(?:(?:every|each)\s+(day|morning|afternoon|evening|night)|daily|nightly)\b/i);
    // A day said as a day to run on: "every Monday", "on Mondays and Thursdays", "Fridays", "Friday at 5", not a
    // day the prompt is about ("what merged since Monday").
    const d = daily ? null : take(new RegExp(`\\b(?:every|each|on)\\s+${DAY_RE}(?:\\s*(?:,|and|&|or)\\s*${DAY_RE})*\\b|\\b(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*days\\b(?:\\s*(?:,|and|&|or)\\s*${DAY_RE}\\b)*|\\b${DAY_RE}(?=\\s+at\\b)`, "i"));
    const idx = d ? [...new Set([...d[0].matchAll(new RegExp(`\\b(${DAY_RE})\\b`, "gi"))].map((x) => DAY_NAMES.findIndex((y) => y.startsWith(x[1].toLowerCase().slice(0, 3)))))].filter((i) => i >= 0).sort() : [];
    if (daily) {
      [dow, dayWords] = ["*", "every day"];
      const part = (daily[1] || (/night/i.test(daily[0]) ? "night" : "")).toLowerCase();
      if (part === "afternoon") guessAt = [14, 0];
      if (part === "evening") guessAt = [18, 0];
      if (part === "night") guessAt = [22, 0];
    } else if (idx.length) [dow, dayWords] = [idx.join(","), `every ${idx.map((i) => cap(DAY_NAMES[i])).join(" and ").replace(/ and (?=.* and )/g, ", ")}`];
    else if (take(/\btwice\s+(?:a|per|each)\s+week\b/i)) {
      [dow, dayWords] = ["1,4", "every Monday and Thursday"];
      guesses.push("You didn't say which days, so it's Mondays and Thursdays.");
    } else if (take(/\b(?:(?:every|each)\s+week|weekly|once a week)\b/i)) [dow, dayWords] = ["1", "every Monday"];
    else if (take(/\b(?:(?:every|each|once a)\s+month|monthly)\b/i)) {
      [dow, dom, dayWords] = ["*", "1", "on the 1st of every month"];
      guesses.push("You didn't say which day, so it's the 1st.");
    }
  }
  // When in the day: "at 9", "9am", "10:30", "at 9 and 5" (5 after 9 is 17:00), noon, midnight.
  const t = take(new RegExp(`\\bat\\s+(${TIME_RE}(?:\\s*(?:,|and|&)\\s*${TIME_RE})*)(?![\\w:])|\\b(\\d{1,2}(?::\\d{2})?\\s*(?:am|pm))\\b|\\b(\\d{1,2}:\\d{2})\\b|\\b(noon|midnight)\\b`, "i"));
  const at: [number, number][] = [];
  for (const one of t ? (t[1] || t[2] || t[3] || t[4]).split(/\s*(?:,|and|&)\s*/i) : []) {
    const x = one.trim().toLowerCase();
    if (x === "noon" || x === "midnight") {
      at.push(x === "noon" ? [12, 0] : [0, 0]);
      continue;
    }
    const m = x.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
    if (!m) continue;
    let h = Number(m[1]);
    const min = Number(m[2] || 0);
    if (m[3] === "pm" && h < 12) h += 12;
    if (m[3] === "am" && h === 12) h = 0;
    // "at 9 and 5": a bare hour before the one said before it is in the afternoon.
    if (!m[3] && at.length && h < at[at.length - 1][0] && h < 12) h += 12;
    if (h < 24 && min < 60) at.push([h, min]);
  }
  // The days, after how often: "every 2 hours on weekdays", "every hour on Mondays and Thursdays".
  const on = !dow || dow === "*" ? "" : dow === "1-5" ? " on weekdays" : dow === "0,6" ? " on weekends" : ` on ${dayWords.replace(/^every /, "").replace(/day\b/g, "days")}`;
  const timesWords = (xs: [number, number][]) => xs.map((x) => hm(x[0], xs[0][1])).join(", ").replace(/, (?=[^,]*$)/, " and ");
  // Every so many minutes or hours, on those days if it said them.
  if (mins) {
    if (mins < 60) return 60 % mins === 0 && on ? done(`*/${mins} * * * ${dow}`, `every ${mins} minutes${on}`) : done(`${mins}m`, `every ${mins} minute${mins === 1 ? "" : "s"}`);
    if (mins === 60) return on ? done(`0 * * * ${dow}`, `every hour${on}`) : done("1h", "every hour");
    if (mins % 60) return done(`${mins}m`, `every ${mins} minutes`);
    const h = mins / 60;
    if (h % 24 === 0 && !at.length) guesses.push("You didn't say what time, so it runs at 09:00.");
    if (h % 24 === 0) return done(`${at[0]?.[1] ?? 0} ${at[0]?.[0] ?? 9} ${h === 24 ? "*" : `*/${h / 24}`} * *`, `every ${h === 24 ? "day" : `${h / 24} days`} at ${hm(...(at[0] || [9, 0]))}`);
    if (h > 23) return done(`${h}h`, `every ${h} hours`);
    return done(`0 */${h} * * ${dow || "*"}`, `every ${h} hours${on}`);
  }
  // So many times a day: at the times it said, else spread over the day.
  if (perDay) {
    if (!at.length) {
      const spread = { 2: [9, 17], 3: [9, 13, 17] }[perDay];
      if (spread) {
        at.push(...spread.map((h): [number, number] => [h, 0]));
        guesses.push(`You didn't say when, so it runs at ${timesWords(spread.map((h): [number, number] => [h, 0]))}.`);
      } else if (24 % perDay === 0) return done(`0 */${24 / perDay} * * ${dow || "*"}`, `every ${24 / perDay} hours${on}`);
      else return null;
    }
    dow = dow || "*";
  }
  if (!dow && !at.length && dom === "*") return null;
  if (!at.length) {
    at.push(guessAt);
    guesses.push(`You didn't say what time, so it runs at ${hm(...guessAt)}.`);
  }
  // One cron says one minute for all its hours: the first time's.
  const hours = [...new Set(at.map((x) => x[0]))].sort((a, b) => a - b);
  const words = `${dayWords || "every day"} at ${timesWords(at)}`;
  return done(`${at[0][1]} ${hours.join(",")} ${dom} * ${dow || "*"}`, words);
}
// The fixes for a sentence that says no when: the usual times, or a watch.
const WHEN_FIXES = [
  { label: "Every weekday at 9", set: { schedule: "0 9 * * 1-5" } },
  { label: "Every hour", set: { schedule: "1h" } },
  { label: "Only when I run it", set: { schedule: "manual" } },
];

// The fix for what only a check can watch: an agent writes it (the form starts one, saying the sentence).
const WRITE_CHECK = { label: "Have an agent write a check", set: { write_check: true } };
const STOP = new Set("watch watching look looking keep an eye out for on the a an that which who whose are is be in my me i of to and or with any all every new open ones one them it its they their when please let know just also only some from".split(" "));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const clean = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, "").trim();

// The sentence split in two: what to watch for, and what to do.
function split(said: string): { when: string; then: string } {
  const s = said.trim().replace(/[.!]+$/, "");
  const m = s.match(/^(.*?)(?:\s*,\s*|\s+)(?:and\s+(?:then\s+)?|then\s+|->\s*)?\b((?:have|get|ask|let|put|add|ping|notify|send|message|tell|email|text|do)\b.*)$/i);
  if (m && clean(m[1])) return { when: m[1], then: m[2] };
  return { when: s, then: "" };
}

// What to watch for, read: the source, the conditions (each a part of the query, or a filter, or a question), and
// what couldn't be placed.
interface WhenRead {
  source: string | null;
  connector: string | null;
  parts: Pill[];
  files: string[];
  ask: string | null;
  unsure: WatchPart[];
  guessed: string[];
}
function readWhen(text: string, cat: Catalog, refs: Ref[] = []): WhenRead {
  let rest = ` ${text.replace(/^\s*(?:please\s+)?(?:watch|look|keep an eye out|let me know|tell me|notify me)\s*(?:out\s+)?(?:for|about|on|when there are|when there's)?\s*/i, "")} `;
  const low = () => rest.toLowerCase();
  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = rest.match(re);
    if (m) rest = rest.replace(m[0], " ");
    return m;
  };
  const out: WhenRead = { source: null, connector: null, parts: [], files: [], ask: null, unsure: [], guessed: [] };
  const conn = (kind: string) => cat.connectors.find((c) => c.kind === kind && c.usable) || cat.connectors.find((c) => c.kind === kind) || null;
  const missing = (kind: string, name: string, words: string) => out.unsure.push({ text: words, why: "connector", field: "watch.source", says: `${name} isn't connected, so there's nothing to watch it with.`, does: "Nothing: with no source, there's nothing to check.", fixes: [{ label: `Connect ${name}` }] });
  // What was picked from @: GitHub or Linear is the source, a repo (or a workspace's) is what's watched, and the
  // rest is the Then's, so none of it is the When's words. Another connector (Slack) stays, to be read as words.
  const picked = { connector: null as Catalog["connectors"][number] | null, repos: [] as string[] };
  for (const r of refs) {
    const c = r.kind === "connector" ? cat.connectors.find((x) => x.id === r.id) || null : null;
    if (r.kind === "connector" && !c) continue;
    if (!take(new RegExp(`(?:\\b(?:in|on|from|for|with|via|using)\\s+(?:the\\s+)?(?:repos?\\s+)?)?${refRe(r.text)}(?:\\s+(?:repo(?:sitory)?|workspace|connector))?`, "i"))) continue;
    if (c) picked.connector = c;
    const slug = r.kind === "repo" ? r.id : r.kind === "workspace" ? githubRepo(cat.workspaces.find((w) => w.id === r.id)?.repo)?.slug : null;
    if (slug && !picked.repos.includes(slug)) picked.repos.push(slug);
  }
  // The source.
  const linear = picked.connector ? picked.connector.kind === "linear" : /\blinear\b/i.test(low());
  const prs = /\b(prs?|pull[- ]requests?)\b/i.test(low());
  // "labeled bug" is a label, not issues.
  const issues = /\b(issues?|tickets?|bugs?)\b/i.test(low().replace(/\b(?:labell?ed|tagged|with (?:the )?label)\s+\S+/g, " "));
  // A repo or GitHub picked, with neither PRs nor issues said: its PRs, as a guess.
  const github = !linear && (picked.connector?.kind === "github" || picked.repos.length > 0);
  const mail = low().match(/\b(e-?mails?|mail|inbox|gmail)\b/i);
  const unwatchable = low().match(/\b(meetings?|calendar|events?|slack messages?|dms?)\b/i);
  if (linear) {
    take(/\blinear\b/i);
    take(/\b(issues?|tickets?)\b/i);
    out.source = "linear";
    const c = picked.connector || conn("linear");
    if (!c) missing("linear", "Linear", "Linear");
    out.connector = c?.id || null;
    out.parts.push({ field: "watch.source", text: "Linear", color: "src", value: "linear" }, { field: "watch.what", text: "issues", color: "cond" });
  } else if (prs || issues || github) {
    const m = prs || issues ? take(prs ? /\b(prs?|pull[- ]requests?)\b/i : /(?<!\b(?:labell?ed|tagged|label)\s+)\b(issues?|tickets?|bugs?)\b/i) : null;
    take(/\bgithub\b/i);
    out.source = "github";
    const c = picked.connector || conn("github");
    if (!c) missing("github", "GitHub", m?.[0] || "GitHub");
    out.connector = c?.id || null;
    out.parts.push({ field: "watch.source", text: "GitHub", color: "src", value: "github" }, { field: "watch.what", text: issues && !prs ? "open issues" : "open PRs", color: "cond", q: issues && !prs ? "is:issue is:open" : "is:pr is:open", ...(m ? {} : { guess: "You didn't say PRs or issues, so it watches PRs." }) });
    if (!m) out.guessed.push("watch.what");
  } else if (mail) {
    take(new RegExp(mail[0], "i"));
    out.unsure.push({ text: mail[0], why: "connector", field: "watch.source", says: "Email can't be watched yet: it needs Gmail as an MCP connector.", does: "Nothing: with no source, there's nothing to check.", fixes: [{ label: "Connect Gmail" }] });
  } else if (unwatchable) {
    take(new RegExp(unwatchable[0], "i"));
    out.unsure.push({ text: unwatchable[0], why: "unwatchable", field: "watch.source", says: `Nothing you've connected can watch ${unwatchable[0]}.`, does: "Nothing: with no source, there's nothing to check.", fixes: [WRITE_CHECK, { label: "Connect one that can" }] });
  } else {
    // Anything else (disk space, a site that's down, a file that shows up) is a check: code on a machine of theirs,
    // which an agent writes.
    out.unsure.push({ text: clean(text) || text, why: "unknown", field: "watch.source", says: "That isn't on GitHub or Linear, so it takes a check: a few lines of code on one of your machines that say what matches now.", does: "Nothing yet: an agent writes the check, and you OK it.", fixes: [WRITE_CHECK, { label: "PRs on GitHub", set: { source: "github", what: "is:pr is:open" } }, { label: "Issues on Linear", set: { source: "linear" } }] });
  }
  const gh = out.source === "github";
  const cond = (text: string, q: string, field = "watch.query") => out.parts.push({ field, text, color: "cond", q });
  // Conditions anyone can say.
  if (take(/\b(?:that\s+(?:are\s+)?|which\s+(?:are\s+)?)?(?:waiting (?:on|for) (?:my|a|me to)\s*review|(?:that\s+)?need(?:s|ing)? my review|review[- ]requested(?: (?:of|from) me)?|(?:for me )?to review|(?:requesting|asking for) my review)\b/i)) {
    if (gh) cond("waiting for your review", "review-requested:@me");
  }
  if (take(/\b(?:that are |which are )?assigned to me\b/i)) {
    if (gh) cond("assigned to you", "assignee:@me");
    else if (out.source === "linear") cond("assigned to you", "assignee:me");
  }
  if (take(/\b(?:that |which )?mention(?:s|ing)? me\b/i) && gh) cond("that mention you", "mentions:@me");
  if (take(/\b(?:that )?i (?:opened|wrote|created|made|authored)\b|\bmy own\b/i) && gh) cond("you opened", "author:@me");
  const label = take(/\b(?:labell?ed|tagged|with (?:the )?label)\s+["“']?([\w:.\/-]+)["”']?/i);
  if (label) {
    if (gh) cond(`labeled ${label[1]}`, `label:${/[\s,]/.test(label[1]) ? `"${label[1]}"` : label[1]}`);
    else if (out.source === "linear") cond(`labeled ${label[1]}`, `label:${label[1]}`);
  }
  // A PR's files: a filter, not part of the search.
  const files = take(/\b(?:that\s+|which\s+)?(?:touch(?:es|ing)?|chang(?:e|es|ing)(?:\s+files)?(?:\s+(?:under|in))?|modif(?:y|ies|ying)(?:\s+files)?(?:\s+(?:under|in))?)\s+["“']?([\w.\/*-]+)["”']?(?:\s+(?:folder|directory|dir|code|files?))?/i);
  if (files) {
    const f = /[.*]/.test(files[1].replace(/\/$/, "")) && !files[1].endsWith("/") ? files[1] : `${files[1].replace(/\/+$/, "")}/`;
    if (gh && /is:pr/.test(out.parts.map((p) => p.q || "").join(" "))) {
      out.files.push(f);
      out.parts.push({ field: "watch.filter", text: `change files under ${f}`, color: "cond", value: [f] });
    } else out.unsure.push({ text: clean(files[0]), why: "unknown", field: "watch.filter", says: "Only a pull request changes files.", does: "It's skipped, so it matches more.", fixes: [{ label: "Drop it" }] });
  }
  // Judgment: a question a decider answers.
  const judged = take(/\b(?:that\s+|which\s+)?(?:look|looks|seem|seems|feel|feels|sound|sounds)\s+(?:like\s+)?([a-z][\w -]*?)(?=\s*(?:,|$|\bor\b|\band\b))/i);
  if (judged) {
    const q = `Does it ${judged[0].replace(/^\s*(?:that|which)\s+/i, "").replace(/^looks/i, "look").replace(/^seems/i, "seem").replace(/^feels/i, "feel").replace(/^sounds/i, "sound").trim()}?`;
    const or = /\bor\s+(?:that\s+|which\s+)?(?:look|looks|seem|seems|feel|feels|sound|sounds)\b/i.test(text);
    if (cat.decider) {
      out.ask = q;
      out.parts.push({ field: "watch.ask", text: clean(judged[0].replace(/^\s*(?:that|which)\s+/i, "")), color: "cond", value: q });
    } else out.unsure.push({ text: clean(judged[0].replace(/^\s*(?:that|which)\s+/i, "")), why: "decider", field: "watch.ask", says: "Telling whether something looks a certain way takes judgment: a decider (Jev, OpenAI or Gemini with Decide on).", does: or ? "It's skipped, and in an “or” that matches less: only the other conditions count." : "It's skipped, so it matches more.", fixes: [{ label: "Connect one" }, { label: "Drop it" }] });
  }
  // Linear's states and teams.
  if (out.source === "linear") {
    const states: string[] = [];
    for (const [re, s] of [[/\b(?:to[- ]?do|unstarted)\b/i, "unstarted"], [/\b(?:in[- ]progress|started|doing)\b/i, "started"], [/\bbacklog\b/i, "backlog"], [/\btriage\b/i, "triage"]] as [RegExp, string][]) if (take(re)) states.push(s);
    take(/\b(?:in|that are)\s+(?:or\s+)?(?=\s)/i);
    if (states.length) cond(states.map((s) => ({ unstarted: "Todo", started: "In Progress", backlog: "Backlog", triage: "Triage" })[s]).join(" or "), `state:${states.join(",")}`);
    else {
      cond("Todo or In Progress", "state:unstarted,started");
      out.parts[out.parts.length - 1].guess = "You didn't say which states, so it takes Todo and In Progress, as Linear's default.";
      out.guessed.push("watch.states");
    }
    const team = take(/\b(?:in\s+|team\s+|on\s+)(?:the\s+)?(?:team\s+)?([A-Z][A-Z0-9]{1,6})\b(?:\s+team)?/);
    if (team) cond(`team ${team[1]}`, `team:${team[1]}`);
  }
  // Repos and organizations: those picked, then those said, checked against what the sign-in sees.
  for (const slug of picked.repos) {
    if (gh) cond(slug, `repo:${slug}`, "watch.repo");
    else out.unsure.push({ text: slug, why: "unknown", field: "watch.repo", says: `${out.source === "linear" ? "Linear's issues" : "What it watches"} aren't in a GitHub repo.`, does: "It's skipped.", fixes: [{ label: "Drop it" }] });
  }
  if (gh) {
    for (let i = 0; i < 4; i++) {
      const m = take(/\b(?:in|on|from|for)\s+(?:the\s+)?(?:repos?\s+)?["“']?([\w.-]+\/[\w.-]+|[\w.-]{2,})["”']?(?:\s+repo(?:sitory)?)?(?=\s|,|$)/i);
      if (!m) break;
      const word = m[1].replace(/[.,]$/, "");
      if (STOP.has(word.toLowerCase()) || /^(github|prs?|issues?)$/i.test(word)) continue;
      const hits = repoMatches(word, cat.repos);
      if (hits.length === 1) cond(hits[0], `repo:${hits[0]}`, "watch.repo");
      else if (hits.length > 1) {
        cond(word, hits.map((h) => `repo:${h}`).join(" "), "watch.repo");
        out.unsure.push({ text: word, why: "many", field: "watch.repo", says: `More than one of your repos is “${word}”: ${hits.join(" and ")}.`, does: `It watches all of them (${hits.join(", ")}) until you pick one.`, fixes: hits.map((h) => ({ label: h, set: { repo: h } })) });
      } else {
        const orgs = [...new Set(cat.repos.map((r) => r.split("/")[0]))].filter((o) => o.toLowerCase() === word.toLowerCase());
        if (orgs.length) cond(`${orgs[0]}'s repos`, `org:${orgs[0]}`, "watch.repo");
        else out.unsure.push({ text: word, why: "unknown", field: "watch.repo", says: `Your GitHub sign-in can't see a repo called “${word}”.`, does: "It's skipped, so it watches every repo the sign-in sees.", fixes: [{ label: "Pick a repo" }, { label: "Drop it" }] });
      }
    }
  }
  // Whatever's left of the words: not understood, unless it's only small words.
  const left = clean(rest.replace(/\b(?:open|new|any|all|every|or|and|that|which|are|is|the|a|an|for|on|in|of|github|ones?)\b/gi, " "));
  // With no source placed, the whole sentence is already yellow (and a check would say it): its leftovers aren't.
  if (out.source && left && left.split(/\s+/).some((w) => !STOP.has(w.toLowerCase()) && w.length > 1)) out.unsure.push({ text: left, why: "unknown", field: "watch.query", says: `agentbook didn't understand “${left}”.`, does: "It's skipped, so it matches more.", fixes: [{ label: "Rephrase" }, { label: "Drop it" }] });
  return out;
}
// The repos a word names: "owner/name" as it is, else the ones of that name, or named with it and a suffix
// ("storefront": acme/storefront and acme/storefront-v1).
function repoMatches(word: string, repos: string[]): string[] {
  const w = word.toLowerCase();
  if (w.includes("/")) return repos.filter((r) => r.toLowerCase() === w).slice(0, 1);
  const exact = repos.filter((r) => r.split("/")[1].toLowerCase() === w);
  const near = repos.filter((r) => /^[-_.]/.test(r.split("/")[1].toLowerCase().slice(w.length)) && r.split("/")[1].toLowerCase().startsWith(w));
  return [...new Set([...exact, ...near])];
}

// What to do, read: an agent's run for each new match, its prompt in the person's words. Who runs it is the agent
// they named, else one of theirs it picks (a guess); a step it can't place is yellow.
interface ThenRead {
  kind: "agent";
  pills: Pill[];
  agent: Draft["agent"];
  links: RoutineLink[];
  unsure: WatchPart[];
  guessed: string[];
}
function readThen(text: string, cat: Catalog, when: WhenRead, refs: Ref[] = []): ThenRead {
  const ref = (k: RefKind) => refs.filter((r) => r.kind === k);
  const agentRef = ref("agent")[0];
  const machineRef = ref("machine")[0];
  const wsRef = ref("workspace")[0];
  let t = clean(text);
  // A machine picked is where the agent is, not words of what it does.
  if (machineRef) t = clean(t.replace(new RegExp(`\\s*\\b(?:on|at|from)\\s+(?:the\\s+)?${refRe(machineRef.text)}(?:\\s+machine)?`, "i"), " ") || t);
  if (!t) return { kind: "agent", pills: [], agent: null, links: [], unsure: [{ text: "", why: "unknown", field: "agent.prompt", says: "You didn't say what to do with each match.", does: "Nothing yet: say it, like “and have Claude review it”.", fixes: [{ label: "Rephrase" }] }], guessed: [] };
  // An agent picked is who does it: "have Claude on hub review it", or named further on ("…, by Claude on hub").
  const m = agentRef ? null : t.match(/^(?:have|get|ask|let)\s+([\w.-]+)(?:\s+(?:on|at|from)\s+([\w.-]+))?\s+(.*)$/i);
  const byRef = agentRef && t.match(new RegExp(`^(?:have|get|ask|let)\\s+${refRe(agentRef.text)}\\s+(.*)$`, "i"));
  const exact = agentRef ? cat.agents.find((a) => a.id === agentRef.id) || null : null;
  const who = exact ? exact.name : m?.[1] || null;
  const machine = machineRef?.id || m?.[2] || null;
  let what = byRef ? byRef[1] : agentRef ? clean(t.replace(new RegExp(`(?:\\b(?:by|with|as|using)\\s+)?${refRe(agentRef.text)}`, "i"), " ")) : m ? m[3] : t;
  // A workspace picked right after who does it ("have Claude in shop fix it") is where it works, not what it does.
  if (wsRef) what = what.replace(new RegExp(`^(?:in|from)\\s+(?:the\\s+)?${refRe(wsRef.text)}(?:\\s+workspace)?\\s*,?\\s*`, "i"), "") || what;
  const pills: Pill[] = [];
  const unsure: WatchPart[] = [];
  const guessed: string[] = [];
  const named = exact ? [exact] : who ? cat.agents.filter((a) => a.name.toLowerCase() === who.toLowerCase() || a.kind.toLowerCase() === who.toLowerCase()) : cat.agents;
  const onMachine = machine ? named.filter((a) => a.machine.toLowerCase() === machine.toLowerCase()) : named;
  let agent = onMachine.find((a) => a.online) || onMachine[0] || null;
  if (!cat.agents.length) unsure.push({ text: who || t, why: "unknown", field: "agent.agent", says: "You have no agent to run it.", does: "Nothing yet: connect a machine with an agent.", fixes: [] });
  else if (!named.length) unsure.push({ text: who, why: "unknown", field: "agent.agent", says: `No agent of yours is called “${who}”.`, does: "Nothing yet: pick one of your agents.", fixes: cat.agents.slice(0, 4).map((a) => ({ label: `${a.name} on ${a.machine}`, set: { agent: a.id } })) });
  else if (machine && !onMachine.length) {
    unsure.push({ text: machine, why: "unknown", field: "agent.machine", says: `${named[0].name} isn't on a machine of yours called “${machine}”.`, does: `It runs on ${named[0].machine} until you pick.`, fixes: named.map((a) => ({ label: a.machine, set: { agent: a.id } })) });
    agent = named.find((a) => a.online) || named[0];
  }
  if (agent) {
    pills.push({ field: "agent.agent", text: agent.name, color: "who", value: agent.id, ...(who ? {} : { guess: `You didn't say who, so ${agent.name} does it.` }) });
    if (!who) guessed.push("agent.agent");
    pills.push({ field: "agent.machine", text: agent.machine, color: "who", value: agent.id, ...(machine || exact ? {} : { guess: `You didn't say where, so it picked ${agent.machine}${agent.online ? ", which is online" : ""}.` }) });
    if (!machine && !exact) guessed.push("agent.machine");
  }
  // Its workspace: the one picked, else the one of the repo it watches (or names), with a folder on its machine.
  const repo = when.parts.find((p) => p.field === "watch.repo" && /^repo:\S+$/.test(p.q || ""))?.q?.slice(5) || ref("repo")[0]?.id;
  const ws = wsRef ? cat.workspaces.find((w) => w.id === wsRef.id) : repo ? cat.workspaces.find((w) => (w.repo || "").toLowerCase().endsWith(repo.toLowerCase())) : null;
  const folder = ws && agent ? ws.folders.find((f) => f.machine === agent.machine_id) : null;
  if (ws) {
    const away = `${ws.name} has no folder on ${agent?.machine || "that machine"}: it runs in the machine's home.`;
    pills.push({ field: "agent.workspace", text: ws.name, color: "who", value: ws.id, ...(wsRef && folder ? {} : { guess: folder ? `It works in ${ws.name}, the workspace of ${repo}.` : away }) });
    if (!wsRef || !folder) guessed.push("agent.workspace");
  }
  pills.push({ field: "agent.model", text: agent?.model || "its usual model", color: "meta", guess: "You didn't say which model, so it uses the agent's own." });
  guessed.push("agent.model");
  // Its prompt: what to do, in their words, with "them" as "it" (each run is for one match, which it reads apart from
  // the prompt), and a note it names as a link to it.
  let prompt = cap(clean(what)).replace(/\b(them|each one|those|these)\b/i, "it");
  for (const r of ref("note")) {
    const n = cat.notes.find((x) => x.id === r.id);
    if (n) prompt = prompt.replace(new RegExp(`(?:\\b(?:our|the|my)\\s+)?${refRe(r.text)}`, "i"), `[[${n.title}]]`);
  }
  for (const n of cat.notes) {
    const re = new RegExp(`\\b(?:our|the|my)?\\s*${n.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    if (n.title.length > 2 && !prompt.includes(`[[${n.title}]]`) && re.test(prompt)) prompt = prompt.replace(re, ` [[${n.title}]]`).replace(/\s+/g, " ");
  }
  if (!/[.!?]$/.test(prompt)) prompt += ".";
  pills.push({ field: "agent.prompt", text: prompt, color: "who", value: prompt });
  pills.push({ field: "agent.thread", text: "a new thread for each", color: "meta", guess: "Each match gets its own thread." }, { field: "watch.most_an_hour", text: `at most ${WATCH_HOURLY} an hour`, color: "meta", guess: "So a busy repo can't start a run a minute." });
  guessed.push("agent.thread", "watch.most_an_hour");
  // A page picked is linked to it: each run is told what it is, and it shows on the page.
  const links: RoutineLink[] = [];
  for (const r of ref("page")) {
    const pg = (cat.pages || []).find((x) => x.id === r.id);
    if (!pg || links.some((l) => l.id === pg.id)) continue;
    links.push({ kind: "page", id: pg.id });
    pills.push({ field: "links", text: `with the page ${pg.title}`, color: "meta", value: pg.id });
  }
  return { kind: "agent", pills, agent: { agent: agent?.id || null, root: folder?.path || null, workspace: ws?.id || null, model: null, prompt, thread: "each" }, links, unsure, guessed };
}

// The When's pills in the order the line reads: the source, what, the conditions, where, the filter, the question.
const ORDER = ["watch.source", "watch.what", "watch.query", "watch.repo", "watch.filter", "watch.ask"];
// A model's reading, as the rules read: its words for the When and the Then, which the rules then place. Null
// when it can't help.
export type ModelAsk = (system: string, prompt: string) => Promise<{ when?: string; then?: string } | null>;
const MODEL_SYSTEM = `You split a person's request to agentbook into when it runs (something to watch for, or a schedule like "every weekday at 9", "hourly", "every Monday at 10:30") and what to do each time, each as short plain words the person might say. Sources: GitHub PRs or issues, Linear issues. Conditions: waiting for my review, assigned to me, mention me, I opened, in <repo>, labeled <label>, that touch <folder>, Todo / In progress / Backlog (Linear), team <KEY> (Linear), or anything that needs judgment ("that look risky"). Then: "have <agent> [on <machine>] <what to do>", or only what to do. Keep names as the person wrote them. Answer JSON: { "when": "...", "then": "..." }.`;

// The sentence, read: by a model first when there is one (its plain words), then by the rules, and checked.
export async function readSentence(said: string, cat: Catalog, model?: ModelAsk | null, picked?: unknown): Promise<Draft> {
  const s = String(said || "").trim().slice(0, 600);
  const refs = refsOf(s, picked, cat);
  let reader: Draft["reader"] = "rules";
  let parts = split(s);
  if (model) {
    try {
      const got = await model(MODEL_SYSTEM, s);
      if (got?.when && typeof got.when === "string") {
        parts = { when: got.when, then: typeof got.then === "string" ? got.then : "" };
        reader = "model";
      }
    } catch {}
  }
  const when = readWhen(parts.when, cat, refs);
  // A routine on a schedule when it says when to run and isn't about watching for something ("every Monday at 10,
  // summarize last week's merged PRs"), or when there's nothing to watch and it says nothing of watching (then it
  // asks when). The model's words for when, if it read them, say the schedule first.
  const watching = /^\s*(?:please\s+)?(?:watch|look out|keep an eye|let me know when|tell me when|notify me when|when\b|if\b|whenever\b)/i.test(s);
  const byModel = reader === "model" ? readSchedule(parts.when) : null;
  const sched = byModel ? { ...byModel, rest: clean(`${byModel.rest} ${parts.then}`) } : readSchedule(s);
  const aboutWatching = watching || when.unsure.some((u) => u.field === "watch.source" && u.why !== "unknown");
  if ((sched && !watching) || (!when.source && !aboutWatching)) return readRoutine(s, sched, cat, reader, refs);
  const then = readThen(parts.then, cat, when, refs);
  const query = when.source === "linear" ? linearQuery({ assignee: when.parts.some((p) => p.q === "assignee:me") ? "me" : "anyone", states: (when.parts.find((p) => p.q?.startsWith("state:"))?.q || "state:unstarted,started").slice(6).split(","), teams: when.parts.filter((p) => p.q?.startsWith("team:")).map((p) => p.q.slice(5)), labels: when.parts.filter((p) => p.q?.startsWith("label:")).map((p) => p.q.slice(6)) }) : [...when.parts.map((p) => p.q).filter(Boolean), "archived:false"].join(" ");
  const sourced = when.source && !when.unsure.some((u) => u.field === "watch.source");
  const watch: RoutineWatch | null = sourced ? { source: when.source, connector: when.connector, query, filter: when.files.length ? { files: when.files } : null, ask: when.ask, most_an_hour: WATCH_HOURLY } : null;
  const unsure = [...when.unsure, ...then.unsure];
  const blocked = !watch ? "What it watches isn't placed yet, so there's nothing to check." : unsure.some((u) => u.field === "agent.agent" || u.field === "agent.prompt") ? "Who runs it isn't placed yet, so a run would have nobody to go to." : null;
  const preset = watch && PRESETS.find((p) => p.watch.source === watch.source && p.watch.query === watch.query && !watch.filter && !watch.ask);
  const name = preset?.name || cap(clean(parts.when.replace(/^\s*(?:please\s+)?(?:watch|look|keep an eye out)\s*(?:out\s+)?(?:for)?\s*/i, ""))).slice(0, 80) || "A watcher";
  return {
    said: s,
    kind: then.kind,
    name,
    watch,
    schedule: null,
    agent: then.agent,
    links: then.links,
    when: [...when.parts.sort((a, b) => ORDER.indexOf(a.field) - ORDER.indexOf(b.field)), { field: "schedule", text: "checked every 2 minutes", color: "meta", guess: "With its connector's sync, which runs every 2 minutes anyway." }],
    then: then.pills,
    guessed: ["schedule", ...when.guessed, ...then.guessed],
    unsure,
    blocked,
    reader,
  };
}

// A routine on a schedule, read: when (its schedule, or yellow with the usual times), and what its agent does each
// run, as a watcher's Then reads (who, where, the prompt in their words). Each run is a new thread.
function readRoutine(said: string, sched: SchedRead | null, cat: Catalog, reader: Draft["reader"], refs: Ref[] = []): Draft {
  const what = sched ? sched.rest : said;
  const then = readThen(what, cat, { source: null, connector: null, parts: [], files: [], ask: null, unsure: [], guessed: [] }, refs);
  const unsure: WatchPart[] = [...(sched ? [] : [{ text: said, why: "unknown" as const, field: "schedule", says: "You didn't say when it runs.", does: "Nothing yet: pick when, or say it, like “every weekday at 9”.", fixes: WHEN_FIXES }]), ...then.unsure];
  const pills = then.pills.filter((p) => p.field !== "watch.most_an_hour").map((p) => (p.field === "agent.thread" ? { ...p, text: "a new thread each run", guess: "Each run gets its own thread." } : p));
  const prompt = then.agent?.prompt || "";
  const name = cap(clean(prompt.replace(/[.!?]+$/, ""))).slice(0, 60) || "A routine";
  return {
    said,
    kind: "agent",
    name,
    watch: null,
    schedule: sched?.schedule || null,
    agent: then.agent,
    links: then.links,
    when: sched ? [{ field: "schedule", text: sched.words, color: "src", ...(sched.guess ? { guess: sched.guess } : {}) }] : [],
    then: pills,
    guessed: [...(sched?.guess ? ["schedule"] : []), ...then.guessed.filter((g) => g !== "watch.most_an_hour")],
    unsure,
    blocked: !sched ? "Say when it runs." : unsure.some((u) => u.field === "agent.agent" || u.field === "agent.prompt") ? "Who runs it, or what it does, isn't placed yet." : null,
    reader,
  };
}
