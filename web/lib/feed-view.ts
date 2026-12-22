// A thread shown in the Workbench: from the chat's open one (views/feed/ChatConvo.tsx) or the sidebar's menu, at the
// same address in the other mode (lib/app-mode.ts), as a step of its own in the browser's history, so Back shows the
// mode you were in again.
import { appMode, MODE_KEY } from "./app-mode.ts";
import { setPref } from "./hooks.ts";
import { followHash, openHref } from "./route.ts";
import { getApp } from "./store.ts";

export function openInWorkbench(id: string) {
  history.replaceState({ ...(history.state || {}), [MODE_KEY]: appMode() }, "");
  history.pushState({ [MODE_KEY]: "workbench" }, "", openHref(getApp().route, id));
  setPref(MODE_KEY, "workbench");
  followHash();
}
// Into the Workbench or out of it alone: a mode picked since stays.
window.addEventListener("popstate", (e) => {
  const to = (e.state as Record<string, unknown> | null)?.[MODE_KEY];
  const now = appMode();
  if (to && to !== now && (to === "workbench" || now === "workbench")) setPref(MODE_KEY, to);
});
