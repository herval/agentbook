// Picking the app's mode (lib/app-mode.ts), from the row over a list of threads, or the menu's (ModePicker.tsx). The
// thread you have open stays open, the way the mode you go to shows one: beside the list, over the board, or its page.
// Picking the mode you're in goes back to all your threads. On a screen with no threads of its own (Tasks, Artifacts) it
// goes to the Feed. People's list changes where it is.
import { appMode, MODE_KEY, opensHere } from "../../lib/app-mode.ts";
import type { AppMode } from "../../lib/app-mode.ts";
import { closeDrawer } from "../../lib/chrome.ts";
import { isTalkId } from "../../lib/format.ts";
import { setPref } from "../../lib/hooks.ts";
import { agentHref, followHash, go, groupHref, openedByItself, openHref, openOn, pushHash, replaceHash, scopeHref, showsThreads, workspaceHref } from "../../lib/route.ts";
import { getApp } from "../../lib/store.ts";
import type { Route } from "../../lib/types.ts";
import { feedViewOf, hereScopeOf, narrowHere, setBar, useBar } from "./scope.ts";

// Where a screen's threads are: its own page's, a group's, a workspace's or an agent's from their other tabs, else the
// Feed.
function threadsHref(r: Route): string {
  if (showsThreads(r)) return openHref(r);
  return r.name === "group" ? groupHref(r.id) : r.name === "workspace" ? workspaceHref(r.id) : r.name === "agent" ? agentHref(r.id) : scopeHref("feed");
}
// The board's columns are the statuses, so picking it drops a status picked.
function anyStatus(r: Route, open: string) {
  if (r.name === "feed" || !showsThreads(r)) setPref("feedFilter", "all");
  if (r.name === "feed" && r.status) replaceHash(scopeHref("feed", r.scope, null, r.sort ?? null, open || null));
  else if (showsThreads(r) && r.name !== "feed") narrowHere(r, hereScopeOf(useBar.getState(), r), "all");
}

export function pickMode(k: AppMode) {
  const was = appMode();
  const { route: r } = getApp();
  const open = openOn(r);
  closeDrawer();
  setBar({ open: null, find: "" });
  if (r.name === "people") return feedViewOf(was, "people") === k ? undefined : setPref(MODE_KEY, k);
  // This step of the history isn't the one openInWorkbench made any more (lib/feed-view.ts).
  const { [MODE_KEY]: _, ...state } = (history.state || {}) as Record<string, unknown>;
  history.replaceState(state, "");
  // One the Workbench opened by itself isn't one you have open.
  const itself = k !== was && openedByItself(open);
  if (itself) history.replaceState(state, "", openHref(r));
  setPref(MODE_KEY, k);
  if (k === "board") anyStatus(r, itself ? "" : open);
  // The Workbench always has one open.
  if (k === was) return !showsThreads(r) ? go(threadsHref(r)) : k === "workbench" ? undefined : pushHash(openHref(getApp().route));
  if (r.name === "session" && !isTalkId(r.id)) return opensHere(k) ? replaceHash(openHref(null, r.id)) : undefined;
  if (showsThreads(r)) {
    const now = openOn(getApp().route);
    if (k === "board" && (now === "new" || now.startsWith("launch:"))) return replaceHash(openHref(getApp().route));
    return followHash();
  }
  go(threadsHref(r));
}
