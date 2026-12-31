// Share, the one button on everything of yours: it says who sees the thing (a lock for only you, else their faces) and
// opens who that is, each with their role, and Add (Sharing.tsx). A panel by the button, or a sheet on a phone. There's
// nothing wider than who's on it: no setting shows a thing to all your contacts.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { threadRoleOf } from "../../../plugin/shared/roles.ts";
import { PHONE, useMedia } from "../../lib/chrome.ts";
import { listText } from "../../lib/format.ts";
import { onScreen, putFixed } from "../../lib/screen.ts";
import { agentOf, calledBy, useApp } from "../../lib/store.ts";
import type { AgentRow, Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Sheet } from "../Sheet.tsx";
import { usePending } from "./AskedElsewhere.tsx";
import { Sharing } from "./Sharing.tsx";

export interface ShareProps {
  // Who's on it besides you: people by username, agents by id; and how many more see it that aren't named.
  people: string[];
  // Those asked onto it who haven't answered, by username or by the address you invited them by.
  pending?: string[];
  agents?: string[];
  more?: number;
  // It has a public copy, for people with the link.
  everyone?: boolean;
  // You can put someone on it: Share, else People.
  can?: boolean;
  // Its faces alone, with no word: on a card, in the composer's box.
  small?: boolean;
  cls?: string;
  // By its button on a phone too (the composer is a sheet there itself).
  float?: boolean;
  // Open from the start (a link to who's on it), and what closing it does besides.
  start?: boolean;
  onShut?: () => void;
  children: (close: () => void) => ReactNode;
}
export function Share({ people, pending = [], agents = [], more = 0, everyone = false, can = true, small = false, cls = "", float = false, start = false, onShut, children }: ShareProps) {
  const [open, setOpen] = useState(start);
  useEffect(() => {
    if (start) setOpen(true);
  }, [start]);
  const btn = useRef<HTMLButtonElement>(null);
  const shut = useRef(onShut);
  shut.current = onShut;
  const close = useCallback(() => {
    setOpen(false);
    shut.current?.();
  }, []);
  const word = can ? "Share" : "People";
  const names = [...people.map((u) => `@${u}`), ...pending.map((u) => `${calledBy(u)} (pending)`), ...agents.map((a) => agentOf(a).name || "an agent"), ...(more ? [`${more} more`] : [])];
  const says = `${word}: ${everyone ? listText(["people with the link", ...names]) : names.length ? `you, ${listText(names)}` : "only you"}`;
  const faces = [...people.map((u) => <PersonAvatar key={`u:${u}`} who={u} size="av--xs" letter={u[0]?.toUpperCase()} />), ...pending.map((u) => <PersonAvatar key={`p:${u}`} who={u} size="av--xs av--pending" letter={u[0]?.toUpperCase()} />), ...agents.map((a) => <Avatar key={`a:${a}`} agent={a} size="av--xs" />)];
  return (
    // A card it's on may be a link, or open on a click: what's pressed here stays here.
    <span className="share-at" onClick={(e) => e.stopPropagation()}>
      <button
        ref={btn}
        className={`${small ? "share-btn share-btn--sm" : "btn btn--line share-btn"}${cls ? ` ${cls}` : ""}`}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={says}
        title={says}
        data-share=""
        onClick={(e) => {
          e.preventDefault();
          if (open) close();
          else setOpen(true);
        }}
      >
        {everyone ? (
          <Icon name="globe" />
        ) : names.length ? (
          <span className="faces">
            {faces.slice(0, 3)}
            {names.length > 3 || !faces.length ? <span className="faces-n">{faces.length ? `+${names.length - 3}` : more}</span> : null}
          </span>
        ) : (
          <Icon name="lock" />
        )}
        {small ? null : <span className="share-w">{word}</span>}
      </button>
      {open ? (
        <Panel btn={btn} float={float} onClose={close}>
          {children(close)}
        </Panel>
      ) : null}
    </span>
  );
}

