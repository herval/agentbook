// A form an agent asks its person to fill in (ab_form): one question of kind "form" with several fields, sent together.
// What an agent may ask for (fieldsFrom), what an answer to each may be (fieldAnswer), and how the answers read
// (formText). The page checks with these before it sends, and the machine the question is on checks again.

import type { AnswerFile, FormField, FormFile, FormValue, QuestionOption } from "./types.ts";

export const FIELD_KINDS = ["text", "long", "number", "date", "choice", "several", "switch", "file"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];
export const FIELDS_MAX = 8; // about a phone's screen of them
export const OPTIONS_MAX = 8;
const LABEL_MAX = 80;
const TEXT_MAX = 300;
const LONG_MAX = 2000;

const line = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const day = (v: string) => /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

// What `said` answers `f` with, or why it doesn't, as its field says it. Nothing, in an optional field, is null.
export function fieldAnswer(f: FormField, said: unknown): { value: FormValue } | { error: string } {
  if (f.kind === "switch") return { value: said === true };
  const labels = (f.options || []).map((o) => o.label);
  if (f.kind === "several") {
    const on = Array.isArray(said) ? labels.filter((l) => said.includes(l)) : [];
    if (Array.isArray(said) && said.some((x) => !labels.includes(x as string))) return { error: "Pick from the list." };
    return on.length ? { value: on } : f.optional ? { value: null } : { error: "Pick one or more." };
  }
  const words = typeof said === "string" ? said.trim() : typeof said === "number" ? String(said) : "";
  if (!words) return f.optional ? { value: null } : { error: f.kind === "choice" ? "Pick one." : f.kind === "date" ? "Pick a date." : f.kind === "number" ? "Type a number." : f.kind === "file" ? "Choose a file." : `${f.label} is empty.` };
  if (f.kind === "choice") return labels.includes(words) ? { value: words } : { error: "Pick from the list." };
  if (f.kind === "date") return day(words) ? { value: words } : { error: "Pick a date." };
  if (f.kind === "number") {
    const n = Number(words);
    if (!Number.isFinite(n)) return { error: "Type a number." };
    if (f.min != null && n < f.min) return { error: `At least ${f.min}.` };
    if (f.max != null && n > f.max) return { error: `At most ${f.max}.` };
    return { value: n };
  }
  const most = f.kind === "long" ? LONG_MAX : TEXT_MAX;
  return words.length > most ? { error: `At most ${most} characters.` } : { value: words };
}

// All of a form's answers, one for each field in order, or the first that isn't one and its field.
export function formAnswers(fields: FormField[], said: unknown): { answers: FormValue[] } | { error: string; at: number } {
  const list = Array.isArray(said) ? said : [];
  const answers: FormValue[] = [];
  for (const [at, f] of fields.entries()) {
    const a = fieldAnswer(f, list[at]);
    if ("error" in a) return { error: a.error, at };
    answers.push(a.value);
  }
  return { answers };
}

