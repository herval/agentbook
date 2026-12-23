// A thread's row in the sidebar (LeftNav), with its menu: a right-click, the menu key or Shift+F10, or a long press
// opens it, with what the thread's own buttons do, so none of them takes opening the thread.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps, KeyboardEvent, MouseEvent, TouchEvent } from "react";
import { createPortal } from "react-dom";
import { closeDrawer, PHONE, useMedia } from "../lib/chrome.ts";
import { openInWorkbench } from "../lib/feed-view.ts";
import { useDismiss } from "../lib/hooks.ts";
import { copyShareLink } from "../lib/links.ts";
import { markRead, markUnread } from "../lib/read.ts";
import { go, threadPageHref } from "../lib/route.ts";
import { onScreen, putFixed } from "../lib/screen.ts";
import { openTerminal } from "../lib/terminal.ts";
import { toast } from "../lib/toast.ts";
import type { Thread } from "../lib/types.ts";
import { Icon } from "./Icon.tsx";
import type { IconName } from "./Icon.tsx";
import { shareable, ThreadShare } from "./people/Share.tsx";
import { archivable, archiveThread, hideable, hideThread, pinnable, pinThread } from "./thread/Actions.tsx";
import { dismissable, dismissAsk } from "./thread/DismissAsk.tsx";
import { stoppable, stopThread, useForceStop } from "./thread/Live.tsx";
import { hasTerminal } from "./thread/Side.tsx";
import { cleanBranch, dropLabel, useCleanable } from "./worktrees/wips.ts";

// Where it opens: at (x, y), or with its foot at `over` when there's no room under.
interface At {
  x: number;
  y: number;
  over: number;
  // Opened by the keyboard, so it starts on its first item: a pointer or a finger has none picked.
  keys?: boolean;
}
const LONG_PRESS_MS = 500;
// How far a finger moves before it's scrolling, not pressing.
const SLOP = 10;

export function RowLink({ s, ...a }: { s: Thread } & ComponentProps<"a">) {
  const link = useRef<HTMLAnchorElement>(null);
  const [at, setAt] = useState<At | null>(null);
  const [sharing, setSharing] = useState(false);
  const phone = useMedia(PHONE);
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout>; opened: boolean } | null>(null);
  const underRow = (keys = false) => {
    const r = link.current!.getBoundingClientRect();
    setAt({ x: r.left + 24, y: r.bottom + 2, over: r.top - 2, keys });
  };
  const lift = () => clearTimeout(press.current?.timer);
  useEffect(() => lift, []);
  const close = useCallback(() => setAt(null), []);

  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    // Android says so of a long press too.
    if (press.current) press.current.opened = true;
    lift();
    if (phone) underRow();
    else setAt({ x: e.clientX, y: e.clientY, over: e.clientY });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
    e.preventDefault();
    underRow(true);
  };
  // iOS Safari has no contextmenu for a long press.
  const onTouchStart = (e: TouchEvent) => {
    lift();
    const { clientX: x, clientY: y } = e.touches[0];
    const timer = setTimeout(() => {
      press.current!.opened = true;
      underRow();
    }, LONG_PRESS_MS);
    press.current = { x, y, timer, opened: false };
  };
  const onTouchMove = (e: TouchEvent) => {
    const p = press.current;
    if (p && Math.hypot(e.touches[0].clientX - p.x, e.touches[0].clientY - p.y) > SLOP) lift();
  };
  const onTouchEnd = (e: TouchEvent) => {
    lift();
    // The finger that opened the menu doesn't also open the thread.
    if (press.current?.opened) e.preventDefault();
    press.current = null;
  };

  return (
    <>
      <a {...a} ref={link} aria-haspopup="menu" draggable={false} onContextMenu={onContextMenu} onKeyDown={onKeyDown} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={lift} />
      {at ? <RowMenu s={s} at={at} from={link.current!} onClose={close} onShare={() => setSharing(true)} /> : null}
      {sharing ? (
        <span className="row-share">
          <ThreadShare s={s} small start float onShut={() => setSharing(false)} />
        </span>
      ) : null}
    </>
  );
}

