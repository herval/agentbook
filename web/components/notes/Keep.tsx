// How a doc looks (its font, and how wide its page is), from its head; and at its foot, how agents keep it: what its
// people ask of any agent that works on it, and the routines that bring it up to date.
import { useState } from "react";
import { post } from "../../lib/api.ts";
import { useApp } from "../../lib/store.ts";
import { Icon } from "../Icon.tsx";
import { openRoutineForm, routineRows, routinesHref } from "../routines/routines.ts";
import { GUIDE_MAX } from "../../../plugin/shared/notes.ts";
import { loadNote, setNote } from "./store.ts";
import type { NoteFull } from "./store.ts";

const write = async (n: NoteFull, what: object) => {
  const r = await post(`/api/notes/${encodeURIComponent(n.id)}/write`, what);
  if (r.ok) await loadNote();
  return r.ok;
};

const FONTS = [
  ["", "Sans"],
  ["serif", "Serif"],
  ["mono", "Mono"],
] as const;
const WIDTHS = [
  ["", "Normal"],
  ["wide", "Wide"],
  ["full", "Full"],
] as const;
export function NoteLookPanel({ n }: { n: NoteFull }) {
  const look = n.look || {};
  const seg = (what: "font" | "width", label: string, all: readonly (readonly [string, string])[]) => (
    <div className="nt-look-row">
      <span>{label}</span>
      <div className="seg" role="group" aria-label={label}>
        {all.map(([v, l]) => (
          <button key={v} type="button" className={(look[what] || "") === v ? "is-on" : ""} aria-pressed={(look[what] || "") === v} onClick={() => void write(n, { look: { ...look, [what]: v } })}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <section className="nt-look" aria-label="How it looks">
      {seg("font", "Font", FONTS)}
      {seg("width", "Page width", WIDTHS)}
      <button className="icon-btn" type="button" aria-label="Close" title="Close" onClick={() => setNote({ look: false })}>
        <Icon name="x" />
      </button>
    </section>
  );
}

export function NoteKeep({ n }: { n: NoteFull }) {
  const all = useApp((s) => s.data?.routines);
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const routines = routineRows((all || []).filter((r) => !r.archived && (r.links || []).some((l) => l.kind === "note" && l.id === n.id)), null);
  const keepIt = () => {
    openRoutineForm(null, { note: n.id, name: `Keep “${n.title}” up to date`, prompt: "Bring the doc up to date, as its instructions say." });
    location.hash = routinesHref();
  };
  const save = async () => {
    setBusy(true);
    if (await write(n, { guide: typed })) setTyped(null);
    setBusy(false);
  };
  return (
    <section className="nt-keep" aria-label="How agents keep it">
      <div className="nt-keep-h">
        <Icon name="bot" />
        <h2>How agents keep it</h2>
        <span className="sp"></span>
        {typed === null ? (
          <button className="btn btn--sm" type="button" onClick={() => setTyped(n.guide || "")}>
            {n.guide ? "Change" : "Add instructions"}
          </button>
        ) : null}
        <button className="btn btn--sm" type="button" title="A routine that brings it up to date on a schedule" onClick={keepIt}>
          <Icon name="repeat" />
          Keep it up to date
        </button>
      </div>
      {typed !== null ? (
        <form
          className="nt-keep-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <textarea autoFocus onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)} value={typed} maxLength={GUIDE_MAX} rows={4} aria-label="Instructions for agents" placeholder="What any agent that works on it should know: where its facts come from, what to leave alone, how long it may get" onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setTyped(null)} />
          <div className="nt-keep-acts">
            <button className="btn btn--sm btn--line" type="button" onClick={() => setTyped(null)}>
              Cancel
            </button>
            <button className="btn btn--sm btn--dark" type="submit" disabled={busy}>
              Save
            </button>
          </div>
        </form>
      ) : n.guide ? (
        <p className="nt-guide">{n.guide}</p>
      ) : null}
      {routines.length ? (
        <ul className="nt-routines">
          {routines.map((x) => (
            <li key={x.href}>
              <Icon name="repeat" />
              <a href={x.href}>{x.name}</a>
              <small>{x.waiting ? "Waits for your OK" : x.off ? `${x.when}, paused` : x.when}</small>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
