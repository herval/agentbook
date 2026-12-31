// app.ts menu1: a chip that opens a menu of rows to pick one (or several, `set`), with a field to find one (`find`),
// as the filter bar's and the composer's menus are.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { flushSync } from "react-dom";
import { useDismiss } from "../lib/hooks.ts";
import { onKeyboard, onScreen, putFixed } from "../lib/screen.ts";
import { Icon } from "./Icon.tsx";

// A row of a menu (menu1): a pick, with what shows of it; or, between groups, a divider ("" for a line), or a hint.
export interface MenuRow {
  value?: string;
  text?: string;
  find?: string;
  face?: ReactNode;
  note?: ReactNode;
  title?: string;
  on?: boolean;
  off?: boolean;
  later?: boolean;
  make?: string;
  of?: string;
  divider?: string;
  hint?: string;
  // A second line under its name (what a preset sets, the words a search found), and × to take it out of the menu (`remove`, its title), which
  // the menu's onRemove hears.
  sub?: ReactNode;
  remove?: string;
  // A pencil that puts a box where its name is, which takes this many letters: the menu's onRename hears the new one.
  rename?: number;
}
export interface MenuPickProps {
  id: string;
  label: string;
  title?: string;
  face: ReactNode;
  rows: MenuRow[];
  set?: boolean;
  none?: boolean;
  find?: boolean;
  onPick: (value: string, row: MenuRow) => void;
  // It opened: for rows that may have changed since they were asked for.
  onOpen?: () => void;
  // What its find box finds ("task, group or page"), the opener's class instead of "opt", the menu's extra class, and
  // whether a ticked row says × too (it takes it out, as a card's + menu does).
  what?: string;
  btnClass?: string;
  menuClass?: string;
  unpick?: boolean;
  // Keep focus in the editor that's open (e.g. mobile compose sheet) so tapping chips doesn't dismiss the virtual keyboard.
  keepFocus?: boolean;
  // Holds the focus as a <select> does, in a form that saves once the focus leaves (a task's edit): shut in any way, the
  // opener has it, and a press on the opener or a row doesn't drop it (Safari gives a button you press none).
  holdsFocus?: boolean;
  // Rows from the server for what's typed (threads by what's in them), under the ones the find box finds here, less any
  // of those. Rejects with why there are none.
  onFind?: (typed: string) => Promise<MenuRow[]>;
  // Whether onFind is asked before anything's typed too: for a menu with nothing of its own to show.
  findUntyped?: boolean;
  // What the find box says, where "Find a ‹what›" isn't all it takes.
  placeholder?: string;
  // The span's extra class ("put-pk").
  cls?: string;
  // A row's × (one with `remove`) heard.
  onRemove?: (value: string) => void;
  // A row's new name (one with `rename`) heard. -> why it can't be called that, or null once it is.
  onRename?: (value: string, name: string) => Promise<string | null>;
  // In the phone's sheet, a head over its rows with Back and its label, which closes it and goes back to the box.
  back?: boolean;
  // What the opener says to a screen reader, where that isn't its label and pick.
  says?: string;
  // What opens instead of the menu (bar/SettingsChip.tsx): `close` shuts it, `refocus` puts a kept focus back in the box.
  panel?: (close: (byKey: boolean) => void, refocus: () => void) => ReactNode;
}

