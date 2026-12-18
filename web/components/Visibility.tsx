// Who can see what: the levels (Private, Public), the corner of a thing's card that shows and changes its
// level (VisCorner, with its menu of the levels), the chip a card shows for it (LevelChip), each kind's corner, the
// people put on a thread, and an agent's switch. Ported from the old page's "who can see what" section.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, RefObject } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { getJSON, post } from "../lib/api.ts";
import { listText, plural } from "../lib/format.ts";
import { useDismiss } from "../lib/hooks.ts";
import { onScreen, putFixed } from "../lib/screen.ts";
import { agentOf, getApp, setApp, useApp } from "../lib/store.ts";
import { toast } from "../lib/toast.ts";
import type { AgentRow, AgentSeen, GroupRow, Person, Thread, Visibility, WorkspaceRow } from "../lib/types.ts";
import { contactsRe } from "../lib/mentions.tsx";
import { isOwner } from "../lib/may.ts";
import type { Role } from "../../plugin/shared/roles.ts";
import { groupMine, groupPeople } from "./groups/groups.ts";
import { Icon } from "./Icon.tsx";
import type { IconName } from "./Icon.tsx";
import { PersonAvatar } from "./Avatar.tsx";
import { RolePick } from "./people/RolePick.tsx";
import { rolesFor, share, whoIs } from "./people/Sharing.tsx";

// The levels (plugin/shared/visibility.ts): only you and the people you put on it, or your
// contacts too. Each with its icon and its name, and what it means where nothing says more.
export const LEVELS = ["private", "public"] as const;
export const LEVEL_SHOWN = { private: ["lock", "Private"], public: ["globe", "Public"] } as const;
export const LEVEL_WORDS: Record<Visibility, string> = { private: "only you", public: "you and your contacts" };
// Someone else's says it from where you stand: its "you" is its owner.
export const THEIR_LEVEL_WORDS: Record<Visibility, string> = { private: "its owner and the people they put on it", public: "its owner's contacts" };
// A level as it's kept: "followers", from before there were contacts, is public; anything else, or nothing, private.
export const levelOf = (v: unknown): Visibility => (v === "followers" ? "public" : LEVELS.includes(v as never) ? (v as Visibility) : "private");
export const postLevel = (s: { visibility?: Visibility | null; agent?: string | null }, a: Pick<AgentSeen, "visibility"> | null = agentOf(s.agent)): Visibility => (s.visibility ? levelOf(s.visibility) : a?.visibility === "public" ? "public" : "private");

const capFirst = (t: string) => String(t || "").replace(/^./, (c) => c.toUpperCase());
// A class added to the corner's own: " vis-corner--sm" as the old page passed it, or without its space.
const plus = (cls: string) => (cls.trim() ? ` ${cls.trim()}` : "");

// A thread's or a person's thing's level, as a chip on its card (public only; private says nothing).
export function LevelChip({ level, tip }: { level: Visibility | string; tip?: string }) {
  if (levelOf(level) !== "public") return null;
  const [ic, name] = LEVEL_SHOWN.public;
  return (
    <span className="chip chip--public" title={`${name}: ${tip ?? LEVEL_WORDS.public}`}>
      <Icon name={ic} />
      {name}
    </span>
  );
}

