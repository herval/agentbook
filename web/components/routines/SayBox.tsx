// The New box's sentence (WatcherForm.tsx), with @ to name what's yours in it. Typing @ lists your agents (each on
// its machine), machines, workspaces, repos, connectors, notes and pages; picking one puts its words in the sentence
// ("Claude on hub", "acme/shop") and keeps what they stand for, by its id, for the reader (server/watch-reader.ts,
// refsOf), so nothing picked is a guess. What's picked is marked in the box, behind its words: a textarea can't mark
// its own. The list's keys are a message box's (MsgBox): ↑ ↓ move, Enter or Tab picks, Esc closes.
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type React from "react";
import { createPortal } from "react-dom";
import { reEsc } from "../../lib/format.ts";
import { Bold, MachineChip } from "../../lib/mentions.tsx";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";

export type RefKind = "agent" | "machine" | "workspace" | "repo" | "connector" | "note" | "page";
// Words of the sentence, and what they stand for.
export interface Ref {
  text: string;
  kind: RefKind;
  id: string;
}
// What's yours that @ can name (/api/watchers/setup).
export interface SayCatalog {
  connectors: { id: string; kind: string; name: string }[];
  tools?: { id: string; kind: string; name: string }[];
  repos: string[];
  workspaces: { id: string; name: string; repo: string | null }[];
  agents: { id: string; name: string; kind: string; machine: string; online: boolean }[];
  notes: { id: string; title: string }[];
  pages?: { id: string; title: string }[];
}
// A row of the list: what picking it puts in the sentence (`text`), what it shows, and the words typing finds it by.
interface Item extends Ref {
  name: string;
  sub: string;
  hay: string;
  icon: IconName;
  machine?: string;
}

const HEADS: Record<RefKind, string> = { agent: "Agents", machine: "Machines", workspace: "Workspaces", repo: "Repos", connector: "Connectors", note: "Docs", page: "Dashboards & pages" };
// What each kind is, in the sentence: who does it (and where), or what it's about.
const TONE: Record<RefKind, "who" | "src"> = { agent: "who", machine: "who", workspace: "who", repo: "src", connector: "src", note: "who", page: "who" };
// How many of each the list shows, before anything's typed after the @ and after.
const SOME: Record<RefKind, [number, number]> = { agent: [6, 8], machine: [3, 6], workspace: [4, 8], repo: [4, 8], connector: [5, 8], note: [3, 6], page: [3, 6] };

