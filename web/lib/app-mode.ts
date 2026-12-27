// The app's mode: how it shows your threads, on the Feed and on a group's, a workspace's and an agent's page, picked over
// any list of them (components/ModePicker.tsx) and kept in this browser as agentbook.feedView, the key the feed's "Show
// as" had (tab-prefs.ts). A thread opens in it from anywhere: beside the list in the Workbench and the Chat, over the
// board, and on a page of its own in the others (route.ts inMode), but for a row of Compact's on a phone, which opens
// it over the list. Nothing here asks or draws: route.ts reads it as the page loads.
import type { IconName } from "../components/Icon.tsx";
import { getKept } from "./tab-prefs.ts";
import { NARROW } from "./widths.ts";

export type AppMode = "cards" | "compact" | "board" | "inbox" | "pictures" | "workbench" | "chat";
export const MODE_KEY = "feedView";
export const MODES: [AppMode, IconName, string][] = [
  ["cards", "cards", "Cards"],
  ["compact", "steps", "Compact"],
  ["board", "board", "Board"],
  ["inbox", "inbox", "Inbox"],
  ["pictures", "image", "Pictures"],
  ["workbench", "split", "Workbench"],
  ["chat", "comment", "Chat"],
];
export const modeOf = (kept: string | null) => MODES.find(([k]) => k === kept) || MODES[0];
export function appMode(): AppMode {
  try {
    return modeOf(getKept(MODE_KEY))[0];
  } catch {
    return "cards";
  }
}
// The modes a thread opens in without leaving the page: its address is that page's, with &open=<thread>.
export const opensHere = (m: string): boolean => m === "board" || m === "workbench" || m === "chat";
// Compact on a phone: a row's thread opens over the list, at that address too (route.ts openOver). Any other link to a
// thread goes to its page.
export const rowsOpenOver = (): boolean => appMode() === "compact" && matchMedia(NARROW).matches;
