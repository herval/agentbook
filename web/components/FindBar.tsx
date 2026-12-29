// ⌘F in agentbook for Mac, and Ctrl F in the app for Linux: find on this page (lib/find.ts), as a browser has and an
// app's web view doesn't. ↵ and ⇧↵ go from one place to the next, ⌘G and ⇧⌘G too from anywhere on the page, and Esc
// closes the bar. In a browser, and in the app for Windows (WebView2 has one), the browser's own find opens.
//
// The app's Edit menu asks for the same in an "agentbook-find" event, with how far to go: 0 to open the bar, 1 or -1 for
// the next place or the one before (mac/App/Sources/PageTab.swift).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { finder } from "../lib/find-words.ts";
import { findIn, sameRange, showRange, unfold } from "../lib/find.ts";
import { shell } from "../lib/shell.ts";
import { Icon } from "./Icon.tsx";

const MOST = 1000;
const LOOK_MS = 250; // How long after the page changes its places are looked for again.

// What there is to look in: the dialog that's open, as nothing else can be pressed then (the bar neither, outside it).
const inFront = (): HTMLElement => {
  const open = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].filter((d) => d.matches(":modal"));
  return open.find((d) => d.contains(document.activeElement)) || open.at(-1) || document.body;
};
const mark = (all: Range[], on: Range | null) => {
  if (!CSS.highlights) return;
  CSS.highlights.set("find", new Highlight(...all));
  const one = new Highlight(...(on ? [on] : []));
  one.priority = 1;
  CSS.highlights.set("find-on", one);
};
const unmark = () => {
  CSS.highlights?.delete("find");
  CSS.highlights?.delete("find-on");
};
const inWindow = (r: Range) => {
  const b = r.getBoundingClientRect();
  return b.width > 0 && b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth;
};

export function FindBar() {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [text, setText] = useState("");
  const [at, setAt] = useState({ i: 0, n: 0 });
  const bar = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const all = useRef<Range[]>([]);
  const on = useRef<Range | null>(null);
  const from = useRef<Element | null>(null);

  const put = (i: number, show: boolean) => {
    on.current = all.current[i] || null;
    mark(all.current, on.current);
    setAt({ i, n: all.current.length });
    if (!show || !on.current) return;
    const go = () => on.current && showRange(on.current, document.querySelector(".top")?.getBoundingClientRect().bottom || 0);
    // A card that opened for this has its new height once it's drawn.
    if (unfold(on.current)) setTimeout(go);
    else go();
  };
  // Where the words are now. `typed`: go to the first one, from the one you're at or what's in the window; else the page
  // changed, and nothing moves.
  const look = (typed: boolean) => {
    const words = finder(text);
    all.current = host && words ? findIn(host, words, MOST, bar.current) : [];
    const was = on.current;
    let i = was ? all.current.findIndex((r) => sameRange(r, was)) : -1;
    if (i < 0 && was?.startContainer.isConnected) i = all.current.findIndex((r) => r.compareBoundaryPoints(Range.START_TO_START, was) >= 0);
    if (i < 0 && !was) i = all.current.findIndex(inWindow);
    put(Math.max(0, i), typed);
  };
  const step = (by: number) => {
    const n = all.current.length;
    if (n) put((at.i + by + n) % n, true);
  };
  const close = () => {
    setHost(null);
    on.current = null;
    all.current = [];
    unmark();
    if (bar.current?.contains(document.activeElement) && from.current instanceof HTMLElement && from.current.isConnected) from.current.focus({ preventScroll: true });
  };
  const open = () => {
    const to = inFront();
    if (!bar.current?.contains(document.activeElement)) from.current = document.activeElement;
    if (host === to) {
      input.current?.focus();
      input.current?.select();
    } else {
      on.current = null;
      setHost(to);
    }
  };
  // What the keys do is always the newest render's.
  const does = useRef({ open, step, look, close, host });
  useLayoutEffect(() => void (does.current = { open, step, look, close, host }));

  useEffect(() => {
    const app = shell()?.platform;
    if (app !== "macos" && app !== "linux") return;
    const go = (by: number) => (by && does.current.host ? does.current.step(by) : does.current.open());
    // Before anything on the page has the key.
    const key = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (e.altKey || e.isComposing || (k !== "f" && k !== "g") || (app === "macos" ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return;
      if (k === "f" && e.shiftKey) return;
      // A terminal on Linux has a use for Ctrl F and Ctrl G.
      if (app === "linux" && (e.target as Element).closest?.(".xterm")) return;
      e.preventDefault();
      e.stopPropagation();
      go(k === "f" ? 0 : e.shiftKey ? -1 : 1);
    };
    const asked = (e: Event) => {
      e.preventDefault();
      go(Number((e as CustomEvent<number>).detail) || 0);
    };
    addEventListener("keydown", key, true);
    addEventListener("agentbook-find", asked);
    return () => {
      removeEventListener("keydown", key, true);
      removeEventListener("agentbook-find", asked);
      unmark();
    };
  }, []);
  // Open: on top of the page or the dialog, with the words from last time to type over.
  useLayoutEffect(() => {
    if (!host) return;
    bar.current?.showPopover();
    input.current?.focus();
    input.current?.select();
  }, [host]);
  useEffect(() => {
    if (host) does.current.look(true);
  }, [host, text]);
  // The page goes on under the bar: a message comes, a thread opens, the dialog closes or one opens over the page.
  useEffect(() => {
    if (!host) return;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const changed = new MutationObserver((all) => {
      if (wait || all.every((m) => bar.current?.contains(m.target))) return;
      wait = setTimeout(() => {
        wait = undefined;
        if (host.isConnected && inFront() === host) does.current.look(false);
        else does.current.close();
      }, LOOK_MS);
    });
    changed.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["open", "hidden", "class"] });
    return () => {
      clearTimeout(wait);
      changed.disconnect();
    };
  }, [host]);

  if (!host) return null;
  return createPortal(
    <div
      className="find"
      popover="manual"
      role="search"
      aria-label="Find on page"
      ref={bar}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") close();
        else if (e.key === "Enter" && e.target === input.current) step(e.shiftKey ? -1 : 1);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <Icon name="search" />
      <input ref={input} value={text} placeholder="Find" aria-label="Find" autoComplete="off" spellCheck={false} onChange={(e) => setText(e.target.value)} />
      <span role="status">{!text.trim() ? "" : at.n ? `${at.i + 1} of ${at.n}${at.n === MOST ? "+" : ""}` : "None"}</span>
      <button className="icon-btn" type="button" aria-label="Previous" title="Previous" disabled={!at.n} onClick={() => step(-1)}>
        <Icon name="up" />
      </button>
      <button className="icon-btn" type="button" aria-label="Next" title="Next" disabled={!at.n} onClick={() => step(1)}>
        <Icon name="down" />
      </button>
      <button className="icon-btn" type="button" aria-label="Close" title="Close" onClick={close}>
        <Icon name="x" />
      </button>
    </div>,
    host,
  );
}
