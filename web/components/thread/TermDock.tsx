// A thread's terminal, docked at the foot of its page (lib/terminal.ts drives it): its head says where its shell runs,
// what its line is doing, with Hide, Maximize and Close; xterm draws in its screen; its top edge resizes it. Once it
// ended, it says why, with Open a new one; when its machine waits for your passkey, Sign to keep typing.
// In the Workbench it's a tab of the right pane instead (TermPane): the same head and screen, filling the pane.
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { tildeOn } from "../../lib/agents.ts";
import { attachDock, dockView, leaveTerminal, onDock, preloadTerminal, resumeTerminal, termAgain, termClose, termGrip, termLease, termMax, termMin, terminalShown } from "../../lib/terminal.ts";
import type { DockView } from "../../lib/terminal.ts";
import type { Thread } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { TermButton } from "./Side.tsx";

export function TermDock() {
  const v = useSyncExternalStore(onDock, dockView);
  const el = useRef<HTMLElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  // A new terminal (its id): xterm goes in this dock's screen.
  useLayoutEffect(() => {
    if (v && el.current && screen.current) attachDock(el.current, screen.current);
  }, [v?.tid]);
  if (!v) return null;
  const says = v.max ? "Back to the foot of the page" : "Maximize";
  return createPortal(
    <section className={`term-dock${v.min ? " is-min" : ""}${v.max ? " is-max" : ""}${v.ended ? " is-ended" : ""}`} aria-label="Terminal" ref={el} key={v.tid}>
      <div className="term-grip" data-term-grip title="Drag to resize; double-click to maximize" onPointerDown={(e) => termGrip(e.currentTarget, e.nativeEvent)} onDoubleClick={() => termMax(true)} />
      <header className="term-head">
        <span className="term-title">
          <Icon name="terminal" />
          <b>Terminal</b>
        </span>
        <TermWhere v={v} />
        <span className="term-acts">
          <button
            type="button"
            className="term-btn"
            data-term-min
            title="Hide it: Open terminal shows it again"
            aria-label="Hide the terminal"
            onClick={(e) => {
              e.stopPropagation();
              termMin();
            }}
          >
            <Icon name="down" />
          </button>
          <button
            type="button"
            className="term-btn"
            data-term-max
            title={says}
            aria-label={says}
            onClick={(e) => {
              e.stopPropagation();
              termMax();
            }}
          >
            <Icon name={v.max ? "restore" : "maximize"} />
          </button>
          <TermCloseBtn />
        </span>
      </header>
      <div className="term-body">
        <div className="term-screen" data-term-screen ref={screen} />
        <TermOver v={v} />
      </div>
    </section>,
    document.body,
  );
}

// Where its shell runs, on which machine, and what its line is doing ("Reconnecting…").
function TermWhere({ v }: { v: DockView }) {
  return (
    <>
      <span className="term-where" title={v.cwd || ""}>
        <code>{tildeOn(v.machine, v.cwd || "")}</code>
        <small>
          on {v.machine || "its machine"}
          {v.shell ? `, ${v.shell}` : ""}
        </small>
      </span>
      <span className="term-state" data-term-state>
        {v.state}
      </span>
    </>
  );
}
function TermCloseBtn() {
  return (
    <button
      type="button"
      className="term-btn"
      data-term-close
      title="Close it: its shell ends"
      aria-label="Close the terminal"
      onClick={(e) => {
        e.stopPropagation();
        termClose();
      }}
    >
      <Icon name="x" />
    </button>
  );
}
// Over its screen: how it ended, with Open a new one; or that what you typed waits for your passkey.
function TermOver({ v }: { v: DockView }) {
  return (
    <div className="term-ended" data-term-ended hidden={!v.ended && !v.lease}>
      {v.ended ? (
        <>
          <span>
            {v.ended.why ? `It ended: ${v.ended.why}` : "It ended"}
            {v.ended.code != null && v.ended.code !== 0 ? ` (code ${v.ended.code})` : ""}.
          </span>
          <button type="button" className="btn btn--sm btn--line" data-term-again onClick={() => termAgain()}>
            Open a new one
          </button>
        </>
      ) : v.lease ? (
        <>
          <span>What you typed didn't reach it: {v.machine || "its machine"} takes typing only for a while after your passkey signs.</span>
          <button type="button" className="btn btn--sm btn--line" data-term-lease onClick={() => termLease()}>
            Sign to keep typing
          </button>
        </>
      ) : null}
    </div>
  );
}

// Its terminal as the Workbench's right pane has it, filling the pane: the one open on its machine, as it was left,
// else Open terminal, which opens one in its folder. Off the page once the tab is (its shell goes on).
export function TermPane({ s }: { s: Thread }) {
  const all = useSyncExternalStore(onDock, dockView);
  const v = all?.post === s.id ? all : null;
  const el = useRef<HTMLElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (v && el.current && screen.current) attachDock(el.current, screen.current, { inline: true });
  }, [v?.tid]);
  useEffect(() => {
    preloadTerminal();
    resumeTerminal(s);
    return () => {
      if (terminalShown(s.id)) leaveTerminal();
    };
  }, [s.id]);
  if (!v)
    return (
      <div className="term-none">
        <Icon name="terminal" />
        <p>
          A shell in <code>{tildeOn(s.machine, s.cwd || s.root || "")}</code>, on {s.machine || "its machine"}.
        </p>
        <TermButton s={s} />
      </div>
    );
  return (
    <section className={`term-pane${v.ended ? " is-ended" : ""}`} aria-label="Terminal" ref={el} key={v.tid}>
      <header className="term-head">
        <TermWhere v={v} />
        <span className="term-acts">
          <TermCloseBtn />
        </span>
      </header>
      <div className="term-body">
        <div className="term-screen" data-term-screen ref={screen} />
        <TermOver v={v} />
      </div>
    </section>
  );
}