// One option of a new post, all of which have defaults: a word beside its icon that shows what it's set to, quiet
// until you pick something else, and opens the filter bar's menu, with a ✓ by the pick rather than its boxes. Its
// rows are { value, text, face, note, title, on, off } and, between groups, a divider: { divider: "WIP" }, or ""
// for a line. A long one has a box to find one in, and so does one with `find`. The pick is what onPick hears.
// With `none`, nothing is picked: a menu that does something with each pick (Link a thread), not a setting.
// A row with `make` ("New group") makes one: it stays while you find, saying `New group "what you typed"`, and its
// value is then its own plus ":" and what you typed. With `of` ("group"), only a row of that kind (its value
// "group|…") with that very name hides it, where the menu has several kinds. A row with `later` shows only when what
// you type finds it, and { hint } is a line that shows until you type ("12 more: type to find one").
export function MenuPick({ id, label, title, face, rows, set = false, none = false, find = false, onPick, onOpen, what, btnClass, menuClass = "", unpick = false, keepFocus = false, holdsFocus = false, cls = "", onFind, findUntyped, placeholder, onRemove, onRename, back = false, says, panel }: MenuPickProps) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = useCallback((refocus?: boolean) => {
    setOpen(false);
    if ((refocus || holdsFocus) && !keepFocus) opener.current?.focus();
  }, [keepFocus, holdsFocus]);
  const ref = useDismiss<HTMLSpanElement>(open, close);
  useEffect(() => {
    if (open) onOpen?.();
  }, [open]);
  const pick = none ? null : rows.find((r) => r.on) || rows.find((r) => "value" in r);
  const restoreEditor = () => {
    const ed = opener.current?.closest(".compose--sheet")?.querySelector<HTMLElement>("ab-box, textarea");
    if (ed && document.activeElement !== ed) ed.focus({ preventScroll: true });
  };
  // Picking a row closes the menu; one that's already the pick only closes it.
  const choose = (r: MenuRow, byKey: boolean) => {
    if (r.off) return;
    close(byKey);
    if (keepFocus) restoreEditor();
    if (!none && pick && r.value === pick.value && !r.make) return;
    onPick(r.value ?? "", r);
  };
  return (
    <span className={`pk${cls ? ` ${cls}` : btnClass === "put-add" ? " put-pk" : ""}`} data-pk={id} ref={ref} onMouseDown={(e) => holdsFocus && !(e.target as HTMLElement).closest("input") && e.preventDefault()}>
      <button
        ref={opener}
        className={btnClass || `opt${set ? " is-set" : ""}`}
        type="button"
        aria-haspopup={panel ? "dialog" : "menu"}
        aria-expanded={open}
        aria-label={says ?? (none ? label : `${label}: ${pick?.text || ""}`)}
        title={title ?? label}
        onMouseDown={(e) => {
          if (keepFocus) e.preventDefault();
        }}
        onClick={(e) => {
          // The composer's box keeps the focus in Safari for a click on a button: out of it on desktop, so a pick
          // lands; in the mobile sheet, keep focus in the box so the virtual keyboard stays up.
          if (!keepFocus && !open && (document.activeElement as HTMLElement | null)?.matches?.("[data-launch] ab-box, [data-launch] input")) (document.activeElement as HTMLElement).blur();
          if (open) {
            close(!e.detail);
            if (keepFocus) restoreEditor();
            return;
          }
          // Drawn within the tap, so its find box takes the focus there: iOS opens the keyboard only for a focus
          // inside the tap. A menu without one leaves the sheet's box focused.
          // One partly past the edge of a row that scrolls comes into view first: the menu opens at it.
          e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
          flushSync(() => setOpen(true));
          if (keepFocus && !opener.current?.parentElement?.querySelector("[data-pk-q]")) restoreEditor();
        }}
        onKeyDown={(e) => {
          if (open || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
          e.preventDefault();
          setOpen(true);
        }}
      >
        {face}
      </button>
      {open && panel?.((byKey) => {
        close(byKey);
        if (keepFocus) restoreEditor();
      }, restoreEditor)}
      {open && !panel && <PkMenu label={label} rows={rows} findAlways={find} what={what} menuClass={menuClass} unpick={unpick} keepFocus={keepFocus} back={back && keepFocus} onFind={onFind} findUntyped={findUntyped} placeholder={placeholder} onRemove={onRemove} onRename={onRename} onChoose={choose} onClose={() => { close(true); if (keepFocus) restoreEditor(); }} />}
    </span>
  );
}

