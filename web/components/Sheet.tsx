// A phone's bottom sheet for Needs you, filters, sharing and Compact threads. Drag the header down, press Esc or tap
// outside to close. A thread fills the screen and scrolls inside. BoardThread.tsx handles Esc for threads.
// The composer's own sheet (Composer.tsx) shares the scrim, apron and grab bar.
// It's drawn on <body>: a list's head is a container (container-type), which a fixed box inside would be held to.
import { useEffect, useRef } from "react";
import type { ReactNode, TouchEvent as ReactTouchEvent } from "react";
import { createPortal } from "react-dom";
import { keyboardRoom } from "../lib/screen.ts";

export function Sheet({ label, onClose, head, thread = false, children }: { label: string; onClose: () => void; head?: ReactNode; thread?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const apron = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    const el = ref.current;
    if (!el) return;
    document.body.classList.add("sheet-open");
    // Above the keyboard, while a box in it has one up. The apron is in the page rather than fixed, so iOS Safari's
    // see-through address bar has the sheet's color behind it and not the feed.
    const fit = () => {
      const vv = window.visualViewport;
      if (vv && (!vv.scale || vv.scale === 1)) {
        // Asked before the sheet's size is set: asking lays the page out, and one laid out at its new size with what the
        // keyboard hides still hidden scrolls the conversation off its end.
        const keyboard = keyboardRoom();
        el.style.setProperty("--vv-bottom", `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
        const height = thread ? vv.height : Math.max(180, Math.round(vv.height - 56));
        el.style.setProperty("--vv-max-h", `${height}px`);
        el.classList.toggle("is-kbd", keyboard);
      }
      if (apron.current) apron.current.style.top = `${Math.max(0, Math.round(window.scrollY + el.getBoundingClientRect().top + 24))}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    el.addEventListener("animationend", fit);
    const vv = window.visualViewport;
    vv?.addEventListener("resize", fit);
    vv?.addEventListener("scroll", fit);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && !thread && close.current();
    document.addEventListener("keydown", onKey);
    el.focus({ preventScroll: true });
    return () => {
      document.body.classList.remove("sheet-open");
      ro.disconnect();
      vv?.removeEventListener("resize", fit);
      vv?.removeEventListener("scroll", fit);
      document.removeEventListener("keydown", onKey);
      if (from?.isConnected) from.focus({ preventScroll: true });
    };
  }, []);

  // What had the focus went with what the sheet showed before (a menu opened in it): back on the sheet.
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true });
  }, [label]);

  const move = (dy: number) => {
    const t = dy > 0 ? `translateY(${dy}px)` : "";
    if (ref.current) ref.current.style.transform = t;
    if (apron.current) apron.current.style.transform = t;
  };
  const onStart = (e: ReactTouchEvent) => {
    if (!(e.target as HTMLElement).closest("button, a, input, .fb-menu")) drag.current = { y: e.touches[0].clientY, dy: 0 };
  };
  const onMove = (e: ReactTouchEvent) => {
    if (!drag.current) return;
    drag.current.dy = Math.max(0, e.touches[0].clientY - drag.current.y);
    move(drag.current.dy);
  };
  const onEnd = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.dy > 64) onClose();
    else move(0);
  };
  return createPortal(
    <>
      <div className="compose-sheet-scrim" onClick={onClose} />
      <div className="compose-sheet-apron" ref={apron} aria-hidden="true" />
      <section className={thread ? "tsheet" : "sheet"} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={ref}>
        <div className="sheet-top" onTouchStart={onStart} onTouchMove={onMove} onTouchEnd={onEnd} onTouchCancel={onEnd}>
          <div className="compose-sheet-grab" aria-hidden="true" />
          {head}
        </div>
        <div className="sheet-body">{children}</div>
      </section>
    </>,
    document.body,
  );
}
