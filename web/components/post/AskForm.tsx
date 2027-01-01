// A form an agent asks you to fill in (ab_form, plugin/shared/forms.ts), in its question's card (Ask.tsx's AskBlock): a
// field for each thing, one Send. What you put in is kept until it's sent, on every card the form shows on, and across a
// reload of the tab but for the files. Mocked in mockups/inline-form.
import { useId, useState } from "react";
import type { ReactNode } from "react";
import { create } from "zustand";
import { pickFile, sendStaged } from "../../lib/api.ts";
import { toast } from "../../lib/toast.ts";
import type { Question } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { formAnswers, valueText } from "../../../plugin/shared/forms.ts";
import type { FormField, FormValue } from "../../../plugin/shared/types.ts";

type Put = FormValue | undefined;
const keptAs = (id: string) => `agentbook.form.${id}`;
function kept(id: string): Put[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(keptAs(id)) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
// By question, what you put in each field (null or undefined: nothing yet, so what its agent did), and the files.
const useForms = create<Record<string, { put: Put[]; files: (File | undefined)[] }>>(() => ({}));
const formOf = (id: string) => useForms.getState()[id] || { put: kept(id), files: [] };
function putIn(id: string, at: number, v: Put, file?: File) {
  const { put, files } = formOf(id);
  const next = { put: Object.assign([...put], { [at]: v }), files: Object.assign([...files], { [at]: file }) };
  useForms.setState({ [id]: next });
  try {
    // A file can't be kept, so neither is its name.
    sessionStorage.setItem(keptAs(id), JSON.stringify([...next.put].map((x, i) => (next.files[i] ? null : x ?? null))));
  } catch {}
}
function forget(id: string) {
  useForms.setState((s) => Object.fromEntries(Object.entries(s).filter(([k]) => k !== id)), true);
  try {
    sessionStorage.removeItem(keptAs(id));
  } catch {}
}

// A flow uses the same controls and per-question draft. Its action also picks
// a route, so it submits the fields with the decision instead of a plain Send.
export function useFormFields(q: Question) {
  const form = useForms((s) => s[q.id]) || formOf(q.id);
  const [wrong, setWrong] = useState<{ at: number; error: string } | null>(null);
  const uid = useId();
  const fields = q.fields || [];
  const now = fields.map((f, at) => form.put[at] ?? f.value ?? null);
  const put = (at: number, v: Put, file?: File) => {
    putIn(q.id, at, v, file);
    if (wrong?.at === at) setWrong(null);
  };
  const controls = fields.length ? (
    <div className="ask-fields">
      {fields.map((f, at) => (
        <Field key={f.label} f={f} id={`${uid}${at}`} value={now[at]} put={(v, file) => put(at, v, file)} error={wrong?.at === at ? wrong.error : ""} />
      ))}
    </div>
  ) : null;
  return { controls, fields, files: form.files, read: () => formAnswers(fields, now), setWrong, clear: () => forget(q.id) };
}

export function AskForm({ q, send }: { q: Question; send: (answers: FormValue[]) => Promise<boolean> }) {
  const { controls, fields, files, read, setWrong, clear } = useFormFields(q);
  const [sending, setSending] = useState(false);
  const submit = async (box: HTMLFormElement) => {
    if (sending) return;
    const a = read();
    if ("error" in a) {
      setWrong(a);
      box.querySelectorAll<HTMLElement>("[data-field]")[a.at]?.querySelector<HTMLElement>("input, textarea, button")?.focus();
      return;
    }
    setSending(true);
    try {
      const answers = [...a.answers];
      for (const [at, f] of fields.entries()) if (f.kind === "file" && files[at]) [answers[at]] = await sendStaged([files[at]], null);
      if (await send(answers)) clear();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit(e.currentTarget);
      }}
    >
      {controls}
      <div className="ask-acts">
        <button className="btn btn--dark ask-form-send" type="submit" disabled={sending}>
          {sending ? "Sending…" : "Send"}
        </button>
      </div>
    </form>
  );
}