// A row being renamed: its name in a box. Enter or ✓ saves, Esc leaves the name as it was; what's wrong with the new one
// shows under it. The menu's own keys (the arrows, Esc) are the box's while it's open. Not a form: the menu can be in one
// already (the composer's, which Enter would send).
export function RenameRow({ r, onSave, onDone }: { r: MenuRow; onSave: (name: string) => Promise<string | null>; onDone: () => void }) {
  const [name, setName] = useState(r.text || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    const next = name.trim();
    if (busy || !next) return;
    if (next === r.text) return onDone();
    setBusy(true);
    const why = await onSave(next).catch(() => "Couldn't reach agentbook.");
    setBusy(false);
    if (!why) return onDone();
    setError(why);
  };
  return (
    <div
      className="fb-row pk-rename"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onDone();
        else if (e.key === "Enter" && (e.target as HTMLElement).matches("input") && !e.nativeEvent.isComposing) void save();
        else return;
        e.preventDefault();
      }}
    >
      {r.face}
      <span className="pk-rename-box">
        <input data-pk-name autoFocus value={name} maxLength={r.rename} aria-label="Name" placeholder="Name" autoComplete="off" spellCheck={false} onFocus={(e) => e.target.select()} onChange={(e) => (setName(e.target.value), setError(""))} />
        {error && <small className="auth-err" role="alert">{error}</small>}
      </span>
      <button className="icon-btn fb-x" type="button" aria-label="Save" title="Save" disabled={busy || !name.trim()} onClick={() => void save()}>
        <Icon name="check" />
      </button>
    </div>
  );
}

