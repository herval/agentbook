// The page around each screen: the drawers (the left column as the menu below 1180px, the right one below 860px), the
// search box, the bell, and whether newer page code is out (a tab left open across a restart loads again, when that
// loses nothing you typed).
import { useEffect, useState } from "react";
import { create } from "zustand";
import { hasDrafts } from "./hooks.ts";
import { anyComments } from "./word-comments.ts";
import { getApp } from "./store.ts";

export { BAR_SHEET, MENU, NARROW, PHONE } from "./widths.ts";
export function useMedia(q: string): boolean {
  const [m, setM] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const mq = matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener("change", on);
    on();
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return m;
}

export interface Chrome {
  drawer: "left" | "right" | null;
  // Whether this screen shows the left column itself (Shell with left): the menu drawer has it otherwise.
  sided: boolean;
  // How many Mode rows the screen has (ModePicker.tsx), over its lists of threads: with none, the menu drawer has it.
  moded: number;
  searching: boolean;
  // What the search box says: the feed and the lists narrow to it.
  q: string;
  bellOpen: boolean;
  // What needs you, as a phone's sheet (NeedsSheet.tsx).
  needsOpen: boolean;
  gotoOpen: boolean;
  themesOpen: boolean;
  gotoInitial: string;
  inboxNew: boolean; // The Inbox shows the box to start a thread in (HoldKeys.tsx).
  // ▥'s name and badge: what's on top of the screen's right column, and how many threads it has.
  panel: { title: string; n?: number; needs?: boolean } | null;
  // The top bar's middle, empty unless a screen puts its own bar there (the Workbench's filters: FeedStream.tsx).
  topMid: HTMLElement | null;
  // An artifact is in full screen (lib/full.ts), and the end of its head there, for what the artifact adds to it.
  full: boolean;
  fullEnd: HTMLElement | null;
}
export const useChrome = create<Chrome>(() => ({ drawer: null, sided: false, moded: 0, searching: false, q: "", bellOpen: false, needsOpen: false, gotoOpen: false, themesOpen: false, gotoInitial: "", inboxNew: false, panel: null, topMid: null, full: false, fullEnd: null }));
export const setChrome = (c: Partial<Chrome>) => useChrome.setState(c);
export const openDrawer = (side: "left" | "right") => setChrome({ drawer: useChrome.getState().drawer === side ? null : side });
export const closeDrawer = () => setChrome({ drawer: null });

// Sending something, a draft in a box, comments that haven't gone, or what else says so: newer page code waits for it.
let sending = 0;
const others: (() => boolean)[] = [];
export const alsoWriting = (fn: () => boolean) => void others.push(fn);
export const sendingStarted = () => void sending++;
export const sendingDone = () => void (sending = Math.max(0, sending - 1));
export const writing = () => sending > 0 || hasDrafts() || anyComments() || others.some((fn) => fn());
// The store keeps the code's stamp the page first heard (`ui`); the chrome has the server's now.
export function reloadIfStale(): boolean {
  const { ui: loaded, data } = getApp();
  const now = data?.ui || null;
  if (!now || !loaded || now === loaded || writing()) return false;
  location.reload();
  return true;
}
