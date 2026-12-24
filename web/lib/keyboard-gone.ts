// iOS 27 can miss that the keyboard closed: agentbook on the Home Screen then goes on keeping room for one (347px on a
// Pro Max) with none there, until the next one closes. What's fixed or sticky goes by the room it thinks is left, so as
// you swiped up the bar went off the top, and the Feed's two buttons rose to the middle of the screen.
//
// A box that gets the focus and loses it at once makes iOS say again that the keyboard closed, and shows none. iOS heeds
// a focus only within a touch, so that's as your finger lands, before the page moves, and as it lifts, if that didn't do.
import { useInstall } from "./install-store.ts";

// What brings the keyboard up. A frame may have a box of its own.
const TYPED = "input, textarea, select, iframe, ab-box, [contenteditable]";
// Closing takes the keyboard about a quarter of a second.
const CLOSED = 800;
// One iOS doesn't listen to is left alone, until a keyboard comes and goes again.
const TRIES = 4;

let typedAt = -CLOSED;
let tries = 0;
let telling = false;

// Room kept for a keyboard, and nothing here it could be up for.
function kept(): boolean {
  const vv = window.visualViewport;
  if (!vv || Math.abs(vv.scale - 1) > 0.01) return false;
  // Safari's Find on Page has the keyboard, and the page no focus. On the Home Screen there's no Find, and a page just
  // opened has no focus either, until a tap.
  if (!document.hasFocus() && !useInstall.getState().standalone) return false;
  if (document.activeElement?.matches(TYPED) || performance.now() - typedAt < CLOSED) return false;
  // innerHeight can be only what's left over the keyboard, too.
  return Math.max(innerHeight, document.documentElement.clientHeight) - vv.height > 100;
}

function tell() {
  if (tries >= TRIES || !kept()) return;
  tries++;
  const from = document.activeElement as HTMLElement | null;
  const box = document.createElement("input");
  box.setAttribute("aria-hidden", "true");
  box.style.cssText = "position: fixed; top: 0; left: 0; width: 1px; height: 1px; padding: 0; border: 0; opacity: 0; font-size: 16px;";
  telling = true;
  document.body.append(box);
  box.focus({ preventScroll: true });
  box.blur();
  box.remove();
  if (from && from !== document.body) from.focus({ preventScroll: true });
  telling = false;
}

export function initKeyboardGone() {
  const typed = (e: FocusEvent) => {
    if (telling || !(e.target as Element).matches?.(TYPED)) return;
    typedAt = performance.now();
    tries = 0;
  };
  document.addEventListener("focusin", typed);
  document.addEventListener("focusout", typed);
  addEventListener("touchstart", tell, { passive: true });
  addEventListener("touchend", tell, { passive: true });
}
