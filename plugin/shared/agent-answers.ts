// An agent answering a question that another thread of its person's asks them (ab_answer), once they named that thread to
// it: which questions it may answer, what its words mean as an answer, and how an open question reads to an agent. The
// server decides with these (server/api/answers.ts), and the machine whose question it is checks again (post.agent_answer).

import { oneLine } from "./mentions.ts";
import { RUN_ASKS } from "./pipelines.ts";
import type { Question } from "./types.ts";

// The key of an "Approve once, Always approve, Cancel" that Hermes's gateway asks before a command (hermes.ts). It's
// asked as a choice, since it has three answers, but it's an approval.
export const CONFIRM_KEY = "hcc|";
// A pick, a pick of several, or words. An OK (a permission, an approval, a routine's version, a pipeline's even where it's
// a pick between the ways on), a key, a file and a form are its person's alone.
const KINDS = ["choice", "multi", "text"];
const THEIRS = [CONFIRM_KEY, RUN_ASKS];
export const agentMayAnswer = (q: Pick<Question, "kind"> & Partial<Pick<Question, "routine" | "key">>): boolean => KINDS.includes(q.kind) && !q.routine && !THEIRS.some((k) => String(q.key || "").startsWith(k));

// An approval's answers, as its buttons say: its yes, then what else it offers ("Allow for this goal"), its no last.
export function approvals(q: Pick<Question, "options">): string[] {
  const all = (q.options || []).map((o) => o.label);
  return all.length > 2 ? all : [all[0] || "Approve", all[1] || "Reject"];
}

export const ANSWER_MAX = 2000;
// What `said` answers `q` with: one of its options, by its label whatever its case; for one that takes several, their
// labels joined by ", ", as the page sends them; words, where it takes those.
export function answerFrom(q: Pick<Question, "kind" | "options" | "other">, said: unknown): { value: string } | { error: string } {
  const words = String(said ?? "").trim();
  if (!words) return { error: "Say what the answer is." };
  if (words.length > ANSWER_MAX) return { error: `An answer is at most ${ANSWER_MAX} characters.` };
  const labels = (q.options || []).map((o) => o.label);
  if (q.kind === "text" || !labels.length) return { value: words };
  const same = (l: string, w: string) => l.trim().toLowerCase() === w.trim().toLowerCase();
  const one = labels.find((l) => same(l, words));
  if (one) return { value: one };
  if (q.kind === "multi") {
    const picked = severalOf(labels, words);
    if (picked) return { value: picked.join(", ") };
  }
  if (q.other) return { value: words };
  return { error: `"${oneLine(words, 80)}" isn't one of its options: ${labels.map((l) => `"${l}"`).join(", ")}${q.kind === "multi" ? ". It takes several: their labels, joined by commas" : ""}.` };
}
// Labels joined by commas, in the options' order: null when what's between the commas isn't all labels. A label may have
// a comma of its own, so the longest that fits goes first.
function severalOf(labels: string[], words: string): string[] | null {
  const byLength = [...labels].sort((a, b) => b.length - a.length);
  const picked = new Set<string>();
  let rest = words.toLowerCase();
  while (rest) {
    const hit = byLength.find((l) => rest.startsWith(l.toLowerCase()) && /^\s*(,|;|\n|$)/.test(rest.slice(l.length)));
    if (!hit) return null;
    picked.add(hit);
    rest = rest.slice(hit.length).replace(/^[\s,;]+/, "");
  }
  return labels.filter((l) => picked.has(l));
}

// An open question, as another agent of its person's reads it: what it asks, its options and what each means, or, for one
// only its person answers, that it's theirs.
export function questionText(q: Question, person: string): string {
  if (!agentMayAnswer(q)) return `- Only ${person} answers this one (${q.kind === "secret" ? "a key" : q.kind === "file" ? "a file" : q.kind === "form" ? "a form" : q.kind === "permission" ? "a permission" : "an approval"}): "${oneLine(q.title, 300)}"`;
  const options = (q.options || []).map((o) => `    - "${o.label}"${o.detail ? `: ${oneLine(o.detail, 200)}` : ""}`);
  return [
    `- Question ${q.id}, asked ${q.asked.slice(0, 16).replace("T", " ")} UTC: "${oneLine(q.title, 600)}"`,
    q.detail ? `  ${oneLine(q.detail, 1000)}` : "",
    q.preview ? `  Shown with it: ${oneLine(q.preview, 1000)}` : "",
    options.length ? `  ${q.kind === "multi" ? "Pick any of" : "Pick one of"}${q.other ? ", or answer in words" : ""}:\n${options.join("\n")}` : "  Answered in words.",
    q.default ? `  With no answer${q.until ? ` by ${q.until}` : ""}: "${oneLine(q.default, 200)}"${q.until ? "" : ", which never applies on its own"}` : "",
  ].filter(Boolean).join("\n");
}
