// The menu a small button opens over the page: one open at a time, put by its button, closed by a press outside it,
// Escape, scrolling or going elsewhere.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { useDismiss } from "../../lib/hooks.ts";
import { onScreen, putFixed } from "../../lib/screen.ts";

// The one menu open: opening another closes it, as the old page had one.
let closeOpen: (() => void) | null = null;

// A menu a small button opens over the page (someone's role, or who to add: Sharing.tsx): the only one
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
