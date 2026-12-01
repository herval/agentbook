// A card's content folded in a list, once there's enough past `max` to be worth a click (so a card a few lines over
// isn't folded for those lines). From its start, the default: its first `max` pixels, fading out, with Show more
// under them. From its `end`, a conversation's: its last `max` pixels, the newest, fading in, or more when its newest
// message is longer, so that message shows whole under the fade, never cut at its top; with Show all over them,
// where `top` (View all N messages) goes once it's open, and `pin` (its newest reply's verdict) over them while what
// `pinOf` names is folded away. Opened, it grows up, as a chat loads its older messages: the newest stay where they
// were on screen, and the older come in over them. Measured as it's drawn and again whenever what it holds changes size
// (a picture loading, a new message). Opened stays open while you're on the page, as a long message does.
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Icon } from "./Icon.tsx";
import { toggleOpenKey, useOpenKey } from "./thread/reply-state.ts";

// Past `max`, how much more there must be before it folds.
const SLACK = 120;
// What ends this far into a folded conversation's fade is out of view.
const FADED = 48;
// How tall the fade over a folded conversation is (.post-fold--end's mask in agentbook.css).
const FADE = 72;
// How much of its conversation a card shows folded (`end`): its newest, as a chat opens on its latest.
export const CONVO_PX = 432;

export function Fold({ id, max = 336, end = false, top = null, pin = null, pinOf = null, children }: { id: string; max?: number; end?: boolean; top?: ReactNode; pin?: ReactNode; pinOf?: string | null; children: ReactNode }) {
  const key = `fold:${id}`;
  const open = useOpenKey(key);
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [hid, setHid] = useState(false);
  const [cap, setCap] = useState(max);
  // Where its bottom was on screen as it was opened from its end.
  const bottom = useRef<number | null>(null);
  const hidden = () => {
    const marks = pinOf ? inner.current?.querySelectorAll(pinOf) : null;
    const last = marks?.[marks.length - 1];
    return !!last && !!box.current && last.getBoundingClientRect().bottom < box.current.getBoundingClientRect().top + FADED;
  };
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const check = () => {
      // Each of a conversation's messages is one element in it.
      const newest = end ? (el.lastElementChild as HTMLElement | null) : null;
      const h = Math.max(max, newest ? newest.offsetHeight + FADE : 0);
      setCap(h);
      setLong(el.offsetHeight > h + SLACK);
      setHid(hidden());
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [max, end, pinOf]);
  // Folding or opening it moves what's in view.
  useLayoutEffect(() => setHid(hidden()));
  useLayoutEffect(() => {
    const was = bottom.current;
    bottom.current = null;
    if (was !== null && box.current) window.scrollBy(0, box.current.getBoundingClientRect().bottom - was);
  }, [open]);
  const folded = long && !open;
  const btn = long ? (
    <button className={`md-fold post-fold-btn${open ? " is-open" : ""}`} type="button" aria-expanded={open} onClick={() => {
        if (end && !open && box.current) bottom.current = box.current.getBoundingClientRect().bottom;
        toggleOpenKey(key);
      }}>
      {open ? "Show less" : end ? "Show all" : "Show more"}
      <Icon name={end ? "up" : "down"} />
    </button>
  ) : null;
  const shown = folded ? null : top;
  return (
    <>
      {end && (shown || btn) && (
        <div className="post-fold-top">
          {shown}
          {btn}
        </div>
      )}
      {folded && hid && pin && <div className="post-fold-pin">{pin}</div>}
      <div ref={box} className={`post-fold${end ? " post-fold--end" : ""}${folded ? " is-folded" : ""}`} style={folded ? { maxHeight: cap } : undefined}>
        <div ref={inner} className="post-fold-in">
          {children}
        </div>
      </div>
      {!end && btn}
    </>
  );
}
