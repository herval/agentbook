// The chat's open thread, shown in the Workbench instead (views/feed/ChatConvo.tsx): the same address in the other mode
// (lib/app-mode.ts), as a step of its own in the browser's history, so Back shows the chat again.
import { appMode, MODE_KEY } from "./app-mode.ts";
import { setPref } from "./hooks.ts";
import { followHash, openHref } from "./route.ts";
import { getApp } from "./store.ts";

export function openInWorkbench(id: string) {
  history.replaceState({ ...(history.state || {}), [MODE_KEY]: "chat" }, "");
  history.pushState({ [MODE_KEY]: "workbench" }, "", openHref(getApp().route, id));
  setPref(MODE_KEY, "workbench");
  followHash();
}
// Between those two alone: a mode picked since stays.
window.addEventListener("popstate", (e) => {
  const to = (e.state as Record<string, unknown> | null)?.[MODE_KEY];
  const now = appMode();
  if ((to === "chat" && now === "workbench") || (to === "workbench" && now === "chat")) setPref(MODE_KEY, to);
});
