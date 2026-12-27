/* A group's find boxes: Add a task finds your other open tasks as you type, Add a WIP your branches and pull
   requests, and Add an artifact your pages and notes, each word the start of a word of one, each with the
   group it's in now (a task, a WIP, a page or a note is in one group at most, so picking one takes it out of that
   one). ↓ on an empty box shows them all; the others show them as you click into it. ↑ ↓ move, Enter or a click puts
   the picked one in the group, Esc closes the list. Enter with none picked adds what's typed as a new task, or picks
   the first one found. Add an artifact ends its list with a new doc and a new dashboard by the title typed.
   Ported from the old page's FINDS, findDraw, findPlace, findClose, findPick and their listeners. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactNode } from "react";
import { post } from "../../lib/api.ts";
import { toast } from "../../lib/toast.ts";
import type { PageRow, TaskRow } from "../../lib/types.ts";
import { openTasks, taskMovedText } from "../tasks/tasks.ts";
import { wipWhy, wipWsName } from "../worktrees/wips.ts";
import type { Wip } from "../worktrees/wips.ts";
import { groupAsk, groupById, groupThingNew, groupThingPut, groupWipPut, thingIn, thingsToAdd, wipsToAdd, wipWhere } from "./groups.ts";
import type { ThingToAdd } from "./groups.ts";
import { Icon } from "../Icon.tsx";
import { ArtFace, WipDot } from "./parts.tsx";
import { reEsc } from "../../lib/format.ts";
import { typeOfPage } from "../../lib/artifacts.ts";

const wordStarts = (words: string[], flags = "iu") => new RegExp(`(?<![\\p{L}\\p{N}])(${words.map(reEsc).join("|")})`, flags);
type Marked = (s: string) => ReactNode;
// What each box finds: the rows it can find (in the group `gid`), their words, their titles, a row, the list's head,
// what it says when nothing's called that, and what picking one does.
interface FindKind<T> {
  open?: boolean;
  rows: (gid: string) => T[];
  // What typing `q` can make, listed after what's found.
  make?: (q: string) => T[];
  text: (x: T) => string;
  title: (x: T) => string;
  row: (x: T, marked: Marked) => ReactNode;
  head: (q: string, found: number) => string;
  none?: string;
  pick: (gid: string, x: T) => Promise<void> | void;
}
const FIND_TASK: FindKind<TaskRow> = {
  rows: (gid) => openTasks().filter((t) => t.group !== gid),
  text: (t) => t.text,
  title: (t) => t.text,
  row: (t, marked) => (
    <span className="fb-t">
      <span className="fb-nm">{marked(t.text)}</span>
      {t.group && groupById(t.group) ? <span className="fb-n">in {groupById(t.group).name}</span> : null}
    </span>
  ),
  head: (q) => (q ? "Or put one of yours in it" : "Put one of yours in it"),
  pick: (gid, t) =>
    groupAsk(groupById(gid), "task", t.text, async () => {
      if ((await post(`/api/tasks/${encodeURIComponent(t.id)}`, { group: gid })).ok) toast(taskMovedText(t, gid));
    }),
};
const FIND_WIP: FindKind<Wip> = {
  open: true,
  rows: (gid) => wipsToAdd(groupById(gid)),
  text: (x) => `${x.title} ${x.branch} ${x.kind === "pr" ? `#${x.number}` : ""} ${wipWsName(x)}`,
  title: (x) => wipWhy(x),
  row: (x, marked) => (
    <>
      <WipDot w={x} />
      <span className="fb-t">
        <span className="fb-nm">{marked(x.title)}</span>
        <span className="fb-n">{wipWhere(x)}</span>
      </span>
    </>
  ),
  head: () => "Your branches and pull requests",
  none: "No other branch or pull request of yours is called that.",
  pick: (gid, x) => groupWipPut(groupById(gid), x),
};
// Your artifacts (pages and notes) that aren't in it, then what's typed as the title of a new one.
type ArtFind = ThingToAdd | { kind: "page" | "note"; make: string };
const FIND_ART: FindKind<ArtFind> = {
  open: true,
  rows: (gid) => thingsToAdd(groupById(gid)),
  make: (q) => [
    { kind: "note", make: q },
    { kind: "page", make: q },
  ],
  text: (x) => ("make" in x ? x.make : `${x.row.title || "Untitled"} ${x.row.id}`),
  title: (x) => ("make" in x ? x.make : x.row.title || "Untitled"),
  row: (x, marked) => {
    if ("make" in x)
      return (
        <>
          <span className="gi-ico" aria-hidden="true">
            <Icon name="plus" />
          </span>
          <span className="fb-t">
            <span className="fb-nm">
              New {x.kind === "page" ? "dashboard" : "doc"} "{x.make}"
            </span>
          </span>
        </>
      );
    const { kind, row: r } = x;
    const was = thingIn(kind, r.id);
    return (
      <>
        <ArtFace kind={kind} type={kind === "page" ? typeOfPage(r as PageRow) : "doc"} of={r} />
        <span className="fb-t">
          <span className="fb-nm">{marked(r.title || "Untitled")}</span>
          {was ? <span className="fb-n">in {was.name}</span> : null}
        </span>
      </>
    );
  },
  head: (_, found) => (found ? "Your artifacts" : ""),
  pick: (gid, x) => {
    const g = groupById(gid);
    if ("make" in x) return groupThingNew(g, x.kind, x.make);
    const title = x.row.title || "Untitled";
    return groupAsk(g, x.kind, title, () => void groupThingPut(g, x.kind, x.row.id, title));
  },
};
export const FINDS = { task: FIND_TASK, wip: FIND_WIP, artifact: FIND_ART };

// The box: its form (`className`), what's typed in it (`value`, `setValue`: Add a task's draft), what's before it,
// and, for Add a task, what Enter does with none picked (`onAdd`). Add a WIP never sends.
export function FindBox({ kind, gid, className, placeholder, label, listLabel, value, setValue, onAdd, onEscape, before }: { kind: keyof typeof FINDS; gid: string; className: string; placeholder: string; label: string; listLabel: string; value: string; setValue: (v: string) => void; onAdd?: () => void; onEscape?: () => void; before: ReactNode }) {
  const k = FINDS[kind] as FindKind<TaskRow | Wip | ArtFind>;
  const [find, setFind] = useState<{ rows: (TaskRow | Wip | ArtFind)[]; sel: number; q: string; found: number } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // The list as what's typed finds it (`all`: every one, with nothing typed), with `sel` picked.
  const draw = (all = false, sel = -1, typed = input.current?.value || "") => {
    const q = typed.trim();
    const words = q.split(/\s+/).filter(Boolean);
    const res = words.map((w) => wordStarts([w]));
    const rows = q || all ? k.rows(gid).filter((x) => res.every((re) => re.test(k.text(x)))).slice(0, 60) : [];
    const found = rows.length;
    if (q && k.make) rows.push(...k.make(q));
    setFind(rows.length || (q && k.none) ? { rows, sel: Math.min(sel, rows.length - 1), q, found } : null);
  };
  const close = () => setFind(null);
  // The right column scrolls in a box of its own, which would cut the list off at its foot, so the list sits over the
  // page, under the box and as wide as it (above it where there's more room there), and follows it as the page
  // scrolls. With the box scrolled out of sight, it closes.
  useLayoutEffect(() => {
    if (!find) return;
    const place = () => {
      const el = list.current;
      const f = form.current;
      if (!el || !f) return;
      const r = f.getBoundingClientRect();
      const bar = document.querySelector(".top")?.getBoundingClientRect().bottom || 0;
      if (r.bottom < bar || r.top > innerHeight) return close();
      const below = innerHeight - r.bottom - 8;
      const up = below < 200 && r.top - bar - 8 > below;
      Object.assign(el.style, { left: `${r.left}px`, width: `${r.width}px`, top: up ? "auto" : `${r.bottom + 2}px`, bottom: up ? `${innerHeight - r.top + 2}px` : "auto" });
      const fl = el.querySelector<HTMLElement>(".fb-list");
      if (fl) fl.style.maxHeight = `${Math.max(100, Math.min(340, (up ? r.top - bar - 8 : below) - 48))}px`;
    };
    place();
    // Once, not as it scrolls: the list's own scroll would bring it back to the picked row.
    list.current?.querySelector(".is-on")?.scrollIntoView({ block: "nearest" });
    addEventListener("scroll", place, true);
    addEventListener("resize", place);
    return () => {
      removeEventListener("scroll", place, true);
      removeEventListener("resize", place);
    };
  }, [find]);
  useEffect(() => close, []);
  // Picking one: the box empties, and it goes in the group.
  const pick = async (i: number) => {
    const x = find?.rows[i];
    if (!x) return;
    setValue("");
    close();
    await k.pick(gid, x);
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const open = !!find;
    if (e.key === "Escape") {
      e.preventDefault();
      if (open) return close();
      setValue("");
      onEscape?.();
      return e.currentTarget.blur();
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return e.key === "ArrowDown" && draw(true, 0);
      const sel = Math.max(-1, Math.min(find.rows.length - 1, find.sel + (e.key === "ArrowDown" ? 1 : -1)));
      return draw(k.open || !e.currentTarget.value.trim(), sel);
    }
    if (e.key !== "Enter") return;
    const at = open ? (find.sel >= 0 ? find.sel : kind !== "task" && find.rows.length ? 0 : -1) : -1;
    if (at >= 0 || kind === "wip") e.preventDefault();
    if (at >= 0) return void pick(at);
    // Closed with a title typed (Esc): Enter lists what can be made of the title.
    if (kind === "artifact" && !open && e.currentTarget.value.trim()) {
      e.preventDefault();
      return draw(true, 0);
    }
    close();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (kind !== "wip") onAdd?.();
  };
  const words = (find?.q || "").split(/\s+/).filter(Boolean);
  const re = words.length ? wordStarts(words, "giu") : null;
  const marked: Marked = (s) => (re ? s.split(re).map((p, i) => (i % 2 ? <b key={i}>{p}</b> : p)) : s);
  return (
    <form className={className} ref={form} onSubmit={submit}>
      {before}
      <input
        ref={input}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          draw(!!k.open, -1, e.target.value);
        }}
        onFocus={(e) => (e.target.value.trim() || k.open) && draw(true)}
        onBlur={close}
        onKeyDown={key}
        placeholder={placeholder}
        maxLength={kind === "task" ? 500 : kind === "wip" ? undefined : 120}
        aria-label={label}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={!!find}
        aria-activedescendant={find && find.sel >= 0 ? `find-${find.sel}` : ""}
      />
      <div className="fb-menu find-list" role="listbox" aria-label={listLabel} hidden={!find} ref={list} onMouseDown={(e) => e.preventDefault()}>
        {find ? (
          <>
            {k.head(find.q, find.found) ? <p className="tf-h">{k.head(find.q, find.found)}</p> : null}
            <div className="fb-list">
              {find.rows.length ? (
                find.rows.map((x, i) => (
                  <button key={i} className={`fb-row fb-row--one${i === find.sel ? " is-on" : ""}`} type="button" role="option" id={`find-${i}`} aria-selected={i === find.sel} tabIndex={-1} title={k.title(x)} onClick={() => pick(i)}>
                    {k.row(x, marked)}
                  </button>
                ))
              ) : (
                <p className="fb-none">{k.none}</p>
              )}
            </div>
          </>
        ) : null}
      </div>
    </form>
  );
}
