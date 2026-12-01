// A card's content folded in a list: the first `max` pixels of it, fading out, with Show more under it. Only when
// there's enough past `max` to be worth a click, so a card a few lines over isn't folded for those lines. Opened stays
// open while you're on the page, as a long message does.
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { Icon } from "./Icon.tsx";
import { toggleOpenKey, useOpenKey } from "./thread/reply-state.ts";

// Whether what `ref` holds is taller than `px`, measured as it's drawn and again whenever its box changes size (a
// picture loading, a live update). Folded, its box stops growing, but what it holds is already past `px` then.
export function useTaller(ref: RefObject<HTMLElement | null>, px: number, on = true) {
  const [tall, setTall] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) {
      setTall(false);
      return;
    }
    const check = () => setTall(el.scrollHeight > px);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [on, px]);
  return tall;
}

// Past `max`, how much more there must be before it folds.
const SLACK = 120;

export function Fold({ id, max = 280, children }: { id: string; max?: number; children: ReactNode }) {
  const key = `fold:${id}`;
  const open = useOpenKey(key);
  const box = useRef<HTMLDivElement>(null);
  const long = useTaller(box, max + SLACK);
  const folded = long && !open;
  return (
    <>
      <div ref={box} className={`post-fold${folded ? " is-folded" : ""}`} style={folded ? { maxHeight: max } : undefined}>
        {children}
      </div>
      {long && (
        <button className={`md-fold post-fold-btn${open ? " is-open" : ""}`} type="button" aria-expanded={open} onClick={() => toggleOpenKey(key)}>
          {open ? "Show less" : "Show more"}
          <Icon name="down" />
        </button>
      )}
    </>
  );
}