interface Item {
  id: string;
  icon: IconName;
  name: string;
  run: () => unknown;
}
// Its items, in groups, each there when the thread's own button for it would be.
function useItems(s: Thread, onShare: () => void): Item[][] {
  const force = useForceStop(s.id);
  const landed = useCleanable(s);
  // A row has no rt or cwd of its own.
  const run = { ...s, ...s.runs_at };
  const label = s.title || undefined;
  const pin = async () => {
    if (await pinThread(s.id, !s.pinned)) toast(s.pinned ? "Unpinned." : "Pinned.");
  };
  const terminal = () => {
    // Its terminal shows on its own page.
    go(threadPageHref(s.id));
    return openTerminal(s);
  };
  const when = (yes: unknown, item: Item): Item[] => (yes ? [item] : []);
  const groups: Item[][] = [
    [
      ...when(dismissable(s), { id: "dismiss", icon: "x", name: "Dismiss", run: () => dismissAsk(s) }),
      ...when(!s.talk && stoppable(run), { id: "stop", icon: "stop", name: force ? "Force stop" : "Stop", run: () => stopThread(run, force) }),
    ],
    [
      { id: "workbench", icon: "split", name: "Open in Workbench", run: () => openInWorkbench(s.id) },
      ...when(hasTerminal(run) && !s.offline, { id: "terminal", icon: "terminal", name: "Open in terminal", run: terminal }),
    ],
    [
      ...when(pinnable(s), { id: "pin", icon: "pin", name: s.pinned ? "Unpin" : "Pin", run: pin }),
      ...when(!s.archived && !s.hidden, { id: "unread", icon: "mail", name: s.unread ? "Mark read" : "Mark unread", run: () => (s.unread ? markRead : markUnread)(s.id, { label }) }),
      { id: "link", icon: "link", name: "Copy link", run: () => copyShareLink("thread", s.id) },
      ...when(shareable(s), { id: "share", icon: "agents", name: "Share…", run: onShare }),
    ],
    [
      ...(landed ? when(true, { id: "drop", icon: "worktree", name: dropLabel(landed), run: () => cleanBranch(landed) }) : []),
      ...when(hideable(s), { id: "hide", icon: "eyeOff", name: s.hidden ? "Unhide" : "Hide", run: () => hideThread(s.id, !s.hidden) }),
      ...when(archivable(s), { id: "archive", icon: "archive", name: s.archived ? "Unarchive" : "Archive", run: () => archiveThread(s.id, !s.archived, true) }),
    ],
  ];
  return groups.filter((g) => g.length);
}

function RowMenu({ s, at, from, onClose, onShare }: { s: Thread; at: At; from: HTMLElement; onClose: () => void; onShare: () => void }) {
  // Closed from inside (Escape, a pick), the keys go back to the row.
  const close = useCallback(() => {
    if (ref.current?.contains(document.activeElement)) from.focus({ preventScroll: true });
    onClose();
  }, [from, onClose]);
  const ref = useDismiss<HTMLDivElement>(true, close);
  const groups = useItems(s, onShare);
  useLayoutEffect(() => {
    const el = ref.current!;
    const screen = onScreen();
    const fits = at.y + el.offsetHeight <= screen.bottom - 8;
    putFixed(el, Math.max(screen.left + 8, Math.min(at.x, screen.right - el.offsetWidth - 8)), Math.max(screen.top + 8, fits ? at.y : at.over - el.offsetHeight));
    // The menu takes the keys either way, for the arrows and Escape.
    (at.keys ? el.querySelector<HTMLElement>("[role=menuitem]") : el)?.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => {
    window.addEventListener("hashchange", onClose);
    return () => window.removeEventListener("hashchange", onClose);
  }, [onClose]);
  const keys = (e: KeyboardEvent) => {
    // Escape closes the menu alone, not a drawer it's over too.
    if (e.key === "Escape") {
      e.stopPropagation();
      return close();
    }
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = [...ref.current!.querySelectorAll<HTMLElement>("[role=menuitem]")];
    const on = all.indexOf(document.activeElement as HTMLElement);
    all[on < 0 ? (step > 0 ? 0 : all.length - 1) : (on + step + all.length) % all.length]?.focus();
  };
  const pick = (item: Item) => {
    close();
    // A phone's menu drawer is over where these go.
    if (item.id === "workbench" || item.id === "terminal") closeDrawer();
    void item.run();
  };
  return createPortal(
    <div className="fb-menu row-menu" role="menu" tabIndex={-1} aria-label={s.title || undefined} ref={ref} onKeyDown={keys} onContextMenu={(e) => e.preventDefault()}>
      {groups.map((g, i) => (
        <div role="group" key={g[0].id}>
          {i ? <hr /> : null}
          {g.map((item) => (
            <button key={item.id} className="fb-row" type="button" role="menuitem" data-row-do={item.id} onClick={() => pick(item)}>
              <Icon name={item.icon} />
              <span className="fb-nm">{item.name}</span>
            </button>
          ))}
        </div>
      ))}
    </div>,
    document.body,
  );
}
