// Saying you have agentbook on your screen, so your contacts see you online (server/presence.ts): as you come to it, and
// about every 45 seconds while you stay. Not from a tab in the background, nor one left open with nobody at it.
import { getApp } from "./store.ts";

const EVERY_MS = 45e3;
// With no key, click, scroll or move of the mouse for this long, nobody's at it.
const AWAY_MS = 10 * 60e3;
let used = Date.now();
let said = -Infinity;

const looking = () => document.visibilityState === "visible" && Date.now() - used < AWAY_MS;
function say() {
  if (!getApp().me || !looking() || Date.now() - said < EVERY_MS - 1e3) return;
  said = Date.now();
  void fetch("/api/live/here", { method: "POST" }).catch(() => {});
}
function use() {
  const back = !looking();
  used = Date.now();
  if (back) say();
}
let timer: ReturnType<typeof setInterval> | null = null;
// Once you're signed in.
export function startHere() {
  say();
  if (timer) return;
  timer = setInterval(say, EVERY_MS);
  for (const e of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"]) addEventListener(e, use, { passive: true, capture: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    used = Date.now();
    say();
  });
}
