// An agent can offer choices, never pick one or decide where an approval leads.
// A form belongs to one visit. Only its owner sees the question. The selected
// labels go into the conversation just like a note written at an approval.
import { fieldsFrom, formAnswers, formText, OPTIONS_MAX } from "../../shared/forms.ts";
import { choiceRoutes, choiceSource, lastVisit, pendingGate, runStage, type PipelineGate, type PipelineRun } from "../../shared/pipelines.ts";
import type { FormField, FormValue } from "../../shared/types.ts";

// The first gate on this step, or the approval immediately after the step when
// that approval takes this result. A different binding must not inherit a form.
export function reviewAfter(r: PipelineRun): PipelineGate | undefined {
  if (!r.thread) return;
  const s = runStage(r);
  if (s.gates.length) return s.gates[0];
  if (s.to.length !== 1) return;
  const next = runStage(r, s.to[0].stage);
  if (next?.approval && !next.inputKey && (!next.inputFrom || next.inputFrom === s.id)) return next.gates[0];
}

export function offered(r: PipelineRun, raw: unknown): FormField[] {
  if (!reviewAfter(r)) throw Error("No approval follows this step. Omit fields.");
  const a = fieldsFrom(raw);
  if ("error" in a) throw Error(a.error);
  if (a.fields.some((f) => !["choice", "several"].includes(f.kind) || f.value != null) || a.fields.every((f) => f.optional))
    throw Error("Offer choices without defaults. At least one choice must be required.");
  return a.fields;
}

// Older agents put their proposals in the public report. Recognize one complete,
// ordered list only when the gate asks for a pick. Don't turn numbered evidence,
// source code, or an agent's preferred option into an answer.
function listed(gate: PipelineGate, result: string): FormField[] | undefined {
  const prompt = gate.prompt?.trim() || "";
  if (!/^(which|choose|select|pick)\b/i.test(prompt)) return;
  const written: FormField[] = [{ label: "Your choice", kind: "text" }];
  const options: { label: string }[] = [];
  let code = false;
  let previous = "";
  for (const line of result.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      code = !code;
      continue;
    }
    if (code || !line.trim()) continue;
    const before = previous;
    previous = line.trim();
    // Numbered Markdown sections are often report structure. Plain lists
    // qualify at the start, or under an explicit heading for alternatives.
    if (/^ {0,3}#{1,6}\s+(?:\*\*|__)?\d+[.)]/.test(line)) return written;
    const m = /^ {0,3}(?:\*\*|__)?(\d+)[.)](?:\*\*|__)?\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    const bold = /^(?:\*\*|__)/.test(previous) || /^(?:\*\*|__)/.test(m[2]);
    if (!options.length && before) {
      // Bold numbering can introduce proposals after prose, but a heading
      // like "How I checked:" scopes even a bold list to that section.
      const heading = /^#{1,6}\s|^(\*\*|__).+\1$|:[*_]*$/.test(before);
      const alternatives = /\b(?:proposals|options|choices|ideas|topics|packages|alternatives|candidates)\b[:\s*_]*$/i.test(before);
      if (!alternatives && (!bold || heading)) return written;
    }
    const name = (bold ? m[2].replace(/^(?:\*\*|__)/, "").split(/\*\*|__/)[0] : m[2].replace(/\*\*|__/g, "")).trim();
    if (!name || Number(m[1]) !== options.length + 1 || options.length >= OPTIONS_MAX) return written;
    options.push({ label: `${m[1]}. ${name}` });
  }
  if (options.length >= 2) {
    const a = fieldsFrom([{ label: "Choice", kind: "choice", options }]);
    if ("fields" in a) return a.fields;
  }
  // A route such as "one chosen" isn't an answer, even for an unstructured report.
  return written;
}

export function pendingFields(r: PipelineRun): FormField[] | undefined {
  const gate = pendingGate(r);
  if (!r.thread || !gate) return;
  const v = lastVisit(r);
  const s = runStage(r);
  const source = choiceSource(r.visits, !!s.approval);
  if (!source || (s.approval && (s.inputKey || (s.inputFrom && s.inputFrom !== source.stage) || runStage(r, source.stage).gates.length))) return;
  if (!v.decisions.length && source.fields) return source.fields;
  // An explicit fork already has choices. Don't infer a second set from the report.
  if (s.to.length > 1 && !choiceRoutes(source.stage, s.to) && v.decisions.length + 1 === s.gates.length) return;
  // A second gate has a different question. Never offer the first list twice.
  return listed(gate, v.decisions.length ? "" : source.result || "");
}

export function selection(r: PipelineRun, edge: number | undefined, answers: FormValue[] | undefined) {
  const fields = pendingFields(r);
  // Returning for another set of options doesn't require choosing a discarded one.
  const s = runStage(r);
  const source = choiceSource(r.visits, !!s.approval);
  const again = edge != null && choiceRoutes(source?.stage, s.to)?.back.includes(edge);
  if (!fields || again) {
    if (answers != null) throw Error("The choices changed. Open the run again.");
    return fields ? { to: source.stage } : {};
  }
  if (!Array.isArray(answers) || answers.length !== fields.length) throw Error("Choose an option before continuing.");
  const a = formAnswers(fields, answers);
  if ("error" in a) throw Error(`${fields[a.at].label}: ${a.error}`);
  return { answers: a.answers, text: formText(fields, a.answers) };
}
