// What someone may do on a thing, picked (plugin/shared/roles.ts): Viewer, Commenter, Editor or Owner, the same for a
// person and an agent, wherever one is added: the Shared with list (Sharing.tsx), a comment that names someone new
// (MentionRoles.tsx), a thread's + menu, what a contact sees (Sees.tsx). The roles are a menu. One that shows or lets
// someone do more of yours than they could before says so first, in a sentence, with one button.
import { useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { ROLE_WORDS, atLeast } from "../../../plugin/shared/roles.ts";
import type { Role } from "../../../plugin/shared/roles.ts";
import { listText } from "../../lib/format.ts";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";
import { usePickMenu, usePop } from "../Visibility.tsx";

export const ROLE_ICON: Record<Role, IconName> = { view: "eye", comment: "comment", edit: "pencil", own: "key" };

// Someone, or an agent, as the menu and the list name them: their face, their name, and what tells them apart (@ana, or
// an agent's machine). `call`: what a sentence calls them.
export interface Who {
  id: string;
  name: string;
  call: string;
  sub?: string;
  face: (size: string) => ReactNode;
}
export interface RoleMenuProps {
  who: Who;
  roles: Role[];
  on: Role | null;
  // The ones under it are theirs anyway, by the doc it's in; none over `most`.
  least?: Role;
  most?: Role;
  // What to say before they get one; "" for nothing.
  sure?: (role: Role) => string;
  onGive: (role: Role) => void;
  // Taking them off: what the row says, and what leaves with them, said first.
  off?: { word?: string; loses?: string; run: () => void };
  onBack?: () => void;
}

// The menu itself: the roles; or, once one is picked that needs saying, what it does and the button that gives it.
export function RoleMenu({ who, roles, on, least, most = "own", sure, onGive, off, onBack }: RoleMenuProps) {
  const [ask, setAsk] = useState<Role | "off" | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    (box.current?.querySelector<HTMLElement>(".is-on, .role-go") || box.current?.querySelector<HTMLElement>(".fb-row:not(:disabled)"))?.focus({ preventScroll: true });
  }, [ask]);
  const back = ask ? () => setAsk(null) : onBack;
  const pick = (r: Role) => (r !== on && sure?.(r) ? setAsk(r) : onGive(r));
  const word = off?.word || "Remove";
  return (
    <div ref={box}>
      <div className="role-h">
        {back ? (
          <button className="icon-btn" type="button" aria-label="Back" onClick={back}>
            <Icon name="back" />
          </button>
        ) : null}
        {who.face("av--xs")}
        <b>{who.name}</b>
      </div>
      {ask ? (
        <>
          <p className="role-sure">{ask === "off" ? off?.loses : sure?.(ask)}</p>
          <button className="btn btn--dark role-go" type="button" onClick={() => (ask === "off" ? off?.run() : onGive(ask))}>
            {ask === "off" ? word : `${on ? "Make" : "Add as"} ${ROLE_WORDS[ask]}`}
          </button>
        </>
      ) : (
        <div className="fb-list">
          {roles
            .filter((r) => atLeast(most, r))
            .map((r) => (
              <button key={r} className={`fb-row fb-row--one${on === r ? " is-on" : ""}`} type="button" role="menuitemradio" aria-checked={on === r} disabled={!!least && !atLeast(r, least)} data-role={r} onClick={() => pick(r)}>
                <Icon name={ROLE_ICON[r]} />
                <span className="fb-nm">{ROLE_WORDS[r]}</span>
                <span className="fb-on">{on === r && <Icon name="check" />}</span>
              </button>
            ))}
          {off ? (
            <>
              <div className="pk-div" role="separator" />
              <button className="fb-row" type="button" role="menuitem" data-role="off" onClick={() => (off.loses ? setAsk("off") : off.run())}>
                <Icon name="x" />
                <span className="fb-nm">{word}</span>
              </button>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

// A menu over the page: what's in it, its keys (up and down, Escape), and nothing of it heard by what it's drawn from.
export function Pop({ popRef, label, onClose, children }: { popRef: RefObject<HTMLDivElement | null>; label: string; onClose: () => void; children: ReactNode }) {
  return createPortal(
    <div
      className="fb-menu vis-pop role-pop"
      role="menu"
      aria-label={label}
      ref={popRef}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") return onClose();
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        const list = [...e.currentTarget.querySelectorAll<HTMLElement>(".fb-row:not(:disabled)")].filter((x) => !x.hidden);
        const i = list.indexOf(document.activeElement as HTMLElement);
        list[(i < 0 ? (e.key === "ArrowDown" ? 0 : list.length - 1) : i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length]?.focus();
        e.preventDefault();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

// The button that says someone's role, and the menu it opens.
export function RolePick({ onGive, off, ...p }: RoleMenuProps & { on: Role }) {
  const { open, setOpen, close, btn, pop } = usePickMenu<HTMLButtonElement>({ keepFocus: true });
  const done = () => {
    close();
    btn.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <button
        ref={btn}
        className="btn btn--sm btn--line role-pick"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${p.who.call}: ${ROLE_WORDS[p.on]}`}
        onMouseDown={(e) => open && e.stopPropagation()}
        onClick={() => setOpen(!open)}
      >
        {ROLE_WORDS[p.on]}
        <Icon name="down" className="caret" />
      </button>
      {open ? (
        <Pop popRef={pop} label={p.who.call} onClose={done}>
          <RoleMenu
            {...p}
            onGive={(r) => {
              done();
              if (r !== p.on) onGive(r);
            }}
            off={off && { ...off, run: () => (done(), off.run()) }}
          />
        </Pop>
      ) : null}
    </>
  );
}

// The same menu by something already there, for someone just picked in another one (a thread's + menu).
export function RoleAsk({ at, onClose, ...p }: RoleMenuProps & { at: RefObject<HTMLElement | null>; onClose: () => void }) {
  const pop = usePop(true, onClose, at, { keepFocus: true });
  return (
    <Pop popRef={pop} label={p.who.call} onClose={onClose}>
      <RoleMenu {...p} onGive={(r) => (onClose(), p.onGive(r))} />
    </Pop>
  );
}

// ---------- what a role lets someone do of yours, said before they get it ----------

const some = (names: string[]) => `${names.slice(0, 4).join(", ")}${names.length > 4 ? `, and ${names.length - 4} more` : ""}`;
export interface Opens {
  // What's being shared, by name, and whether everyone sees it already.
  name: string;
  open?: boolean;
  // Your private threads there, and the docs inside a doc, by name; and the role that shows the threads.
  threads?: string[];
  docs?: string[];
  shows?: Role;
  // A thread's agent, and its machine: "Claude on brick-3"; and the machine, when it takes a message only with your passkey.
  runs?: string | null;
  signed?: string | null;
}
export function roleOpens(call: string, role: Role, was: Role | null, { name, open = false, threads = [], docs = [], shows = "view", runs = null, signed = null }: Opens): string {
  const gets = (need: Role) => atLeast(role, need) && !(was && atLeast(was, need));
  const can = [
    ...(gets("own") ? ["add people", ...(open ? [] : [`make ${name} public`])] : []),
    ...(runs && !signed && gets("edit") ? [`run ${runs}`] : []),
    ...(threads.length && gets(shows) ? [`see ${threads.length === 1 ? "your private thread" : `${threads.length} private threads`}: ${some(threads)}`] : []),
    ...(docs.length && gets("view") ? [`read ${docs.length === 1 ? "the doc inside" : `${docs.length} docs inside`}: ${some(docs)}`] : []),
  ];
  return [can.length ? `${call} can ${listText(can)}.` : "", signed && gets("edit") ? `${signed} takes messages only with your passkey, so ${call}'s wait for you.` : ""].filter(Boolean).join(" ");
}