// The fields an agent asks for, from what it sent, or what's wrong with them, in words for it.
export function fieldsFrom(raw: unknown): { fields: FormField[] } | { error: string } {
  if (!Array.isArray(raw) || !raw.length) return { error: "A form needs fields: [{ label, kind }]." };
  if (raw.length > FIELDS_MAX) return { error: `A form takes at most ${FIELDS_MAX} fields, not ${raw.length}: ask for what you can't work out yourself.` };
  const fields: FormField[] = [];
  for (const x of raw) {
    const r = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const label = line(r.label);
    if (!label || label.length > LABEL_MAX) return { error: `Every field needs a label of up to ${LABEL_MAX} characters.` };
    if (fields.some((f) => f.label.toLowerCase() === label.toLowerCase())) return { error: `Two fields are called "${label}": the answers come back by label, so each needs its own.` };
    const kind = (r.kind || (Array.isArray(r.options) && r.options.length ? "choice" : "text")) as FieldKind;
    if (!FIELD_KINDS.includes(kind)) return { error: `"${label}": kind is one of ${FIELD_KINDS.join(", ")}. For a key, use ab_ask with kind secret.` };
    const f: FormField = { label, kind };
    if (kind === "choice" || kind === "several") {
      const options: QuestionOption[] = (Array.isArray(r.options) ? r.options : []).map((o) => {
        if (o && typeof o === "object") return { label: line((o as QuestionOption).label), detail: line((o as QuestionOption).detail).slice(0, 200) || null };
        const [l, ...d] = String(o ?? "").split("|");
        return { label: line(l), detail: line(d.join("|")).slice(0, 200) || null };
      });
      if (options.length < 2 || options.length > OPTIONS_MAX || options.some((o) => !o.label || o.label.length > LABEL_MAX) || new Set(options.map((o) => o.label)).size !== options.length) return { error: `"${label}" needs 2 to ${OPTIONS_MAX} different options, each up to ${LABEL_MAX} characters.` };
      f.options = options;
    }
    if (r.placeholder && ["text", "long", "number"].includes(kind)) f.placeholder = line(r.placeholder).slice(0, 120);
    if (r.optional === true && kind !== "switch") f.optional = true;
    if (kind === "number") {
      for (const k of ["min", "max"] as const) if (r[k] != null && Number.isFinite(Number(r[k]))) f[k] = Number(r[k]);
      if (f.min != null && f.max != null && f.min > f.max) return { error: `"${label}": min is over max.` };
    }
    if (r.value != null && r.value !== "") {
      if (kind === "file") return { error: `"${label}": a file can't be filled in for them.` };
      const a = fieldAnswer(f, valueFrom(f, r.value));
      if ("error" in a) return { error: `"${label}": its value ${JSON.stringify(r.value)} isn't one it takes. ${a.error}` };
      if (a.value != null) f.value = a.value;
    }
    fields.push(f);
  }
  return { fields };
}
// A field's first value as an agent writes it, all of them as text ("on", "Mac, Phone").
function valueFrom(f: FormField, v: unknown): unknown {
  if (f.kind === "switch") return v === true || /^(on|yes|true)$/i.test(String(v).trim());
  if (f.kind === "several" && !Array.isArray(v)) {
    // Labels joined by commas. One can have a comma of its own, so the longest that fits goes first.
    const labels = (f.options || []).map((o) => o.label).sort((a, b) => b.length - a.length);
    const on: string[] = [];
    let rest = String(v).trim();
    while (rest) {
      const hit = labels.find((l) => rest.startsWith(l) && /^\s*(,|$)/.test(rest.slice(l.length)));
      if (!hit) return [rest];
      on.push(hit);
      rest = rest.slice(hit.length).replace(/^[\s,]+/, "");
    }
    return on;
  }
  return v;
}

// An answer in words.
export const valueText = (v: FormValue | undefined): string => (v == null ? "" : v === true ? "Yes" : v === false ? "No" : Array.isArray(v) ? v.join(", ") : String(v));
// The answers as lines, "Label: answer". With `files`, as the agent reads them: where each file is on its machine, and
// which fields were left empty.
export function formText(fields: FormField[], answers: FormValue[], files: FormFile[] | null = null): string {
  return fields
    .flatMap((f, at) => {
      const sent: AnswerFile | undefined = files?.find((x) => x.at === at)?.file;
      const says = sent ? `${sent.name} (${sent.size} bytes), saved at ${sent.path}` : valueText(answers[at]);
      if (!says) return files ? [`${f.label}: (left empty)`] : [];
      return [`${f.label}:${says.includes("\n") ? "\n" : " "}${says}`];
    })
    .join("\n");
}
// Of the answers, the words its person wrote: not a label, an option or a value its agent did.
export const typedIn = (fields: FormField[], answers: unknown): string[] =>
  fields.flatMap((f, at) => {
    const v = Array.isArray(answers) ? answers[at] : null;
    return (f.kind === "text" || f.kind === "long") && typeof v === "string" && v.trim() && v.trim() !== f.value ? [v.trim()] : [];
  });