function Panel({ btn, float, onClose, children }: { btn: RefObject<HTMLElement | null>; float: boolean; onClose: () => void; children: ReactNode }) {
  const phone = useMedia(PHONE);
  // Going elsewhere closes it, as one of its links does.
  useEffect(() => {
    window.addEventListener("hashchange", onClose);
    return () => window.removeEventListener("hashchange", onClose);
  }, [onClose]);
  if (phone && !float)
    return (
      <Sheet label="Share" onClose={onClose}>
        {children}
      </Sheet>
    );
  return (
    <Floating btn={btn} onClose={onClose}>
      {children}
    </Floating>
  );
}
// By its button, and kept there as the page scrolls or who's on it grows. Its own menus are drawn over the page and keep
// their presses to themselves (RolePick.tsx's Pop), so picking in one leaves it open.
function Floating({ btn, onClose, children }: { btn: RefObject<HTMLElement | null>; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const put = () => {
      const r = btn.current?.getBoundingClientRect();
      if (!r) return;
      const s = onScreen();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const left = r.left + r.width / 2 > (s.left + s.right) / 2 ? r.right - w : r.left;
      const under = r.bottom + 8;
      putFixed(el, Math.max(s.left + 12, Math.min(left, s.right - w - 12)), under + h > s.bottom - 12 ? Math.max(s.top + 12, r.top - h - 8 > s.top + 12 ? r.top - h - 8 : s.bottom - h - 12) : under);
    };
    put();
    el.focus({ preventScroll: true });
    const seen = new ResizeObserver(put);
    seen.observe(el);
    const down = (e: MouseEvent) => !el.contains(e.target as Node) && !btn.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      onClose();
      btn.current?.focus({ preventScroll: true });
    };
    window.addEventListener("resize", put);
    window.addEventListener("scroll", put, { passive: true, capture: true });
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      seen.disconnect();
      window.removeEventListener("resize", put);
      window.removeEventListener("scroll", put, { capture: true });
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [btn, onClose]);
  return createPortal(
    <div className="share-pop" role="dialog" aria-label="Share" tabIndex={-1} ref={box}>
      {children}
    </div>,
    document.body,
  );
}

// A thread's: yours, or one you have a role on. Whoever sees it through a group, a page, a task or a doc it's in is there
// too, each with what. Someone else's that you only see through one of those has none.
export function ThreadShare({ s, small = false, cls = "" }: { s: Thread; small?: boolean; cls?: string }) {
  const me = useApp((x) => x.me?.username);
  const pending = usePending("thread", s.id);
  if (s.mine === false && !s.role) return null;
  const on = (s.people || []).map((p) => ({ user: p.user, role: threadRoleOf(p) }));
  // Only its Owners hear who else is on it: anyone else has their own row.
  const people = s.mine === false && me && !on.some((p) => p.user === me) ? [...on, { user: me, role: s.role! }] : on;
  const through = s.through || [];
  const owner = s.mine === false ? s.owner : me;
  return (
    <Share people={[...new Set([...(s.mine === false && s.owner ? [s.owner] : []), ...people.map((p) => p.user), ...through.map((x) => x.user)])].filter((u) => u !== me)} pending={pending.map((p) => p.user)} more={through.reduce((n, x) => n + (x.more || 0), 0)} can={s.mine !== false || s.role === "own"} small={small} cls={cls}>
      {(close) => <Sharing kind="thread" id={s.id} may={s.mine === false ? s.role || null : "manage"} owner={owner} people={people} through={through} opens={() => ({})} small onClose={close} />}
    </Share>
  );
}

// An agent's, yours: who its new threads start with. Those already there stay as they are.
export function AgentShare({ a }: { a: AgentRow }) {
  const me = useApp((s) => s.me?.username);
  const people = (a.people || []).map((p) => ({ user: p.user, role: threadRoleOf(p) }));
  const pending = usePending("agent", a.id);
  return (
    <Share people={people.map((p) => p.user)} pending={pending.map((p) => p.user)}>
      {(close) => <Sharing kind="agent" id={a.id} head="New threads shared with" may="manage" owner={me} people={people} opens={() => ({})} small onClose={close} />}
    </Share>
  );
}
