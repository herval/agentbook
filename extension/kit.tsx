// The app's own chips, menus and box, in the panel. The app's stylesheet reaches only what a Kit holds, and the panel's
// own stops there (build.ts). To those rules a Kit is the page's root, so it says the theme as the root does.
import { useSyncExternalStore } from "react";
import type { HTMLAttributes } from "react";
import type { BrowserHome } from "../plugin/shared/browser.ts";
import type { PageData } from "../plugin/shared/api.ts";
import { setApp } from "../web/lib/store.ts";
import type { Person, Thread } from "../web/lib/types.ts";

const root = document.documentElement;
function watchRoot(changed: () => void) {
  const observer = new MutationObserver(changed);
  observer.observe(root, { attributeFilter: ["data-edition", "data-form", "data-theme"] });
  return () => observer.disconnect();
}

export function Kit({ as: Tag = "div", className, ...rest }: { as?: "div" | "header" } & HTMLAttributes<HTMLElement>) {
  useSyncExternalStore(watchRoot, () => [root.dataset.edition, root.dataset.form, root.dataset.theme].join());
  const { edition, form, theme } = root.dataset;
  return <Tag className={"ab-kit " + (className || "")} data-edition={form && edition} data-form={form} data-theme={theme} {...rest} />;
}

// What the chips and the @ list read of the app's data. An older hub sends only its agents: then the box has the Agent chip alone.
export function takeHome(home: BrowserHome) {
  const agents = home.agents.map((a) => ({ ...a, runtime: a.kind, mine: true, created: "" }));
  const none = { machines: [], machines_gone: [], workspaces: [], folders: [], cloning: [], pages: [], groups: [], notes: [], tasks: [] };
  setApp((s) => ({
    data: { ...none, ...(home.app || { agents }) } as unknown as PageData,
    auth: { ...s.auth, presets: home.app?.presets },
    people: (home.app?.people || []) as Person[],
    rows: Object.fromEntries(home.threads.map(({ state = "idle", where: _, ...t }) => [t.id, { ...t, effective: state } as Thread])),
  }));
}