const FIND_DELAY_MS = 180;
// What onFind has for the find box's words. While the next ones are looked for (`asking`), the last ones' rows stay.
function useFound(typed: string, onFind: MenuPickProps["onFind"], untyped = false) {
  const [got, setGot] = useState<{ typed: string | null; rows: MenuRow[]; error?: string }>({ typed: null, rows: [] });
  const on = !!onFind && (typed.length > 1 || (untyped && !typed));
  useEffect(() => {
    if (!on) return;
    let stale = false;
    const t = setTimeout(() => {
      onFind(typed)
        .then((rows) => ({ rows }), (e) => ({ rows: [], error: e.message }))
        .then((r) => !stale && setGot({ typed, ...r }));
    }, FIND_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [on, typed]);
  const asking = on && got.typed !== typed;
  return { rows: on ? got.rows : [], asking, error: on && !asking ? got.error : undefined };
}

// A row that picks: its face, its name (with what it sets under it), its note, a pencil and an × where it has them, and
// its ✓. `role`: "button" for one in a panel rather than a menu; `set`: the list it opens there.
export function PkRow({ r, value, hidden, typed = "", unpick = false, role = "menuitemradio", set, onChoose, onRemove, onRename }: { r: MenuRow; value?: string; hidden?: boolean; typed?: string; unpick?: boolean; role?: "menuitemradio" | "button"; set?: string; onChoose: (byKey: boolean) => void; onRemove?: (value: string) => void; onRename?: () => void }) {
  const button = role === "button";
  return (
    <button
      className={`fb-row fb-row--one${r.on ? " is-on" : ""}${r.off ? " is-off" : ""}`}
      type="button"
      role={button ? undefined : role}
      aria-checked={button ? undefined : !!r.on}
      aria-pressed={button && r.on ? true : undefined}
      aria-disabled={r.off ? true : undefined}
      hidden={hidden}
      data-pk-value={value}
      data-set={set}
      title={r.title}
      onClick={(e) => onChoose(!e.detail)}
    >
      {r.face}
      {r.sub ? (
        <span className="fb-nm fb-nm--two">
          <span className="fb-nm-t">{r.text}</span>
          <span className="fb-sub">{r.sub}</span>
        </span>
      ) : (
        <span className="fb-nm">{r.make && typed ? `${r.make} “${typed}”` : r.text}</span>
      )}
      {r.note && <span className="fb-n">{r.note}</span>}
      {r.rename && onRename ? (
        <span
          className="icon-btn fb-x"
          role="button"
          tabIndex={-1}
          title="Rename"
          aria-label="Rename"
          data-pk-rename=""
          onClick={(e) => {
            e.stopPropagation();
            onRename();
          }}
        >
          <Icon name="pencil" />
        </span>
      ) : null}
      {r.remove && onRemove ? (
        <span
          className="icon-btn fb-x"
          role="button"
          tabIndex={-1}
          title={r.remove}
          aria-label={r.remove}
          data-pk-remove=""
          onClick={(e) => {
            e.stopPropagation();
            onRemove(String(r.value));
          }}
        >
          <Icon name="x" />
        </span>
      ) : null}
      <span className="fb-on">
        {r.on && <Icon name="check" />}
        {r.on && unpick && <Icon name="x" />}
      </span>
    </button>
  );
}

// The menu itself: its find box when it's long (or always, with `find`), its rows, and "No … called that".
export function PkMenu({ label, rows, findAlways = false, what, menuClass = "", unpick = false, keepFocus = false, back = false, onFind, findUntyped, placeholder, onRemove, onRename, onChoose, onClose }: { label: string; rows: MenuRow[]; findAlways?: boolean; what?: string; menuClass?: string; unpick?: boolean; keepFocus?: boolean; back?: boolean; onFind?: MenuPickProps["onFind"]; findUntyped?: boolean; placeholder?: string; onRemove?: (value: string) => void; onRename?: MenuPickProps["onRename"]; onChoose: (r: MenuRow, byKey: boolean) => void; onClose: () => void }) {
  what ||= label.toLowerCase();
  const [typed, setTyped] = useState("");
  const menu = useRef<HTMLDivElement>(null);
  // The row being renamed, by its value.
  const [naming, setNaming] = useState<string | null>(null);
  // Drawn within the tap, so the box takes the focus there (iOS opens the keyboard only then); done, its row has it.
  const rename = (value: string | null, i: number) => {
    flushSync(() => setNaming(value));
    if (value === null) (menu.current?.querySelector(".fb-list")?.children[i] as HTMLElement | undefined)?.focus({ preventScroll: true });
  };
  const words = typed.trim().toLowerCase();
  const far = useFound(typed.trim(), onFind, findUntyped);
  const hasFind = findAlways || rows.filter((r) => "value" in r).length > 10;
  // A row that makes one stays, named after what's typed, unless a row (of its kind, with `of`) has that very name.
  const same = (of?: string) => rows.some((r) => "value" in r && !r.make && (r.find || r.text || "").toLowerCase() === words && (!of || String(r.value).startsWith(`${of}|`)));
  const shownOf = (r: MenuRow) => (r.make ? !same(r.of) : words ? (r.find || r.text || "").toLowerCase().includes(words) : !r.later);
  // Its find box shows the rows with what's typed in their names, and the dividers over any of them. A divider that's
  // only a line goes too with nothing over it.
  const drawn: { r: MenuRow; hidden: boolean }[] = [];
  let shown = 0;
  let div: { r: MenuRow; hidden: boolean } | null = null;
  let any = false;
  let above = 0;
  const here = new Set<string | undefined>();
  const end = () => div && (div.hidden = !any || (!div.r.divider && !above));
  for (const [i, r] of [...rows, ...far.rows].entries()) {
    if ("divider" in r) {
      end();
      div = { r, hidden: false };
      [any, above] = [false, shown];
      drawn.push(div);
    } else if ("hint" in r) drawn.push({ r, hidden: !!words });
    else {
      const hidden = i < rows.length ? !shownOf(r) : here.has(r.value);
      if (!hidden && i < rows.length) here.add(r.value);
      if (!hidden) [any, shown] = [true, shown + 1];
      drawn.push({ r, hidden });
    }
  }
  end();
  const valueOf = (r: MenuRow) => (r.make ? `${String(r.value).split(":")[0]}${typed.trim() ? `:${typed.trim()}` : ""}` : r.value);
  const rowsNow = () => [...(menu.current?.querySelectorAll<HTMLElement>("[data-pk-value]") || [])].filter((el) => !el.hidden && !el.getAttribute("aria-disabled"));
  // It opens with its find box focused, or else its pick (by keyboard), once it's placed: focused where it hangs below the
  // window, before it flips up (a chip under a thread's reply box), the page would scroll to it. The find box is at its
  // top, so the page needn't move for it at all. In the phone's sheet only the find box takes the focus, so the
  // keyboard stays up; elsewhere on a phone the keyboard comes up with it, and the menu moves over that (useOverKeyboard).
  useLayoutEffect(() => {
    const m = menu.current;
    if (!m) return;
    placePk(m);
    const q = m.querySelector<HTMLElement>("[data-pk-q]");
    if (q) q.focus({ preventScroll: true });
    else if (!keepFocus) (m.querySelector<HTMLElement>(".is-on") || rowsNow()[0])?.focus();
  }, []);
  useOverKeyboard(menu, !keepFocus);
  // What came from the server makes it taller or shorter: placed again, so it stays by its word and on the screen.
  useLayoutEffect(() => {
    if (far.rows.length && !keepFocus && menu.current) replacePk(menu.current);
  }, [far.rows.length ? far.rows : null, keepFocus]);
  return (
    <div
      ref={menu}
      className={`fb-menu pk-menu${menuClass ? ` ${menuClass}` : ""}${back ? " pk-menu--back" : ""}`}
      role="menu"
      aria-label={label}
      onMouseDown={(e) => {
        if (keepFocus && !(e.target as HTMLElement).closest("input")) e.preventDefault();
      }}
      onKeyDown={(e) => {
        // The arrow keys go up and down its rows, and Enter in its find box picks the first it finds.
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          return onClose();
        }
        if (e.key === "Enter" && (e.target as HTMLElement).matches("[data-pk-q]")) {
          e.preventDefault(); // rather than send the composer
          if (far.asking && !here.size) return; // what's under the box is what the last words found
          return rowsNow()[0]?.click();
        }
        if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
        const list = rowsNow();
        if (!list.length) return;
        e.preventDefault();
        const i = list.indexOf(document.activeElement as HTMLElement);
        const down = e.key === "ArrowDown";
        list[i < 0 ? (down ? 0 : list.length - 1) : (i + (down ? 1 : -1) + list.length) % list.length].focus();
      }}
    >
      {back && (
        <div className="pk-head">
          <button className="icon-btn pk-back" type="button" aria-label="Back" title="Back" data-pk-back="" onClick={onClose}>
            <Icon name="back" />
          </button>
          <b>{label}</b>
        </div>
      )}
      {hasFind && (
        <div className="fb-find">
          <Icon name="search" />
          <input data-pk-q placeholder={placeholder || `Find ${/^[aeiou]/.test(what) ? "an" : "a"} ${what}`} aria-label={`Find ${what}`} autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
      )}
      <div className="fb-list">
        {drawn.map(({ r, hidden }, i) =>
          "divider" in r ? (
            <div className="pk-div" role="separator" key={i} hidden={hidden}>
              {r.divider}
            </div>
          ) : "hint" in r ? (
            <p className="pk-more" key={i} hidden={hidden}>
              {r.hint}
            </p>
          ) : onRename && r.rename && naming === r.value ? (
            <RenameRow key={i} r={r} onSave={(name) => onRename(String(r.value), name)} onDone={() => rename(null, i)} />
          ) : (
            <PkRow
              key={i}
              r={r}
              value={valueOf(r)}
              hidden={hidden}
              typed={typed.trim()}
              unpick={unpick}
              onChoose={(byKey) => onChoose({ ...r, value: valueOf(r) }, byKey)}
              onRemove={onRemove}
              onRename={onRename && (() => rename(String(r.value), i))}
            />
          ),
        )}
        <p className="fb-none" hidden={shown > 0 && !far.error}>
          {far.error || (far.asking ? "Searching…" : onFind ? `No ${what} found.` : `No ${what} called that.`)}
        </p>
      </div>
    </div>
  );
}

// A menu opens under its word, or above it where there's no room below (at a page's threads bar's foot), and moves
// left where it would run off the side or past its composer's right edge. It stays under the top bar, its list
// shorter where the window is. In something that scrolls on its own (a page's right column, which is sticky and
// scrolls when it's taller than the window) it floats over the window rather than being cut to it and squeezed into
// what's left of it (a WIP's Add it to a group, with a row and a half showing).
export function placePk(m: HTMLElement) {
  let scroller: HTMLElement | null = null; // the nearest thing around it that scrolls on its own, which would cut it
  for (let el = m.parentElement; el && el !== document.body && !scroller; el = el.parentElement) {
    const cs = getComputedStyle(el);
    if (cs.overflowX !== "visible" || cs.overflowY !== "visible") scroller = el;
  }
  // Measured clipped to its word, so it can't widen the page: on a phone, a menu hanging past the right edge until it
  // moves left (a chip at the right of a thread's foot) widens the layout viewport, and the page drops to its top.
  const holder = m.parentElement;
  const was = holder.style.overflow;
  holder.style.overflow = "clip";
  try {
    placeIn(m, scroller);
  } finally {
    holder.style.overflow = was;
  }
}

// The same for one that's open, with its rows where you scrolled them to.
export function replacePk(m: HTMLElement) {
  const list = m.querySelector<HTMLElement>(".fb-list");
  const at = list?.scrollTop || 0;
  m.removeAttribute("style");
  m.classList.remove("pk-menu--up", "pk-menu--fixed");
  if (list) list.style.maxHeight = "";
  placePk(m);
  if (list) list.scrollTop = at;
}
// Keeps an open menu on what a phone's keyboard leaves of the screen, as it comes up (for the find box) or goes.
// The phone's sheet does that for its own (`on` is off there).
export function useOverKeyboard(menu: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => (on ? onKeyboard(() => menu.current && replacePk(menu.current)) : undefined), [on]);
}

