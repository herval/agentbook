// A card's content folded in a list, once there's enough past `max` to be worth a click (so a card a few lines over
// isn't folded for those lines). From its start, the default: its first `max` pixels, fading out, with Show more
// under them. From its `end`, a conversation's: its last `max` pixels, the newest, fading in, with Show all over them,
// where `top` (View all N messages) goes once it's open. Measured as it's drawn and again whenever what it holds
// changes size (a picture loading, a new message). Opened stays open while you're on the page, as a long message does.
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Icon } from "./Icon.tsx";
import { toggleOpenKey, useOpenKey } from "./thread/reply-state.ts";

// Past `max`, how much more there must be before it folds.
const SLACK = 120;
// How much of its conversation a card shows folded (`end`): its newest, as a chat opens on its latest.
export const CONVO_PX = 360;

export function Fold({ id, max = 280, end = false, top = null, children }: { id: string; max?: number; end?: boolean; top?: ReactNode; children: ReactNode }) {
  const key = `fold:${id}`;
  const open = useOpenKey(key);
  const inner = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const check = () => setLong(el.offsetHeight > max + SLACK);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [max]);
  const folded = long && !open;
  const btn = long ? (
    <button className={`md-fold post-fold-btn${open ? " is-open" : ""}`} type="button" aria-expanded={open} onClick={() => toggleOpenKey(key)}>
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
      <div className={`post-fold${end ? " post-fold--end" : ""}${folded ? " is-folded" : ""}`} style={folded ? { maxHeight: max } : undefined}>
        <div ref={inner} className="post-fold-in">
          {children}
        </div>
      </div>
      {!end && btn}
    </>
  );
}
