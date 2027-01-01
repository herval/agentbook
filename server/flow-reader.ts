// A preview only. Offsets are UTF-16 offsets into the owner's original text,
// so even a repeated phrase selects the right sentence in the textarea.
import { readSchedule, readSentence, refsOf, type Catalog } from "./watch-reader.ts";
import type { RoutineWatch } from "../plugin/shared/types.ts";

export type Phrase = {
  from: number; to: number; name: string;
  kind: "agent" | "checks" | "approval" | "trigger" | "unknown";
  condition?: "failed > 0"; agent?: string; prompt?: string; problem?: string;
};
export type Reading = {
  text: string; phrases: Phrase[]; schedule?: string; watch?: RoutineWatch;
  workspace?: string; links: { kind: "page" | "note"; id: string }[]; problem?: string;
};

const gate = /\b(?:approv\w*|permission|confirmation|confirm|ask me|ask for|wait for|review by me|sign[- ]?off)\b/i;
const conditional = /\b(?:if|unless|otherwise|until|when|before|after|then|whenever|only on|except|else)\b/i;
const eq = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
export async function readFlow(text: string, cat: Catalog, picked: unknown, machine: string): Promise<Reading> {
  const refs = refsOf(text, picked, cat);
  const agents = cat.agents.filter((a) => a.machine === machine);
  const phrases: Phrase[] = [];
  const reading: Reading = { text, phrases, links: [] };
  for (const ref of refs) {
    if (ref.kind === "workspace") {
      if (reading.workspace && ref.id !== reading.workspace) reading.problem = "Choose one workspace.";
      reading.workspace = ref.id;
    } else if (ref.kind === "note" || ref.kind === "page") reading.links.push({ kind: ref.kind, id: ref.id });
    else if (ref.kind === "machine" && ref.id !== machine) reading.problem = `Select ${ref.text} in Workspace.`;
  }
  // A watch uses the same checked, rule-based reader as the watcher editor.
  // Preview must never ask a model to resolve an ambiguity or incur a charge.
  const boundaries = [...text.matchAll(/[.!?](?=\s|$)|\n+|$/g)];
  let cursor = 0;
  for (const match of boundaries) {
    const to = match.index + match[0].trimEnd().length;
    let raw = text.slice(cursor, match.index).trim();
    const from = cursor + text.slice(cursor, match.index).search(/\S/);
    cursor = match.index + match[0].length;
    if (!raw) continue;
    let start = from;
    const range = () => ({ from: start, to });
    const unknown = (problem: string) => phrases.push({ ...range(), kind: "unknown", name: "Edit text", problem });
    if (!phrases.length && /^(?:watch|when|whenever|notify me when)\b/i.test(raw)) {
      const info = await readSentence(raw, cat, null, refs);
      const separator = raw.search(/,\s*(?:then\s+)?(?:have|ask|@)|\s+then\s+/i);
      if (!info.watch || separator === -1 || info.unsure.some((u) => u.field.startsWith("watch"))) {
        unknown("Choose the connector, search and action in the editor.");
        continue;
      }
      reading.watch = info.watch;
      const trigger = raw.slice(0, separator);
      phrases.push({ from, to: from + trigger.length, name: info.watch.query, kind: "trigger" });
      raw = raw.slice(separator).replace(/^,?\s*/, "");
      start = from + text.slice(from, match.index).trimEnd().length - raw.length;
    } else if (!phrases.length) {
      const sched = readSchedule(raw);
      if (sched) {
        const cut = sched.rest ? raw.toLowerCase().lastIndexOf(sched.rest.toLowerCase()) : raw.length;
        // Only peel off a prefix. A clock buried in a prompt can refer to
        // the subject of a report, not to the time to start a run.
        if (cut < 1 || readSchedule(raw.slice(0, cut).replace(/,\s*$/, ""))?.rest !== "") {
          unknown("Put the schedule first, followed by a comma.");
          continue;
        }
        reading.schedule = sched.schedule;
        phrases.push({ from, to: from + raw.slice(0, cut).replace(/,?\s*$/, "").length, name: sched.words, kind: "trigger" });
        start += cut;
        raw = raw.slice(cut);
        if (!raw) continue;
      }
    }
    let action = raw.replace(/^then\s+/i, "");
    let condition: Phrase["condition"];
    if (/^if (?:any|checks?|any (?:build )?checks?) fail(?:s|ed)?,\s*/i.test(action) && phrases.at(-1)?.kind === "checks") {
      condition = "failed > 0";
      action = action.slice(action.indexOf(",") + 1).trim();
    }
    if (/^(?:ask me for approval|wait for (?:my )?approval|ask me to approve|approval)$/i.test(action)) {
      phrases.push({ ...range(), kind: "approval", name: "Approval", condition });
      continue;
    }
    if (gate.test(action) || conditional.test(action) || /\b(?:every|daily|weekly|hourly|on weekdays|on weekends|schedule|run the script)\b/i.test(action)) {
      unknown("Separate the trigger, condition and approval from the task.");
      continue;
    }
    if (/^(?:read|check|list) (?:the )?(?:build|ci|pr) checks$/i.test(action)) {
      phrases.push({ ...range(), kind: "checks", name: "Read build checks", condition });
      continue;
    }
    const tail = action.replace(/^(?:have|ask|let)\s+/i, "");
    const named = refs.find((r) => r.kind === "agent" && tail.toLowerCase().startsWith(r.text.toLowerCase() + " "));
    const known = agents.map((a) => a.name).filter((name) => tail.toLowerCase().startsWith(name.toLowerCase() + " ")).sort((a, b) => b.length - a.length)[0];
    const who = named?.text || known || (tail !== action || tail.startsWith("@") ? tail.split(/\s+/)[0] : "");
    const name = who.replace(/^@/, "");
    const found = named ? agents.filter((a) => a.id === named.id) : agents.filter((a) => eq(a.name, name) || eq(a.kind, name));
    const agent = found.length === 1 ? found[0] : null;
    const prompt = tail.slice(who.length).trim().replace(/^to\s+/i, "");
    if (!prompt || /(?:^|\s)@\S|\b(?:and (?:have|ask)|on behalf of)\b/i.test(prompt) || (!who && phrases.some((p) => p.kind !== "trigger"))) {
      unknown("Name one agent and one task per sentence.");
      continue;
    }
    phrases.push({ ...range(), kind: "agent", agent: agent?.id, name: agent?.name || name || "Agent", prompt, condition });
  }
  if (!phrases.some((p) => p.kind !== "trigger")) reading.problem = "Add a step.";
  return reading;
}
