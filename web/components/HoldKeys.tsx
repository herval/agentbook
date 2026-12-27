// agentbook for Mac: hold ⌘ a moment, and what a key goes to says which, as Search says ⌘K: the window's tabs (⌘1 to
// ⌘9, which the app's menu does), the first nine threads on screen (⌥⌘1 to ⌥⌘9) and New thread (⌘N, the menu's too: it
// says so in an "agentbook-new-thread" event). They go as you let go, press another key or leave the window, so ⌘C
// shows none. In a browser ⌘1 and ⌘N are the browser's: there's none of this there.
import { useEffect, useState } from "react";
import { appMode } from "../lib/app-mode.ts";
import { setChrome } from "../lib/chrome.ts";
import { go, openHref } from "../lib/route.ts";
import { shell } from "../lib/shell.ts";

const HOLD_MS = 150; // As long as Send now's (thread/ReplyBox.tsx).

interface Spot {
  key: string;
  // Its right edge, and its top or its middle.
  x: number;
  y: number;
  mid: boolean;
}

const all = (q: string) => [...document.querySelectorAll<HTMLElement>(q)];
const shows = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.right > 0 && r.x < innerWidth && r.bottom > 0 && r.y < innerHeight;
};
// Not scrolled away, nor under a menu or a dialog.
const inView = (el: Element) => {
  const r = el.getBoundingClientRect();
  const over = r.width ? document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(r.height / 2, 40)) : null;
  return !!over && el.contains(over);
};

// A mode's own list of threads: each row, and what in it to click. Cards and Pictures have none, and no keys for it.
const LISTS: [row: string, link?: string][] = [[".wb-rail .wb-row"], [".cm-rows .cm-row"], ['.act-row:has(.act-row-t[href*="/threads/"])', ".act-row-t"], [".board-col .bcard[data-thread]", ".bcard-t"]];
function threads(): { row: HTMLElement; link: HTMLElement }[] {
  for (const [q, link] of LISTS) {
    const rows = all(q).filter(inView).slice(0, 9);
    if (rows.length) return rows.map((row) => ({ row, link: (link && row.querySelector<HTMLElement>(link)) || row }));
  }
  return [];
}

// New thread's button, or the box to write one in where that's on screen.
const newButton = () => all(".wb-newbtn, [data-chat-new], [data-compose-open], [data-compose-fab]").find(shows);
const newBox = () => all("form[data-launch]:not([data-task], [data-wip], [data-routine])").find((el) => shows(el) && !el.closest("[inert]"));
function write(tries = 60) {
  const box = newBox()?.querySelector<HTMLElement>("ab-box");
  if (!box) return void (tries && requestAnimationFrame(() => write(tries - 1)));
  box.focus({ preventScroll: true });
  box.scrollIntoView({ block: "nearest" });
}
function newThread() {
  if (document.querySelector("dialog[open]")) return;
  const button = newButton();
  if (button) button.click();
  // The Feed has one, over a thread open on the Board too; the Workbench, the Chat and the Inbox are asked for theirs.
  else if (!newBox()) {
    if (appMode() === "inbox") setChrome({ inboxNew: true });
    go(["workbench", "chat"].includes(appMode()) ? openHref(null, "new") : "#/");
  }
  write();
}

function spots(): Spot[] {
  const out: Spot[] = [];
  const put = (key: string, el: Element, mid: boolean, dx: number) => {
    const r = el.getBoundingClientRect();
    out.push({ key, x: Math.round(r.right + dx), y: Math.round(mid ? r.y + r.height / 2 : r.y + 5), mid });
  };
  const tabs = all(".mac-tab");
  tabs.forEach((t, i) => {
    // ⌘9 is the last one, however many there are.
    const n = i < 8 ? i + 1 : i === tabs.length - 1 ? 9 : 0;
    if (n) put(`⌘${n}`, t, true, -7);
  });
  threads().forEach(({ row }, i) => put(`⌥⌘${i + 1}`, row, row.matches(".act-row"), row.matches(".act-row") ? 0 : -6));
  if (shell()?.newThread) {
    const button = newButton();
    const icon = newBox()?.querySelector(".icon-btn");
    if (button && inView(button)) {
      // On a button with words, at its end; left of one that's an icon.
      const { width } = button.getBoundingClientRect();
      put("⌘N", button, true, width > 100 ? -8 : -width - 4);
    } else if (icon && inView(icon)) put("⌘N", icon, true, -icon.getBoundingClientRect().width - 4);
  }
  return out;
}

export function HoldKeys() {
  const [held, setHeld] = useState(false);
  const [at, setAt] = useState<Spot[]>([]);
  useEffect(() => {
    if (shell()?.platform !== "macos") return;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const off = () => {
      clearTimeout(wait);
      setHeld(false);
    };
    // Before anything on the page has the key: the terminal keeps what's typed in it to itself.
    const down = (e: KeyboardEvent) => {
      if (e.key === "Meta") {
        if (!e.repeat) {
          clearTimeout(wait);
          wait = setTimeout(() => setHeld(true), HOLD_MS);
        }
        return;
      }
      // ⌥ on its way to ⌥⌘1.
      if (e.key === "Alt") return;
      const n = e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey && /^Digit([1-9])$/.exec(e.code)?.[1];
      if (!n) return off();
      const to = threads()[Number(n) - 1];
      clearTimeout(wait);
      if (!to) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) to.link.click();
    };
    const up = (e: KeyboardEvent) => e.key === "Meta" && off();
    // ⌘ let go of where this page doesn't hear: in another tab, say.
    const move = (e: PointerEvent) => !e.metaKey && off();
    const asked = (e: Event) => {
      e.preventDefault();
      off();
      newThread();
    };
    addEventListener("keydown", down, true);
    addEventListener("keyup", up, true);
    addEventListener("pointermove", move, { passive: true });
    addEventListener("blur", off);
    addEventListener("agentbook-new-thread", asked);
    return () => {
      off();
      removeEventListener("keydown", down, true);
      removeEventListener("keyup", up, true);
      removeEventListener("pointermove", move);
      removeEventListener("blur", off);
      removeEventListener("agentbook-new-thread", asked);
    };
  }, []);
  // While they show, they stay with what they're on, as rows move and the list scrolls.
  useEffect(() => {
    if (!held) return;
    let frame = 0;
    let last = "";
    const draw = () => {
      const now = spots();
      const said = JSON.stringify(now);
      if (said !== last) setAt(now);
      last = said;
      frame = requestAnimationFrame(draw);
    };
    draw();
    document.documentElement.toggleAttribute("data-hold-keys", true);
    return () => {
      cancelAnimationFrame(frame);
      document.documentElement.removeAttribute("data-hold-keys");
    };
  }, [held]);
  if (!held) return null;
  return (
    <div className="hold-keys" aria-hidden="true">
      {at.map((s) => (
        <kbd key={s.key} className={s.mid ? "is-mid" : undefined} style={{ left: s.x, top: s.y }}>
          {s.key}
        </kbd>
      ))}
    </div>
  );
}