// Who can see it, in the top-right corner of its card: its level's icon. Yours opens a menu of the levels (PickMenu) that
// changes it right there; someone else's only says who sees it. `kind`: thread, talk, page, group, task, note, agent,
// workspace, or worktree (`id` its workspace's, with `branch`); `words`: what each level means for it (who's on it
// besides you, while it's private); `cls`: " vis-corner--sm" in a list's row, " vis-corner--float" over a tile,
// " vis-corner--head" in a page's head, by its buttons, " vis-corner--card" in the top-right corner of a page's head
// card, " vis-corner--box" in the composer's box. `has`: what it has when it has none of its own (a thread's agent's, a
// worktree's workspace's): picking it goes back to being as that. `foot`: a line under the levels; `after`: words after
// the toast's. `label`: the level's name and a caret by its icon, as a button in a form's row or a list of facts.
// `onPick`: a pick that isn't saved here (the composer's, the new-group form's) goes to it instead; `onSet`: told what
// was saved, for a screen that keeps its own copy.
export interface VisCornerProps {
  kind: string;
  id: string;
  level: Visibility | string | null | undefined;
  mine?: boolean;
  edit?: boolean;
  words?: Partial<Record<Visibility, string>>;
  levels?: readonly string[];
  branch?: string;
  has?: string;
  foot?: string;
  tip?: string;
  cls?: string;
  label?: boolean;
  keepFocus?: boolean;
  after?: string;
  // Private, and someone besides you sees it: people in place of the lock.
  shared?: boolean;
  onPick?: (level: Visibility) => void;
  onSet?: (level: Visibility | null) => void;
}

// The one menu open: opening another closes it, as the old page had one.
let closeOpen: (() => void) | null = null;

// A menu a small button opens over the page (a corner's levels, someone's role on the Sharing panel): the only one
// open, put by its button (under it, or over it with no room below), the row it has ticked focused; scrolling anything
// else, resizing the window or going elsewhere closes it, as a press outside it does.
export function usePickMenu<B extends HTMLElement>(opts: PopOpts = {}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<B>(null);
  const close = useCallback(() => setOpen(false), []);
  return { open, setOpen, close, btn, pop: usePop(open, close, btn, opts) };
}
// `keepFocus`: the menu says itself what's focused in it. `start`: on its button's left edge, not its right.
interface PopOpts {
  keepFocus?: boolean;
  start?: boolean;
}
// The menu's own part of that: put by what it's opened from (`btn`), again when it grows or shrinks.
export function usePop(open: boolean, close: () => void, btn: RefObject<HTMLElement | null>, { keepFocus = false, start = false }: PopOpts = {}) {
  const pop = useDismiss<HTMLDivElement>(open, close);
  useLayoutEffect(() => {
    const el = pop.current;
    if (!open || !el || !btn.current) return;
    const put = () => {
      const r = btn.current?.getBoundingClientRect();
      if (!r) return;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const s = onScreen(); // above a phone's keyboard, wherever it panned the page to (lib/screen.ts)
      putFixed(el, Math.max(s.left + 8, Math.min(start ? r.left : r.right - w, s.right - w - 8)), r.bottom + 6 + h > s.bottom - 8 ? Math.max(s.top + 8, r.top - h - 6) : r.bottom + 6);
    };
    put();
    const seen = new ResizeObserver(put);
    seen.observe(el);
    window.visualViewport?.addEventListener("resize", put);
    if (!keepFocus) el.querySelector<HTMLElement>(".is-on")?.focus({ preventScroll: true });
    return () => {
      seen.disconnect();
      window.visualViewport?.removeEventListener("resize", put);
    };
  }, [open, pop, btn, keepFocus, start]);
  useEffect(() => {
    if (!open) return;
    if (closeOpen && closeOpen !== close) closeOpen();
    closeOpen = close;
    // Typing in its find box brings a phone's keyboard up, which shortens the window and may scroll the page.
    const finding = () => pop.current?.contains(document.activeElement) && document.activeElement?.matches("input");
    const wide = window.innerWidth;
    const scroll = (e: Event) => !pop.current?.contains(e.target as Node) && !finding() && close();
    const resize = () => (window.innerWidth !== wide || !finding()) && close();
    window.addEventListener("scroll", scroll, { passive: true, capture: true });
    window.addEventListener("resize", resize);
    window.addEventListener("hashchange", close);
    return () => {
      if (closeOpen === close) closeOpen = null;
      window.removeEventListener("scroll", scroll, { capture: true });
      window.removeEventListener("resize", resize);
      window.removeEventListener("hashchange", close);
    };
  }, [open, close, pop]);
  return pop;
}

