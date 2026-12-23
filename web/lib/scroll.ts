// Where each screen was scrolled to. The page is one document, so every screen scrolls the same window, and left to
// the browser one screen's scroll carried into the next: a thread scrolled down, then the Feed from the menu, and the
// Feed came up as far down; Back from a short thread to a Feed scrolled far down came up short (the browser puts its
// place back while the thread is still drawn, and the thread isn't that tall). So the page keeps the places itself:
// each entry in the browser's history has a key in its state, and the window's place is kept under that key.
// A new screen starts at its top, Back and Forward go back to where it was, and a new tab or filter on the same screen
// leaves it where it is. The places outlast a reload (sessionStorage), as the browser's did.

const KEY = "agentbook.places";
const STATE = "abPlace";
// How many steps Back leave this screen, for a thread's Back button on a phone: past its own tabs and filters, to the
// screen before it. 0: there's none, the page opened here.
const STEPS = "abSteps";
// A place being put back waits this long for its screen to grow tall enough, unless you scroll first.
const WAIT = 3000;
const KEEP = 100;

let places: Record<string, number> = {};
let here = "";
let steps = 0;
let want: { y: number; until: number } | null = null;

const newKey = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const stepsOf = (state: unknown): number => (state && typeof state === "object" && Number((state as Record<string, unknown>)[STEPS])) || 0;
export const stepsOut = () => steps;
const keyOf = (state: unknown): string => (state && typeof state === "object" && typeof (state as Record<string, unknown>)[STATE] === "string" ? (state as Record<string, string>)[STATE] : "");

function save() {
  if (here && !want) places[here] = Math.round(scrollY);
  try {
    sessionStorage.setItem(KEY, JSON.stringify(places));
  } catch {}
}

// Scroll to the place wanted, once the screen's drawn tall enough to reach it.
function reach() {
  if (!want) return;
  if (performance.now() > want.until) return void (want = null);
  if (Math.abs(scrollY - want.y) >= 1) scrollTo(0, want.y);
  if (Math.abs(scrollY - want.y) < 1) want = null;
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
    want = { y: places[here], until: performance.now() + WAIT };
    requestAnimationFrame(reach);
  } else if (!here) {
    here = newKey();
    history.replaceState({ ...(history.state || {}), [STATE]: here }, "");
  }
  addEventListener("scroll", () => !want && here && (places[here] = Math.round(scrollY)), { passive: true });
  // Scrolling yourself (or tapping, or a key) while a place is put back: yours wins.
  for (const t of ["wheel", "touchstart", "pointerdown", "keydown"]) addEventListener(t, () => (want = null), { capture: true, passive: true });
  // The screen grows as what it shows comes in: each time, nearer the place wanted.
  new ResizeObserver(reach).observe(document.body);
  addEventListener("pagehide", save);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && save());
}

// The address changed (lib/route.ts followHash): which entry of the history this is, and where its screen goes.
// `sameScreen`: the same screen with another tab or filter, which stays where it is when it's a new entry. Says which:
// the same entry, its address replaced; one Back or Forward went to; or a new one.
export function arrive(sameScreen: boolean): "same" | "moved" | "new" {
  const k = keyOf(history.state);
  // The same entry, its address replaced.
  if (k && k === here) return "same";
  if (here && !want) places[here] = Math.round(scrollY);
  // Back or Forward: where it was. A new entry, or one whose place is gone: a new screen starts at its top.
  const y = k && places[k] != null ? places[k] : sameScreen ? null : 0;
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
  return k ? "moved" : "new";
}
