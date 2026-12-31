// Full screen: an artifact (a page, a dashboard, an app, a canvas, a doc) with nothing of agentbook's around it but a
// small head (components/Full.tsx). It's only how the page is drawn: the same elements stay where they are, so an app
// goes on as it was, and agentbook.css hides the rest by a class on <body>. It's in the address (?full=1), so a link or a
// reload opens it so, and it stays on from one artifact to another (a filter picked, a doc's tab) until you leave it or
// go to something that isn't one.
import { useEffect, useLayoutEffect, useRef } from "react";
import { setChrome, useChrome } from "./chrome.ts";
import { replaceHash } from "./route.ts";
import { getApp } from "./store.ts";
import type { Route } from "./types.ts";

// What can be: a page as it is, or at a version, and a doc. Its other tabs (Versions, People) are agentbook's own.
export const canFull = (r: Route): boolean => r.name === "note" || (r.name === "page" && (r.tab === "page" || r.tab === "at"));
export const isFull = (): boolean => useChrome.getState().full && canFull(getApp().route);

const withFull = (on: boolean): string => {
  const [path, qs = ""] = location.hash.split("?");
  const q = new URLSearchParams(qs);
  if (on) q.set("full", "1");
  else q.delete("full");
  return `${path}${q.size ? `?${q}` : ""}`;
};
// On or off, from where you're reading: what's in the middle of the window stays there.
export function setFull(on: boolean) {
  if (on === isFull()) return;
  const el = [0.3, 0.5, 0.7].map((y) => document.elementFromPoint(innerWidth / 2, innerHeight * y)?.closest("[data-wid], [data-b]")).find(Boolean);
  const was = el?.getBoundingClientRect().top;
  setChrome({ full: on });
  replaceHash(withFull(on));
  requestAnimationFrame(() => {
    if (el?.isConnected && was != null) scrollBy(0, el.getBoundingClientRect().top - was);
    else if (on) scrollTo(0, 0);
  });
}

// For the app: whether what the address names is shown so now.
export function useFull(r: Route): boolean {
  const kept = useChrome((s) => s.full);
  const can = canFull(r);
  const on = can && (kept || !!r.full);
  useLayoutEffect(() => {
    document.body.classList.toggle("is-full", on);
    return () => document.body.classList.remove("is-full");
  }, [on]);
  // One of its threads opened from it (a link on a widget): that's beside it, so it leaves.
  const bar = `${r.id}/${r.bar ? r.thread || "threads" : ""}`;
  const was = useRef(bar);
  useEffect(() => {
    if (on && r.bar && !r.full && was.current !== bar) setFull(false);
    was.current = bar;
  }, [bar, on]);
  // An address that says so turns it on; one that doesn't (a link from one artifact to another) is made to.
  useEffect(() => {
    const now = useChrome.getState().full;
    if (on && !r.full && kept && !now) return; // it was just left
    if (kept !== on) setChrome({ full: on });
    if (on && !r.full) replaceHash(withFull(true));
  }, [r, on]);
  // Escape leaves it, when it isn't for something over the page or for what's being typed.
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "Escape" || e.defaultPrevented || t?.isContentEditable || t?.closest?.("input, textarea, select, [role=menu], dialog") || document.querySelector("dialog[open], .fb-menu, .nb-pop, .or-ui-pop")) return;
      setFull(false);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [on]);
  return on;
}