export function VisCorner({ kind, id, level, mine = true, edit = mine, words = {}, levels = LEVELS, branch = "", has = "", foot = "", tip = "", cls = "", label = false, keepFocus = false, after = "", shared = false, onPick, onSet }: VisCornerProps) {
  const { open, setOpen, close, btn, pop } = usePickMenu<HTMLSpanElement>({ keepFocus });
  // What you just picked shows at once, until what it's given says it changed (the stream brings the rest).
  const [picked, setPicked] = useState<{ from: unknown; to: Visibility } | null>(null);
  const lv = picked && picked.from === level ? picked.to : levelOf(level);
  const [levelIcon, name] = LEVEL_SHOWN[lv];
  const ic = shared && lv === "private" ? "group" : levelIcon;
  const all = { ...LEVEL_WORDS, ...words };
  const says = tip || `${name}: ${mine ? all[lv] : THEIR_LEVEL_WORDS[lv]}`;

  if (!edit)
    return (
      <span className={`vis-corner is-ro${plus(cls)}`} title={says} aria-label={says}>
        <Icon name={ic} />
      </span>
    );

  // Its card may be a link: a click on the corner opens its menu (or closes it), and goes no further.
  const toggle = (e: ReactMouseEvent | ReactKeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOpen(!open);
  };
  // Open, a press on it closes it (its click), rather than the press outside closing it and the click opening it again.
  const press = (e: ReactMouseEvent) => {
    if (keepFocus) e.preventDefault();
    if (open) e.stopPropagation();
  };
  // Picking a level: a pick kept elsewhere goes there; else it's saved, and shows at once.
  const pick = async (to: Visibility) => {
    close();
    if (to === lv) return;
    if (onPick) return onPick(to);
    const from = level;
    const r = await setVisOf({ kind, id, branch, has, after, words: all }, to);
    if (r === false) return;
    setPicked({ from, to });
    onSet?.(r);
  };
  const shown = levels.filter((l): l is Visibility => LEVELS.includes(l as never));
  return (
    <>
      <span
        ref={btn}
        className={`${label ? "btn vis-pick" : "vis-corner"} is-${lv}${plus(cls)}`}
        role="button"
        tabIndex={0}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Who can see it: ${says}`}
        title={`${says}. Change it`}
        data-vis-corner=""
        onMouseDown={press}
        onClick={toggle}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && toggle(e)}
      >
        <Icon name={ic} />
        {label && (
          <>
            {name}
            <Icon name="down" className="caret" />
          </>
        )}
      </span>
      {open &&
        createPortal(
          <PickMenu popRef={pop} title="Who can see it" rows={shown.map((l) => ({ id: l, icon: LEVEL_SHOWN[l][0], name: LEVEL_SHOWN[l][1], words: capFirst(all[l]) }))} on={lv} foot={foot} keepFocus={keepFocus} onPick={pick} onClose={close} />,
          document.body,
        )}
    </>
  );
}

// That menu (usePickMenu), over the page and not in its button's card, which may be a link: what can be picked, each with
// what it means here, the one it has ticked (`off`: one that can't be picked, saying why). A click anywhere else, Escape
// or scrolling closes it. What happens in it stays in it: the card it's drawn from never hears of its clicks and keys.
export interface PickRow<T extends string> {
  id: T;
  icon: IconName;
  name: string;
  words: string;
  off?: boolean;
}
export function PickMenu<T extends string>({ popRef, title, rows, on, foot = "", keepFocus = false, onPick, onClose }: { popRef: RefObject<HTMLDivElement | null>; title: string; rows: PickRow<T>[]; on: T; foot?: string; keepFocus?: boolean; onPick: (id: T) => void; onClose: () => void }) {
  // Up and down move between the rows; Escape closes it.
  const keys = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === "Escape") return onClose();
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const list = [...e.currentTarget.querySelectorAll<HTMLElement>(".fb-row:not(:disabled)")];
    const i = list.indexOf(document.activeElement as HTMLElement);
    list[(i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length]?.focus();
    e.preventDefault();
  };
  return (
    <div
      className="fb-menu vis-pop"
      role="menu"
      aria-label={title}
      ref={popRef}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        if (keepFocus) e.preventDefault();
        e.stopPropagation();
      }}
      onKeyDown={keys}
    >
      <p className="vis-pop-h">{title}</p>
      <div className="fb-list">
        {rows.map((x) => (
          <button
            key={x.id}
            className={`fb-row fb-row--one${x.id === on ? " is-on" : ""}`}
            type="button"
            role="menuitemradio"
            aria-checked={x.id === on}
            disabled={x.off}
            onClick={(e) => {
              e.preventDefault();
              onPick(x.id);
            }}
          >
            <Icon name={x.icon} />
            <span className="vis-pop-t">
              <span className="fb-nm">{x.name}</span>
              <span className="fb-n">{x.words}</span>
            </span>
            <span className="fb-on">{x.id === on && <Icon name="check" />}</span>
          </button>
        ))}
      </div>
      {foot && <p className="vis-pop-f">{foot}</p>}
    </div>
  );
}

// What a corner's pick changes: what it is, and what its menu said each level means.
interface VisWrite {
  kind: string;
  id: string;
  branch?: string;
  has?: string;
  after?: string;
  words: Record<Visibility, string>;
}
// The route each kind's level is changed at (a workspace's and a worktree's are setWsVis's).
const ROUTES: Record<string, (at: string) => string> = {
  thread: (at) => `/api/sessions/${at}/visibility`,
  talk: (at) => `/api/talks/${at}`,
  page: (at) => `/api/pages/${at}/visibility`,
  group: (at) => `/api/groups/${at}/visibility`,
  task: (at) => `/api/tasks/${at}/visibility`,
  agent: (at) => `/api/agents/${at}/visibility`,
  note: (at) => `/api/notes/${at}/visibility`,
};

// What changes who sees a workspace, or one of its worktrees; the chrome's copy says so at once.
async function setWsVis(id: string, body: { visibility: Visibility | null; branch?: string }) {
  const r = await post<{ visibility?: WorkspaceRow["visibility"]; worktrees?: Record<string, Visibility> }>(`/api/workspaces/${encodeURIComponent(id)}/visibility`, body);
  if (r.ok) setApp((s) => (s.data?.workspaces ? { data: { ...s.data, workspaces: s.data.workspaces.map((w) => (w.id === id ? { ...w, visibility: r.data.visibility, worktrees: r.data.worktrees } : w)) } } : {}));
  return r;
}

// The copies of a thing the page holds (the chrome's tasks, pages, groups and notes, the thread rows, the feed's
// records, the thread open) take its new level at once; the stream brings the rest.
function patchCopies(id: string, visibility: Visibility | null) {
  setApp((s) => {
    const list = <T extends { id: string }>(l: T[] | undefined): T[] | undefined => (l?.some((x) => x.id === id) ? l.map((x) => (x.id === id ? { ...x, visibility } : x)) : l);
    const d = s.data;
    const records = s.feed && { ...s.feed.records };
    for (const k of [`thread:${id}`, `page:${id}`]) if (records?.[k]) records[k] = { ...records[k], visibility };
    return {
      ...(d ? { data: { ...d, tasks: list(d.tasks), pages: list(d.pages), groups: list(d.groups), notes: list(d.notes) } } : {}),
      ...(s.rows[id] ? { rows: { ...s.rows, [id]: { ...s.rows[id], visibility } } } : {}),
      ...(s.more[id] ? { more: { ...s.more, [id]: { ...s.more[id], visibility } } } : {}),
      ...(records ? { feed: { ...s.feed, records } } : {}),
      ...(s.open?.id === id && s.open.detail ? { open: { ...s.open, detail: { ...s.open.detail, visibility } } } : {}),
    };
  });
}

// Changing it: the same routes each page's own picker uses, and the copies here say so at once (the stream brings
// the rest). A thread or worktree set to what its agent or workspace has goes back to being as it (null). What it
// saved, or false when it couldn't (post said why).
async function setVisOf(d: VisWrite, visibility: Visibility): Promise<Visibility | null | false> {
  const at = encodeURIComponent(d.id);
  const set = d.has && visibility === d.has ? null : visibility;
  const ws = d.kind === "worktree" || d.kind === "workspace";
  if (!ws && !ROUTES[d.kind]) return false;
  const r = ws ? await setWsVis(d.id, d.kind === "worktree" ? { visibility: set, branch: d.branch } : { visibility: set }) : await post(ROUTES[d.kind](at), { visibility: set });
  if (!r.ok) return false; // post said why
  // An agent (AgentVisSwitch): its threads follow it, unless set themselves.
  if (d.kind === "agent") {
    setApp((s) => (s.data ? { data: { ...s.data, agents: s.data.agents.map((a) => (a.id === d.id ? { ...a, visibility: visibility as AgentRow["visibility"] } : a)) } } : {}));
    const own = getApp().data?.agents.find((x) => x.id === d.id)?.public_threads || 0;
    toast(visibility === "public" ? "Public: your contacts can see it, and its threads unless you make one private." : `Private: only you can see it and its threads${own ? `, except the ${plural(own, "thread")} you made public, which your contacts see without it` : ""}.`);
    return set;
  }
  if (!ws) patchCopies(d.id, set);
  toast(`${LEVEL_SHOWN[visibility][1]}: ${d.words[visibility]} can see it now.${d.after || ""}`);
  return set;
}

// Who sees a thread of yours while it's private, by name: the people you put on it, and whoever sees it through a group, a
// page, a task or a doc it's in.
const alsoSee = (s: Pick<Thread, "people" | "through">): string[] => [...new Set([...(s.people || []), ...(s.through || [])].map((x) => x.user))];
export function privateWords(s: Pick<Thread, "people" | "through">): { shared: boolean; words: { private: string } } {
  const names = alsoSee(s).map((u) => `@${u}`);
  const more = (s.through || []).reduce((n, x) => n + (x.more || 0), 0);
  const named = names.length + more > 4 ? names.slice(0, 3) : names;
  const others = names.length - named.length + more;
  const shown = others ? [...named, others === 1 ? "1 other" : `${others} others`] : named;
  return { shared: names.length > 0, words: { private: names.length ? listText(["you", ...shown]) : "only you" } };
}
// Each kind's corner. A thread of an agent's: yours, its level (its own, else its agent's), and the people you put on
// it see it while it's private; someone else's, how you see it.
export function ThreadCorner({ s, cls = "" }: { s: Thread; cls?: string }) {
  // Only its agent's level: its record changes on each of its threads' turns, which drew every card's corner again.
  const has = useApp((st) => (agentOf(s.agent, st.data).visibility === "public" ? "public" : "private"));
  if (s.mine === false) return <VisCorner kind="thread" id={s.id} level={s.public ? "public" : "private"} mine={false} edit={isOwner(s)} cls={cls} tip={s.public ? "Public" : "Private"} />;
  return <VisCorner kind="thread" id={s.id} level={postLevel(s, { visibility: has })} cls={cls} has={has} {...privateWords(s)} />;
}
// A page: the people on it see it too.
export const PageCorner = ({ page, cls = "" }: { page: { id: string; visibility?: Visibility | null; mine?: boolean; role?: Role | null }; cls?: string }) => <VisCorner kind="page" id={page.id} level={page.visibility} mine={page.mine !== false} edit={isOwner(page)} cls={cls} words={{ private: "you and the people on it", public: "you, the people on it and your contacts" }} />;
// A group: the people in it see it; an archived one's stays as it was.
export const GroupCorner = ({ g, cls = "" }: { g: GroupRow; cls?: string }) => <VisCorner kind="group" id={g.id} level={g.visibility} mine={groupMine(g)} edit={isOwner(g) && !g.archived} cls={cls} words={{ private: groupPeople(g).length ? "you and the people in it" : "only you", public: `${groupPeople(g).length ? "you, the people in it" : "you"} and your contacts` }} />;
// A task: the people on it see it. A to-do a thread keeps (a task with `scope`) has none: it's on no one's list to
// share.
export const TaskCorner = ({ task, cls = "" }: { task: { id: string; visibility?: Visibility | null; scope?: unknown; mine?: boolean; role?: Role | null; people?: readonly unknown[] }; cls?: string }) => (task.scope ? null : <VisCorner kind="task" id={task.id} level={task.visibility} mine={task.mine !== false} edit={isOwner(task)} cls={cls} words={{ private: task.people?.length ? "you and the people on it" : "only you", public: `${task.people?.length ? "you, the people on it" : "you"} and your contacts` }} />);
// A note: the people on it see it; an archived one's stays as it was.
export const NoteCorner = ({ n, cls = "" }: { n: { id: string; visibility?: Visibility | null; mine?: boolean; role?: Role | null; archived?: boolean | string | null; people?: readonly unknown[] }; cls?: string }) => (
  <VisCorner kind="note" id={n.id} level={n.visibility} mine={n.mine !== false} edit={isOwner(n) && !n.archived} cls={cls} words={{ private: n.people?.length ? "you and the people on it" : "only you", public: `${n.people?.length ? "you, the people on it" : "you"} and your contacts` }} />
);
// A workspace: its worktrees go with it, unless set otherwise.
export const WsCorner = ({ w, cls = "" }: { w: { id: string; visibility?: Visibility | null }; cls?: string }) => <VisCorner kind="workspace" id={w.id} level={w.visibility} cls={cls} after=" Worktrees go with it, unless set otherwise." />;
// A worktree of yours in a workspace of yours (`ws`, its id): as its workspace, unless it has its own; picking what the
// workspace has goes back to being as it. Others who may see it read its commits, changes and pull request, never its
// folder.
export function TreeCorner({ ws, branch, cls = "" }: { ws: string; branch: string; cls?: string }) {
  const w = useApp((s) => s.data?.workspaces?.find((x) => x.id === ws));
  if (!w || !branch) return null;
  const own = w.worktrees?.[branch];
  const wsLevel = levelOf(w.visibility);
  const foot = `${own == null ? `As ${w.name}, which is` : `Set for this worktree. ${w.name} is`} ${LEVEL_SHOWN[wsLevel][1].toLowerCase()}.${levelOf(own ?? w.visibility) !== "private" ? " Others read its commits, changes and pull request, never where it's checked out." : ""}`;
  return <VisCorner kind="worktree" id={w.id} level={own ?? w.visibility} branch={branch} has={wsLevel} cls={cls} foot={foot} />;
}

// An agent you own: private (only you) or public (your contacts). Its posts go with it, unless set themselves.
// Deactivated or active. `quiet`: no toast for the switch (the Agents list's edit mode).
export function AgentVisSwitch({ a, quiet = false }: { a: AgentSeen; quiet?: boolean }) {
  return (
    <>
      <VisCorner kind="agent" id={a.id} level={a.visibility === "public" ? "public" : "private"} levels={["private", "public"]} cls="vis-corner--head" words={{ private: "only you, and its threads unless you make one public", public: "your contacts, and its threads unless you make one private" }} />
      {a.hidden ? (
        <button className="btn btn--line" type="button" title="Activate this agent to start new threads and show it in your sidebar and feed." onClick={() => hideAgent(a.id, false, quiet)}>
          <Icon name="eye" />
          Activate
        </button>
      ) : (
        <button className="btn btn--line" type="button" title="Prevent new threads and hide this agent from your sidebar and feed. Existing threads continue." onClick={() => hideAgent(a.id, true, quiet)}>
          <Icon name="eyeOff" />
          Deactivate
        </button>
      )}
    </>
  );
}
// The stored hidden setting also prevents new threads. Every switch updates both views immediately.
export async function hideAgent(id: string, hidden: boolean, quiet = false) {
  const r = await post(`/api/agents/${encodeURIComponent(id)}/hidden`, { hidden });
  if (r.ok) {
    setApp((s) => s.data?.agents ? { data: { ...s.data, agents: s.data.agents.map((a) => a.id === id ? { ...a, hidden, inactive: hidden } : a) } } : {});
    if (!quiet) toast(hidden ? `${agentOf(id).name} is deactivated. New threads are blocked; existing threads continue.` : `${agentOf(id).name} is active and can start new threads again.`);
  }
  return r;
}

// The copies of a thread the page holds take its people at once.
export function patchPeople(id: string, people: NonNullable<Thread["people"]>) {
  setApp((s) => ({
    ...(s.rows[id] ? { rows: { ...s.rows, [id]: { ...s.rows[id], people } } } : {}),
    ...(s.more[id] ? { more: { ...s.more, [id]: { ...s.more[id], people } } } : {}),
    ...(s.open?.id === id && s.open.detail ? { open: { ...s.open, detail: { ...s.open.detail, people } } } : {}),
  }));
}
// Your contacts, as a thread can have them put on it: none deleted or turned off.
export const contactsOf = (people: Person[] | null | undefined): Person[] => (people || []).filter((p) => p.contact && !p.deleted && !p.disabled);
// Contacts a message of yours named who can't see its thread, by the thread's id: a bar over its reply box offers to
// put them on it (ShareAsk), until you do, or say not now.
type Unseen = { user: string; display_name: string }[];
const useShareAsk = create<Record<string, Unseen>>(() => ({}));
// After a message of yours in thread `id`: the contacts its words name (@handle), and of those, the ones the server says
// can't see it (on it, on a task or in a group it's in, or your contact while it's public, they can).
export async function askToShare(id: string, text: string) {
  const re = contactsRe();
  if (!re || !text) return;
  const named = [...new Set([...text.matchAll(re)].map((m) => m[2].toLowerCase()))];
  if (!named.length) return;
  const r = await getJSON<{ people: Unseen }>(`/api/threads/${encodeURIComponent(id)}/unseen?people=${encodeURIComponent(named.join(","))}`);
  const had = useShareAsk.getState()[id] || [];
  const all = [...had, ...(r?.people || []).filter((p) => !had.some((x) => x.user === p.user))];
  if (all.length) useShareAsk.setState({ [id]: all });
}
const dropAsk = (id: string, users?: string[]) =>
  useShareAsk.setState((st) => {
    const left = users ? (st[id] || []).filter((p) => !users.includes(p.user)) : [];
    const { [id]: _, ...rest } = st;
    return left.length ? { ...rest, [id]: left } : rest;
  }, true);

// Over a thread's reply box, once a message of yours named contacts who can't see it: who they are, the role they'd get
// (a Viewer's, unless you pick another), Add, which puts each on it, and Not now.
export function ShareAsk({ thread: s }: { thread: Pick<Thread, "id" | "mine" | "people"> }) {
  const ask = useShareAsk((st) => st[s.id]);
  const on = new Set((s.people || []).map((p) => p.user));
  // Someone put on it since (from its + menu, its side) isn't asked about any more.
  const left = (ask || []).filter((p) => !on.has(p.user));
  const [busy, setBusy] = useState(false);
  const [role, setRole] = useState<Role>("view");
  if (s.mine === false || !left.length) return null;
  const who = listText(left.map((p) => `@${p.user}`));
  const add = async () => {
    setBusy(true);
    for (const p of left) if (!(await share({ kind: "thread", id: s.id }, p.user, role))) break;
    setBusy(false);
    dropAsk(s.id);
  };
  return (
    <div className="share-ask" role="status">
      <Icon name="lock" />
      <span className="faces">
        {left.slice(0, 3).map((p) => (
          <PersonAvatar key={p.user} who={p.user} size="av--xs" />
        ))}
      </span>
      <span className="share-ask-t">{who} can't see this thread.</span>
      <span className="share-ask-acts">
        <RolePick who={{ ...whoIs(left[0].user), name: who, call: who }} roles={rolesFor("thread", s.id)} most="comment" on={role} onGive={setRole} />
        <button type="button" disabled={busy} onClick={add}>
          Add
        </button>
        <button type="button" disabled={busy} onClick={() => dropAsk(s.id)}>
          Not now
        </button>
      </span>
    </div>
  );
}
