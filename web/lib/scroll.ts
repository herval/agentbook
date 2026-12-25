// Where each screen was scrolled to. The page is one document, so every screen scrolls the same window, and left to
// the browser one screen's scroll carried into the next: a thread scrolled down, then the Feed from the menu, and the
// Feed came up as far down; Back from a short thread to a Feed scrolled far down came up short (the browser puts its
// place back while the thread is still drawn, and the thread isn't that tall). So the page keeps the places itself:
// each entry in the browser's history has a key in its state, and the window's place is kept under that key.
// A new screen starts at its top, a thread's at the end of its conversation (startAtEnd), Back and Forward go back to
// where it was, and a new tab or filter on the same screen leaves it where it is. The places outlast a reload
// (sessionStorage), as the browser's did.

const KEY = "agentbook.places";
const STATE = "abPlace";
// How many steps Back leave this screen, for a thread's Back button on a phone: past its own tabs and filters, to the
// screen before it. 0: there's none, the page opened here.
const STEPS = "abSteps";
// A place being put back waits this long for its screen to grow tall enough, unless you scroll first.
const WAIT = 3000;
// And the end of a conversation is kept in view this long, while its messages are read and drawn.
const END_WAIT = 10e3;
const KEEP = 100;

// How far down each was, or UNSEEN: at the top of a new screen, which for a thread still being read isn't a place you
// left. It's the top for any other, and that thread's end.
const UNSEEN = -1;
let places: Record<string, number> = {};
let here = "";
let steps = 0;
// The place wanted, or the card whose end is (`end`).
let want: { y: number; until: number; end?: HTMLElement } | null = null;
// This screen is a new one, not one gone back to or reloaded, which has its place.
let fresh = true;

const newKey = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const stepsOf = (state: unknown): number => (state && typeof state === "object" && Number((state as Record<string, unknown>)[STEPS])) || 0;
export const stepsOut = () => steps;
const keyOf = (state: unknown): string => (state && typeof state === "object" && typeof (state as Record<string, unknown>)[STATE] === "string" ? (state as Record<string, string>)[STATE] : "");

const keep = () => {
  if (here && !want) places[here] = fresh && scrollY < 1 ? UNSEEN : Math.round(scrollY);
};
function save() {
  keep();
  try {
    sessionStorage.setItem(KEY, JSON.stringify(places));
  } catch {}
}

// Scroll to the place wanted, once the screen's drawn tall enough to reach it.
function reach() {
  if (!want) return;
  if (performance.now() > want.until || (want.end && !want.end.isConnected)) return void (want = null);
  // Kept there as it grows, not only reached.
  if (want.end) {
    want.y = endOf(want.end);
    if (Math.abs(scrollY - want.y) >= 1) scrollTo(0, want.y);
    return;
  }
  if (Math.abs(scrollY - want.y) >= 1) scrollTo(0, want.y);
  if (Math.abs(scrollY - want.y) < 1) want = null;
}

const lowest = () => document.documentElement.scrollHeight - innerHeight;
// Where the page is scrolled to with the end of `el` over the window's foot, or over a terminal docked there (the room
// <body> leaves it), with what the page leaves under it. The page's own end, unless what's beside `el` goes on further.
const UNDER = 60;
function endOf(el: HTMLElement): number {
  const foot = innerHeight - (parseFloat(getComputedStyle(document.body).paddingBottom) || 0);
  return Math.max(0, Math.min(lowest(), Math.round(scrollY + el.getBoundingClientRect().bottom + UNDER - foot)));
}
// To the end of a conversation, `el` its card: where its latest message and its box are. It stays there as the messages
// come in, unless you scroll.
export function toEnd(el: HTMLElement) {
  // Its end is no place to keep, as it grows: gone back to with nothing scrolled, it's at the end again.
  delete places[here];
  want = { y: 0, until: performance.now() + END_WAIT, end: el };
  reach();
}
// The same as its screen first draws, when that's a new one.
export function startAtEnd(el: HTMLElement) {
  if (fresh) toEnd(el);
  fresh = false;
}

// The entry the page opened on: a reload goes back to its place.
export function initScroll() {
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  try {
    places = JSON.parse(sessionStorage.getItem(KEY) || "{}") || {};
  } catch {}
  here = keyOf(history.state);
  steps = stepsOf(history.state);
  if (here && places[here] != null) {
    fresh = places[here] === UNSEEN;
    want = { y: Math.max(0, places[here]), until: performance.now() + WAIT };
    requestAnimationFrame(reach);
  } else if (!here) {
    here = newKey();
    history.replaceState({ ...(history.state || {}), [STATE]: here }, "");
  }
  addEventListener("scroll", () => {
    // Up from the end, by the scrollbar or by what scrolls to something: that's the place now.
    if (want?.end && scrollY < Math.min(want.y, lowest()) - 2) want = null;
    keep();
  }, { passive: true });
  // Scrolling yourself (or tapping, or a key) while a place is put back: yours wins.
  for (const t of ["wheel", "touchstart", "pointerdown", "keydown"]) addEventListener(t, () => (want = null), { capture: true, passive: true });
  // The screen grows as what it shows comes in: each time, nearer the place wanted.
  new ResizeObserver(reach).observe(document.body);
  addEventListener("pagehide", save);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && save());
}

// The address changed (lib/route.ts followHash): which entry of the history this is, and where its screen goes.
// `sameScreen`: the same screen with another tab or filter, which stays where it is when it's a new entry.
export function arrive(sameScreen: boolean) {
  const k = keyOf(history.state);
  // The same entry, its address replaced.
  if (k && k === here) return;
  keep();
  // Back or Forward: where it was. A new entry, or one whose place is gone: a new screen starts at its top.
  const kept = k ? places[k] : undefined;
  const y = kept != null ? Math.max(0, kept) : sameScreen ? null : 0;
  fresh = !sameScreen && (kept == null || kept === UNSEEN);
  if (k) {
    here = k;
    steps = stepsOf(history.state);
  } else {
    here = newKey();
    steps = !sameScreen ? 1 : steps && steps + 1;
    history.replaceState({ ...(history.state || {}), [STATE]: here, [STEPS]: steps }, "");
    const keys = Object.keys(places);
    for (const old of keys.slice(0, Math.max(0, keys.length - KEEP))) delete places[old];
  }
  want = y == null ? null : { y, until: performance.now() + WAIT };
  // After the route's screen is drawn (React draws it before the frame), and again as it grows.
  if (want) requestAnimationFrame(reach);
}