// Everything @ can name, in the list's order. An agent's words name its machine when you have more than one.
export function sayItems(cat: SayCatalog): Item[] {
  const machines = [...new Set(cat.agents.map((a) => a.machine))];
  const conns = [...cat.connectors, ...(cat.tools || []).filter((t) => !cat.connectors.some((c) => c.id === t.id))];
  return [
    ...cat.agents.map((a): Item => ({ kind: "agent", id: a.id, text: machines.length > 1 ? `${a.name} on ${a.machine}` : a.name, name: a.name, machine: a.machine, sub: `${a.kind || "Agent"}${a.online ? "" : " · offline"}`, hay: `${a.name} ${a.kind} ${a.machine} agent`, icon: "bot" })),
    ...machines.map((m): Item => ({ kind: "machine", id: m, text: m, name: m, sub: `Machine · ${cat.agents.filter((a) => a.machine === m).map((a) => a.name).join(", ")}`, hay: `${m} machine`, icon: "laptop" })),
    ...cat.workspaces.map((w): Item => ({ kind: "workspace", id: w.id, text: w.name, name: w.name, sub: `Workspace${w.repo ? ` · ${w.repo.replace(/^github\.com\//, "")}` : ""}`, hay: `${w.name} ${w.repo || ""} workspace`, icon: w.repo ? "repo" : "folder" })),
    ...cat.repos.map((r): Item => ({ kind: "repo", id: r, text: r, name: r, sub: "Repo on GitHub", hay: `${r} ${r.split("/")[1] || ""} repo github`, icon: "repo" })),
    ...conns.map((c): Item => ({ kind: "connector", id: c.id, text: c.name, name: c.name, sub: `Connector · ${c.kind}${cat.connectors.some((x) => x.id === c.id) ? " · can be watched" : ""}`, hay: `${c.name} ${c.kind} connector`, icon: "plug" })),
    ...cat.notes.map((n): Item => ({ kind: "note", id: n.id, text: n.title, name: n.title, sub: "Note", hay: `${n.title} note`, icon: "note" })),
    ...(cat.pages || []).map((p): Item => ({ kind: "page", id: p.id, text: p.title, name: p.title, sub: "Artifact", hay: `${p.title} ${p.id} dashboard page`, icon: "page" })),
  ];
}
// The rows for what's typed after the @: each word starts a word of a row's (as the message box's list finds them).
function rowsFor(items: Item[], q: string): Item[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (hay: string) => words.every((w) => new RegExp(`(^|[\\s_,(:/.-])${reEsc(w)}`).test(hay.toLowerCase()));
  const out: Item[] = [];
  for (const kind of Object.keys(HEADS) as RefKind[]) out.push(...items.filter((x) => x.kind === kind && hit(x.hay)).slice(0, SOME[kind][words.length ? 1 : 0]));
  return out;
}
// A ref's words, as whole words (as the reader finds them).
const refRe = (text: string, flags = "i") => new RegExp(`(?<![\\w/-])${reEsc(text)}(?![\\w/-])`, flags);
// The refs whose words are still in the sentence.
export const refsIn = (text: string, refs: Ref[]) => refs.filter((r) => refRe(r.text).test(text));
// The @ being typed, up to the cursor: from an @ at the start of a word, up to three words, no line break.
function atQuery(value: string, at: number): { start: number; q: string } | null {
  const m = value.slice(0, at).match(/(^|[\s(])@([^\s@]*(?: [^\s@]+){0,2})$/);
  return m ? { start: at - m[2].length - 1, q: m[2] } : null;
}

export interface SayBoxProps {
  value: string;
  refs: Ref[];
  cat: SayCatalog | null;
  // A change: the sentence, and the refs still in it.
  onChange: (text: string, refs: Ref[]) => void;
  // Keys the list doesn't take (Enter reads it).
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  placeholder: string;
  label: string;
  autoFocus?: boolean;
}

export function SayBox({ value, refs, cat, onChange, onKeyDown, placeholder, label, autoFocus }: SayBoxProps) {
  const box = useRef<HTMLTextAreaElement>(null);
  const marks = useRef<HTMLDivElement>(null);
  const [list, setList] = useState<{ start: number; q: string; rows: Item[]; sel: number } | null>(null);
  // Where the cursor goes once a pick is drawn.
  const caret = useRef<number | null>(null);
  const items = cat ? sayItems(cat) : [];
  const look = (text: string, at: number) => {
    const a = atQuery(text, at);
    if (!a || !cat) return setList(null);
    const rows = rowsFor(items, a.q);
    // Words typed after an @ that names nothing are just words.
    if (!rows.length && /\s/.test(a.q)) return setList(null);
    setList((was) => ({ ...a, rows, sel: was && was.q === a.q ? Math.min(was.sel, Math.max(0, rows.length - 1)) : 0 }));
  };
  const pick = (i: number) => {
    const x = list?.rows[i];
    const el = box.current;
    if (!x || !el || !list) return;
    const end = list.start + 1 + list.q.length;
    const after = value.slice(end).replace(/^ /, "");
    const text = `${value.slice(0, list.start)}${x.text} ${after}`;
    caret.current = list.start + x.text.length + 1;
    setList(null);
    onChange(text, refsIn(text, [...refs.filter((r) => r.text !== x.text), { text: x.text, kind: x.kind, id: x.id }]));
  };
  useLayoutEffect(() => {
    const el = box.current;
    if (el && caret.current != null) {
      el.focus();
      el.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  });
  // An @ typed before what's yours came in is looked up once it has.
  useEffect(() => {
    const el = box.current;
    if (cat && el && document.activeElement === el) look(el.value, el.selectionStart);
  }, [cat]);
  // The marks scroll with the words.
  const sync = () => {
    if (marks.current && box.current) marks.current.scrollTop = box.current.scrollTop;
  };
  useLayoutEffect(sync, [value]);
  return (
    <div className="say">
      <div className="say-marks" ref={marks} aria-hidden="true">
        {marked(value, refs)}
      </div>
      <textarea
        ref={box}
        rows={2}
        value={value}
        placeholder={placeholder}
        aria-label={label}
        aria-autocomplete="list"
        aria-controls={list ? "say-pop" : undefined}
        aria-activedescendant={list?.rows.length ? `say-${list.sel}` : undefined}
        autoFocus={autoFocus}
        onChange={(e) => {
          const text = e.target.value;
          onChange(text, refsIn(text, refs));
          look(text, e.target.selectionStart);
        }}
        // Not while a pick is drawn: React runs this in the same keydown as Enter, with the box's words from before it.
        onSelect={(e) => caret.current == null && look(e.currentTarget.value, e.currentTarget.selectionStart)}
        onScroll={sync}
        onBlur={() => setList(null)}
        onKeyDown={(e) => {
          if (list && !e.nativeEvent.isComposing) {
            const n = list.rows.length;
            let mine = true;
            if ((e.key === "ArrowDown" || e.key === "ArrowUp") && n) setList({ ...list, sel: (list.sel + (e.key === "ArrowDown" ? 1 : -1) + n) % n });
            else if ((e.key === "Enter" || e.key === "Tab") && n && !e.shiftKey) pick(list.sel);
            else if (e.key === "Escape") setList(null);
            else mine = false;
            if (mine) return e.preventDefault();
          }
          onKeyDown?.(e);
        }}
      />
      {list && box.current ? <SayPop box={box.current} q={list.q} rows={list.rows} sel={list.sel} onPick={pick} /> : null}
    </div>
  );
}

// The sentence as the marks show it: its words see-through, what's picked marked.
function marked(value: string, refs: Ref[]): React.ReactNode[] {
  const spans: { at: number; end: number; r: Ref }[] = [];
  for (const r of refs) {
    const re = new RegExp(refRe(r.text, "").source, "g");
    for (let m = re.exec(value); m; m = re.exec(value)) if (!spans.some((s) => m.index < s.end && m.index + r.text.length > s.at)) spans.push({ at: m.index, end: m.index + r.text.length, r });
  }
  spans.sort((a, b) => a.at - b.at);
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const s of spans) {
    out.push(value.slice(at, s.at), <mark key={s.at} className={`say-ref say-ref--${TONE[s.r.kind]}`}>{value.slice(s.at, s.end)}</mark>);
    at = s.end;
  }
  // A last line break, and the line after it, as the textarea has them.
  out.push(`${value.slice(at)}​`);
  return out;
}

// The list, under the box (over it when there's no room below), on the page's body, as the message box's is.
function SayPop({ box, q, rows, sel, onPick }: { box: HTMLElement; q: string; rows: Item[]; sel: number; onPick: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const place = useCallback(() => {
    const pop = ref.current;
    if (!pop) return;
    const r = box.getBoundingClientRect();
    const width = Math.min(Math.max(320, r.width), innerWidth - 24);
    pop.style.width = `${width}px`;
    pop.style.left = `${Math.max(12, Math.min(r.left, innerWidth - width - 12))}px`;
    const h = pop.offsetHeight;
    pop.style.top = `${r.bottom + h + 8 < innerHeight || r.top - h - 8 < 8 ? r.bottom + 6 : r.top - h - 6}px`;
  }, [box]);
  useLayoutEffect(place);
  // Only as the pick or the words change: a draw in between leaves the list where you scrolled it.
  useLayoutEffect(() => {
    ref.current?.querySelector(".is-on")?.scrollIntoView({ block: "nearest" });
  }, [sel, q]);
  useEffect(() => {
    document.addEventListener("scroll", place, true);
    addEventListener("resize", place);
    return () => {
      document.removeEventListener("scroll", place, true);
      removeEventListener("resize", place);
    };
  }, [place]);
  return createPortal(
    <div className="mention-pop say-pop" role="listbox" id="say-pop" ref={ref} onMouseDown={(e) => e.preventDefault()}>
      <div className="mp-h">{q ? `Matching “${q}”` : "Name one of yours: who runs it, where, what it watches, what it uses"}</div>
      <div className="mp-rows">
        {rows.length ? (
          rows.map((x, i) => (
            <Fragment key={`${x.kind}:${x.id}`}>
              {i === 0 || rows[i - 1].kind !== x.kind ? <p className="mp-h mp-h--in">{HEADS[x.kind]}</p> : null}
              <button className={`mp-row${i === sel ? " is-on" : ""}`} type="button" role="option" id={`say-${i}`} aria-selected={i === sel} onClick={() => onPick(i)}>
                {x.kind === "agent" ? (
                  <span className="mp-k mp-k--av">
                    <Avatar agent={x.id} size="av--xs" />
                  </span>
                ) : (
                  <span className="mp-k">
                    <Icon name={x.icon} />
                  </span>
                )}
                <span className="mp-t">
                  <span className="mp-line">
                    <span className="mp-name">
                      <Bold q={q} s={x.name} />
                    </span>
                    {x.machine ? <MachineChip name={x.machine} q={q} /> : null}
                  </span>
                  <small>
                    <span className="mp-sub">{x.sub}</span>
                  </small>
                </span>
              </button>
            </Fragment>
          ))
        ) : (
          <p className="mp-none">Nothing of yours matches. Keep typing, or a space leaves it as words.</p>
        )}
      </div>
      <div className="mp-keys">
        <span>↑↓ move</span>
        <span>Enter or Tab picks</span>
        <span>Esc closes</span>
      </div>
    </div>,
    document.body,
  );
}
