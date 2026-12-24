// The tabs of a window of agentbook for Mac, in a row above the top bar once there are two (mac/App/Sources/PageWindow.swift).
// Each is a page of its own, and draws the same row.
import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { shell, tellShell } from "../lib/shell.ts";
import type { MacTab } from "../lib/shell.ts";
import { Icon } from "./Icon.tsx";

// The tab being dragged: its place, the one it would drop in, how far it is from its own, and how wide a place is.
interface Held {
  id: string;
  from: number;
  to: number;
  dx: number;
  step: number;
}

export function MacTabs() {
  const [tabs, setTabs] = useState<MacTab[]>([]);
  const [held, setHeld] = useState<Held | null>(null);
  // The last press on a tab dragged that tab: the click it ends in picks nothing.
  const dragged = useRef(false);
  useEffect(() => {
    const app = shell();
    if (app?.platform !== "macos") return;
    const said = (e: Event) => setTabs((e as CustomEvent<MacTab[]>).detail);
    addEventListener("agentbook-tabs", said);
    // (An app with no tabs of its own doesn't know the word.)
    app.request("tabs", { act: "list" }).then(
      (r) => setTabs(r.tabs),
      () => {},
    );
    return () => removeEventListener("agentbook-tabs", said);
  }, []);
  const shown = tabs.length > 1;
  useEffect(() => {
    document.documentElement.toggleAttribute("data-mac-tabs", shown);
    return () => document.documentElement.removeAttribute("data-mac-tabs");
  }, [shown]);
  if (!shown) return null;
  const close = (id: string) => tellShell("tabs", { act: "close", id });
  const drag = (e: ReactPointerEvent<HTMLButtonElement>, t: MacTab, from: number) => {
    dragged.current = false;
    // An app that doesn't say where a tab is can't move one either.
    if (e.button || e.ctrlKey || t.at === undefined) return;
    const grip = e.currentTarget;
    // Tabs are all as wide.
    const [first, second] = grip.closest(".mac-tabs")!.children;
    const step = second.getBoundingClientRect().x - first.getBoundingClientRect().x;
    const x = e.clientX;
    let to = from;
    const move = (ev: PointerEvent) => {
      if (!dragged.current && Math.abs(ev.clientX - x) < 5) return;
      dragged.current = true;
      const dx = Math.min(Math.max(ev.clientX - x, -from * step), (tabs.length - 1 - from) * step);
      to = from + Math.round(dx / step);
      setHeld({ id: t.id, from, to, dx, step });
    };
    const end = (ev: PointerEvent) => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", end);
      grip.removeEventListener("pointercancel", end);
      setHeld(null);
      if (ev.type !== "pointerup" || to === from) return;
      // In its new place at once, not after the app's answer.
      setTabs((all) => {
        const rest = all.filter((o) => o.id !== t.id);
        return [...rest.slice(0, to), ...all.filter((o) => o.id === t.id), ...rest.slice(to)];
      });
      tellShell("tabs", { act: "move", id: t.id, i: to });
    };
    grip.setPointerCapture(e.pointerId);
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
  };
  // How far a tab is from its place while one is dragged: the others make room.
  const shift = (t: MacTab, i: number) => {
    if (!held) return 0;
    if (t.id === held.id) return held.dx;
    if (i > held.from && i <= held.to) return -held.step;
    return i < held.from && i >= held.to ? held.step : 0;
  };
  return (
    <nav className={`mac-tabs${held ? " is-moving" : ""}`} aria-label="Tabs">
      {tabs.map((t, i) => (
        <div key={t.id} className={`mac-tab${t.on ? " is-on" : ""}${t.id === held?.id ? " is-held" : ""}`} style={held ? { transform: `translateX(${shift(t, i)}px)` } : undefined} onAuxClick={(e) => e.button === 1 && close(t.id)}>
          <button className="mac-tab-t" type="button" aria-current={t.on || undefined} title={t.title} onPointerDown={(e) => drag(e, t, i)} onClick={(e) => (e.detail && dragged.current) || tellShell("tabs", { act: "pick", id: t.id })}>
            {t.title}
          </button>
          <button className="mac-tab-x" type="button" aria-label={`Close ${t.title}`} title="Close" onClick={() => close(t.id)}>
            <Icon name="x" />
          </button>
        </div>
      ))}
      <button className="mac-tab-new" type="button" aria-label="New tab" title="New tab" onClick={() => tellShell("tabs", { act: "new" })}>
        <Icon name="plus" />
      </button>
    </nav>
  );
}
