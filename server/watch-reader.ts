// Reading a watcher's sentence (design/tasks-from-watchers.md, "Making one"): "watch for this, and do that", turned
// into the setup the form shows as pills. Every value is checked against what's the person's (the catalog): a repo
// their GitHub sign-in can't see, or an agent that isn't theirs, is yellow, never a pill. What it can't place stays
// in their words, yellow, with why and the fixes; what they didn't say is a guess, with why.
//
// It reads with rules, no model: the sources agentbook can watch, the conditions a GitHub search or Linear's filter
// can say, and a Then of "put them on Tasks" or "have <agent> [on <machine>] <do something>". A model, when one is
// connected (`model`, a text API), reads first, answering in the same parts; its answer goes through the same checks,
// and anything it gets wrong falls back to the rules. Reading never runs anything: the watcher runs once it's on.

import type { RoutineTasksThen, RoutineWatch, WatchPart } from "../plugin/shared/types.ts";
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
// The setup a sentence reads as.
export interface Draft {
  said: string;
  kind: "tasks" | "agent";
  name: string;
  watch: RoutineWatch | null;
  tasks: RoutineTasksThen | null;
  agent: { agent: string | null; root: string | null; workspace: string | null; model: string | null; prompt: string; thread: "each" } | null;
  when: Pill[];
  then: Pill[];
  guessed: string[];
  unsure: WatchPart[];
  // Why Turn it on stays off, or null: a source, or an agent's prompt, that's yellow.
  blocked: string | null;
  reader: "rules" | "model";
}

const STOP = new Set("watch watching look looking keep an eye out for on the a an that which who whose are is be in my me i of to and or with any all every new open ones one them it its they their when please let know just also only some from".split(" "));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const clean = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, "").trim();

