// The chat's open thread, shown in the Workbench instead (views/feed/ChatConvo.tsx): the same address with the Feed
// shown the other way (agentbook.feedView), as a step of its own in the browser's history, so Back shows the chat again.
import { setPref } from "./hooks.ts";
import { followHash, NO_SCOPE, scopeHref } from "./route.ts";
import { getApp } from "./store.ts";

const VIEW = "feedView";
export function openInWorkbench(id: string) {
  const r = getApp().route;
  history.replaceState({ ...(history.state || {}), [VIEW]: "chat" }, "");
  history.pushState({ [VIEW]: "workbench" }, "", scopeHref("feed", r.scope || NO_SCOPE, r.status ?? null, r.sort ?? null, id));
  setPref(VIEW, "workbench");
  followHash();
}
window.addEventListener("popstate", (e) => {
  const view = (e.state as Record<string, unknown> | null)?.[VIEW];
  if (view === "chat" || view === "workbench") setPref(VIEW, view);
});