const WIDE = ["long", "choice", "several", "switch", "file"];
function Field({ f, id, value, put, error }: { f: FormField; id: string; value: FormValue; put: (v: Put, file?: File) => void; error: string }) {
  const cls = `ask-field${WIDE.includes(f.kind) ? " is-wide" : ""}`;
  const said = error ? { "aria-invalid": true, "aria-describedby": `${id}-e` } : {};
  const under = error ? (
    <p className="ask-miss" id={`${id}-e`} role="alert">
      {error}
    </p>
  ) : null;
  const name = (
    <>
      {f.label}
      {f.optional ? <span className="ask-optional">Optional</span> : null}
    </>
  );
  if (f.kind === "switch")
    return (
      <div className={cls} data-field={f.label}>
        <label className="switch">
          <input type="checkbox" role="switch" checked={value === true} onChange={(e) => put(e.target.checked)} />
          <span className="track" />
          <b>{f.label}</b>
        </label>
      </div>
    );
  if (f.kind === "choice" || f.kind === "several") {
    const several = f.kind === "several";
    const on = Array.isArray(value) ? value : value == null ? [] : [String(value)];
    // An empty pick stays empty: "" and [] are yours, over the one its agent filled in.
    const press = (l: string) => put(several ? (on.includes(l) ? on.filter((x) => x !== l) : [...on, l]) : f.optional && on.includes(l) ? "" : l);
    return (
      <fieldset className={cls} data-field={f.label} {...said}>
        <legend>{name}</legend>
        <div className="ask-picks">
          {(f.options || []).map((o) => (
            <button className={`ask-pick${on.includes(o.label) ? " is-on" : ""}`} type="button" key={o.label} aria-pressed={on.includes(o.label)} onClick={() => press(o.label)}>
              <b>{o.label}</b>
              {o.detail ? <small>{o.detail}</small> : null}
            </button>
          ))}
        </div>
        {under}
      </fieldset>
    );
  }
  if (f.kind === "file")
    return (
      <div className={cls} data-field={f.label} role="group" aria-labelledby={id} {...said}>
        <span className="ask-field-name" id={id}>
          {name}
        </span>
        <div className="ask-file">
          <button className="btn" type="button" onClick={() => pickFile((file) => put(file.name || "pasted.png", file))}>
            <Icon name="clip" />
            <span>{value ? String(value) : "Choose a file"}</span>
          </button>
          {value ? (
            <button className="icon-btn" type="button" aria-label="Remove file" title="Remove file" onClick={() => put(null)}>
              <Icon name="x" />
            </button>
          ) : null}
        </div>
        {under}
      </div>
    );
  const text = value == null ? "" : String(value);
  return (
    <div className={cls} data-field={f.label}>
      <label htmlFor={id}>{name}</label>
      {f.kind === "long" ? (
        <textarea id={id} rows={2} value={text} placeholder={f.placeholder} onChange={(e) => put(e.target.value)} {...said} />
      ) : (
        <input id={id} type={f.kind} {...(f.kind === "number" ? { step: "any", min: f.min, max: f.max, inputMode: "decimal" as const } : {})} value={text} placeholder={f.placeholder} onChange={(e) => put(e.target.value)} {...said} />
      )}
      {under}
    </div>
  );
}

const DAY = /^\d{4}-\d\d-\d\d$/;
const dayWords = (v: string) => new Date(`${v}T12:00`).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
// What you put in a form you sent, by field.
export function FormSaid({ q }: { q: Question }): ReactNode {
  const rows = (q.fields || []).flatMap((f, at) => {
    const v = q.answers?.[at];
    const says = f.kind === "date" && typeof v === "string" && DAY.test(v) ? dayWords(v) : valueText(v);
    return says ? [{ label: f.label, says }] : [];
  });
  return (
    <dl className="ask-said">
      {rows.map((r) => (
        <div key={r.label}>
          <dt>{r.label}</dt>
          <dd>{r.says}</dd>
        </div>
      ))}
    </dl>
  );
}