// The sentence split in two: what to watch for, and what to do (none: put it on Tasks).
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
function readWhen(text: string, cat: Catalog): WhenRead {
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
  // The source.
  const linear = /\blinear\b/i.test(low());
  const prs = /\b(prs?|pull[- ]requests?)\b/i.test(low());
  const issues = /\b(issues?|tickets?|bugs?)\b/i.test(low());
  const mail = low().match(/\b(e-?mails?|mail|inbox|gmail)\b/i);
  const unwatchable = low().match(/\b(meetings?|calendar|events?|slack messages?|dms?)\b/i);
  if (linear) {
    take(/\blinear\b/i);
    take(/\b(issues?|tickets?)\b/i);
    out.source = "linear";
    const c = conn("linear");
    if (!c) missing("linear", "Linear", "Linear");
    out.connector = c?.id || null;
    out.parts.push({ field: "watch.source", text: "Linear", color: "src", value: "linear" }, { field: "watch.what", text: "issues", color: "cond" });
  } else if (prs || issues) {
    const m = take(prs ? /\b(prs?|pull[- ]requests?)\b/i : /\b(issues?|tickets?|bugs?)\b/i);
    take(/\bgithub\b/i);
    out.source = "github";
    const c = conn("github");
    if (!c) missing("github", "GitHub", m[0]);
    out.connector = c?.id || null;
    out.parts.push({ field: "watch.source", text: "GitHub", color: "src", value: "github" }, { field: "watch.what", text: prs ? "open PRs" : "open issues", color: "cond", q: prs ? "is:pr is:open" : "is:issue is:open" });
  } else if (mail) {
    take(new RegExp(mail[0], "i"));
    out.unsure.push({ text: mail[0], why: "connector", field: "watch.source", says: "Email can't be watched yet: it needs Gmail as an MCP connector.", does: "Nothing: with no source, there's nothing to check.", fixes: [{ label: "Connect Gmail" }] });
  } else if (unwatchable) {
    take(new RegExp(unwatchable[0], "i"));
    out.unsure.push({ text: unwatchable[0], why: "unwatchable", field: "watch.source", says: `Nothing you've connected can watch ${unwatchable[0]}.`, does: "Nothing: with no source, there's nothing to check.", fixes: [{ label: "Connect one that can" }] });
  } else {
    out.unsure.push({ text: clean(text) || text, why: "unknown", field: "watch.source", says: "agentbook couldn't tell what to watch: GitHub PRs or issues, or Linear issues.", does: "Nothing: with no source, there's nothing to check.", fixes: [{ label: "PRs on GitHub", set: { source: "github", what: "is:pr is:open" } }, { label: "Issues on GitHub", set: { source: "github", what: "is:issue is:open" } }, { label: "Issues on Linear", set: { source: "linear" } }] });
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
  // Repos and organizations: checked against what the sign-in sees.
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
  if (left && left.split(/\s+/).some((w) => !STOP.has(w.toLowerCase()) && w.length > 1)) out.unsure.push({ text: left, why: "unknown", field: "watch.query", says: `agentbook didn't understand “${left}”.`, does: "It's skipped, so it matches more.", fixes: [{ label: "Rephrase" }, { label: "Drop it" }] });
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

// What to do, read: Tasks, or an agent's run; a step whose connector isn't there is yellow.
interface ThenRead {
  kind: "tasks" | "agent";
  pills: Pill[];
  tasks: RoutineTasksThen | null;
  agent: Draft["agent"];
  unsure: WatchPart[];
  guessed: string[];
}
function readThen(text: string, cat: Catalog, when: WhenRead): ThenRead {
  const t = clean(text);
  const tasksThen = (guess?: string): ThenRead => {
    const repoWs = when.source === "github";
    return {
      kind: "tasks",
      pills: [{ field: "then.kind", text: "put each on Tasks", color: "who", ...(guess ? { guess } : {}) }, { field: "tasks.workspace", text: repoWs ? "in its repo's workspace" : "in no workspace", color: "who", value: repoWs ? "repo" : null, guess: repoWs ? "It goes in the workspace of the item's repo, when you have one." : "You didn't say which workspace." }],
      tasks: { workspace: repoWs ? "repo" : null, agent: null, close: when.parts.some((p) => /is:issue/.test(p.q || "")) || when.source === "linear" },
      agent: null,
      unsure: [],
      guessed: [...(guess ? ["kind"] : []), "tasks.workspace"],
    };
  };
  if (!t) return tasksThen("You didn't say what to do, so it puts what it finds on Tasks.");
  if (/\b(put|add)\b.*\b(tasks?|to-?dos?|list)\b/i.test(t)) return tasksThen();
  const notify = t.match(/\b(ping|notify|message|tell|send|email|text)\b.*?\b(slack|discord|teams|sms|whatsapp|telegram|email)\b/i);
  if (notify) {
    const r = tasksThen();
    r.pills = [{ field: "then.kind", text: clean(notify[0]), color: "who" }];
    r.unsure.push({ text: clean(notify[0]), why: "connector", field: "then", says: `${cap(notify[2])} isn't connected, so agentbook can't send there.`, does: "It's skipped, and each match goes on Tasks instead, which says so.", fixes: [{ label: `Connect ${cap(notify[2])}` }, { label: "Tell me on agentbook", set: { kind: "tasks" } }] });
    return r;
  }
  const m = t.match(/^(?:have|get|ask|let)\s+([\w.-]+)(?:\s+(?:on|at|from)\s+([\w.-]+))?\s+(.*)$/i);
  if (!m) {
    const r = tasksThen();
    r.pills = [{ field: "then.kind", text: t, color: "who" }];
    r.unsure.push({ text: t, why: "unknown", field: "then", says: `agentbook didn't understand what to do: “${t}”.`, does: "It puts each match on Tasks until you say.", fixes: [{ label: "Put them on Tasks", set: { kind: "tasks" } }, { label: "Rephrase" }] });
    return r;
  }
  const [, who, machine, what] = m;
  const pills: Pill[] = [];
  const unsure: WatchPart[] = [];
  const guessed: string[] = [];
  const named = cat.agents.filter((a) => a.name.toLowerCase() === who.toLowerCase() || a.kind.toLowerCase() === who.toLowerCase());
  const onMachine = machine ? named.filter((a) => a.machine.toLowerCase() === machine.toLowerCase()) : named;
  let agent = onMachine.find((a) => a.online) || onMachine[0] || null;
  if (!named.length) unsure.push({ text: who, why: "unknown", field: "agent.agent", says: `No agent of yours is called “${who}”.`, does: "Nothing yet: pick one of your agents.", fixes: cat.agents.slice(0, 4).map((a) => ({ label: `${a.name} on ${a.machine}`, set: { agent: a.id } })) });
  else if (machine && !onMachine.length) {
    unsure.push({ text: machine, why: "unknown", field: "agent.machine", says: `${named[0].name} isn't on a machine of yours called “${machine}”.`, does: `It runs on ${named[0].machine} until you pick.`, fixes: named.map((a) => ({ label: a.machine, set: { agent: a.id } })) });
    agent = named.find((a) => a.online) || named[0];
  }
  if (agent) {
    pills.push({ field: "agent.agent", text: agent.name, color: "who", value: agent.id });
    pills.push({ field: "agent.machine", text: agent.machine, color: "who", value: agent.id, ...(machine ? {} : { guess: `You didn't say where, so it picked ${agent.machine}${agent.online ? ", which is online" : ""}.` }) });
    if (!machine) guessed.push("agent.machine");
  }
  // Its workspace: the one of the repo it watches, with a folder on its machine.
  const repo = when.parts.find((p) => p.field === "watch.repo" && /^repo:\S+$/.test(p.q || ""))?.q?.slice(5);
  const ws = repo ? cat.workspaces.find((w) => (w.repo || "").toLowerCase().endsWith(repo.toLowerCase())) : null;
  const folder = ws && agent ? ws.folders.find((f) => f.machine === agent.machine_id) : null;
  if (ws) {
    pills.push({ field: "agent.workspace", text: ws.name, color: "who", value: ws.id, guess: folder ? `It works in ${ws.name}, the workspace of ${repo}.` : `${ws.name} has no folder on ${agent?.machine || "that machine"}: it runs in the machine's home.` });
    guessed.push("agent.workspace");
  }
  pills.push({ field: "agent.model", text: agent?.model || "its usual model", color: "meta", guess: "You didn't say which model, so it uses the agent's own." });
  guessed.push("agent.model");
  // Its prompt: what to do, with "them" and "it" as the item, and a note it names as a link to it.
  let prompt = cap(clean(what)).replace(/\b(them|it|each one|each|those|these)\b/i, "{item}");
  for (const n of cat.notes) {
    const re = new RegExp(`\\b(?:our|the|my)?\\s*${n.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    if (n.title.length > 2 && re.test(prompt)) prompt = prompt.replace(re, ` [[${n.title}]]`).replace(/\s+/g, " ");
  }
  if (!/[.!?]$/.test(prompt)) prompt += ".";
  pills.push({ field: "agent.prompt", text: prompt, color: "who", value: prompt });
  pills.push({ field: "agent.thread", text: "a new thread for each", color: "meta", guess: "Each match gets its own thread." }, { field: "watch.most_an_hour", text: `at most ${WATCH_HOURLY} an hour`, color: "meta", guess: "So a busy repo can't start a run a minute." });
  guessed.push("agent.thread", "watch.most_an_hour");
  return { kind: "agent", pills, tasks: null, agent: { agent: agent?.id || null, root: folder?.path || null, workspace: ws?.id || null, model: null, prompt, thread: "each" }, unsure, guessed };
}

// The When's pills in the order the line reads: the source, what, the conditions, where, the filter, the question.
const ORDER = ["watch.source", "watch.what", "watch.query", "watch.repo", "watch.filter", "watch.ask"];
// A model's reading, as the rules read: its words for the When and the Then, which the rules then place. Null
// when it can't help.
export type ModelAsk = (system: string, prompt: string) => Promise<{ when?: string; then?: string } | null>;
const MODEL_SYSTEM = `You split a person's request to agentbook into what to watch for and what to do with each match, each as short plain words the person might say. Sources: GitHub PRs or issues, Linear issues. Conditions: waiting for my review, assigned to me, mention me, I opened, in <repo>, labeled <label>, that touch <folder>, Todo / In progress / Backlog (Linear), team <KEY> (Linear), or anything that needs judgment ("that look risky"). Then: "put them on Tasks", or "have <agent> [on <machine>] <what to do>". Keep names as the person wrote them. Answer JSON: { "when": "...", "then": "..." }.`;

// The sentence, read: by a model first when there is one (its plain words), then by the rules, and checked.
export async function readSentence(said: string, cat: Catalog, model?: ModelAsk | null): Promise<Draft> {
  const s = String(said || "").trim().slice(0, 600);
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
  const when = readWhen(parts.when, cat);
  const then = readThen(parts.then, cat, when);
  const query = when.source === "linear" ? linearQuery({ assignee: when.parts.some((p) => p.q === "assignee:me") ? "me" : "anyone", states: (when.parts.find((p) => p.q?.startsWith("state:"))?.q || "state:unstarted,started").slice(6).split(","), teams: when.parts.filter((p) => p.q?.startsWith("team:")).map((p) => p.q.slice(5)), labels: when.parts.filter((p) => p.q?.startsWith("label:")).map((p) => p.q.slice(6)) }) : [...when.parts.map((p) => p.q).filter(Boolean), "archived:false"].join(" ");
  const sourced = when.source && !when.unsure.some((u) => u.field === "watch.source");
  const watch: RoutineWatch | null = sourced ? { source: when.source, connector: when.connector, query, filter: when.files.length ? { files: when.files } : null, ask: when.ask, ...(then.kind === "agent" ? { most_an_hour: WATCH_HOURLY } : {}) } : null;
  const unsure = [...when.unsure, ...then.unsure];
  const blocked = !watch ? "What it watches isn't placed yet, so there's nothing to check." : then.kind === "agent" && unsure.some((u) => u.field === "agent.agent" || u.field === "agent.prompt") ? "Who runs it isn't placed yet, so a run would have nobody to go to." : null;
  const preset = watch && PRESETS.find((p) => p.watch.source === watch.source && p.watch.query === watch.query && !watch.filter && !watch.ask);
  const name = preset?.name || cap(clean(parts.when.replace(/^\s*(?:please\s+)?(?:watch|look|keep an eye out)\s*(?:out\s+)?(?:for)?\s*/i, ""))).slice(0, 80) || "A watcher";
  return {
    said: s,
    kind: then.kind,
    name,
    watch,
    tasks: then.tasks,
    agent: then.agent,
    when: [...when.parts.sort((a, b) => ORDER.indexOf(a.field) - ORDER.indexOf(b.field)), { field: "schedule", text: "checked every 2 minutes", color: "meta", guess: "With its connector's sync, which runs every 2 minutes anyway." }],
    then: then.pills,
    guessed: ["schedule", ...when.guessed, ...then.guessed],
    unsure,
    blocked,
    reader,
  };
}