function placeIn(m: HTMLElement, scroller: HTMLElement | null) {
  const box = onScreen(); // above a phone's keyboard, wherever it panned the page to (lib/screen.ts)
  const at = m.parentElement.getBoundingClientRect();
  if (scroller) {
    m.classList.add("pk-menu--fixed");
    putFixed(m, at.left, at.bottom + 6); // under its word, as it would be in its column
  }
  if (!m.closest(".compose--sheet")) box.top = Math.max(box.top, document.querySelector(".top")?.getBoundingClientRect().bottom || 0);
  const r = m.getBoundingClientRect();
  const right = Math.min(box.right - 8, m.closest(".card")?.getBoundingClientRect().right ?? Infinity);
  m.style.left = `${(scroller ? parseFloat(m.style.left) : 0) + Math.max(box.left + 8 - r.left, Math.min(0, right - r.right))}px`;
  const word = Math.min(at.top, box.bottom); // its word's top, or the keyboard's where that covers its word
  const up = r.bottom > box.bottom - 8 && word - box.top > box.bottom - at.bottom;
  if (up) {
    m.classList.add("pk-menu--up");
    if (scroller) m.style.bottom = "auto"; // put by its top, below, once it's as tall as it'll be
    else if (word < at.top) m.style.bottom = `calc(100% + ${at.top - word + 6}px)`;
  }
  const over = r.height - ((up ? word - box.top : box.bottom - at.bottom) - 14); // 6px from its word, 8 from the edge
  const list = over > 0 && m.querySelector<HTMLElement>(".fb-list");
  if (list) list.style.maxHeight = `${Math.max(120, list.getBoundingClientRect().height - over)}px`;
  // Floating over its word: its bottom 6px above it.
  if (up && scroller) {
    const now = m.getBoundingClientRect();
    putFixed(m, now.left, word - 6 - now.height);
  }
}
