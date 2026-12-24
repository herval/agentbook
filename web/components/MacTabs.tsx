// The tabs of a window of agentbook for Mac, in a row above the top bar once there are two (mac/App/Sources/PageWindow.swift).
// Each is a page of its own, and draws the same row.
import { useEffect, useState } from "react";
import { shell, tellShell } from "../lib/shell.ts";
import type { MacTab } from "../lib/shell.ts";
import { Icon } from "./Icon.tsx";

export function MacTabs() {
  const [tabs, setTabs] = useState<MacTab[]>([]);
  useEffect(() => {
    const app = shell();
    if (app?.platform !== "macos") return;
    const said = (e: Event) => setTabs((e as CustomEvent<MacTab[]>).detail);
    addEventListener("agentbook-tabs", said);
    // (An app with no tabs of its own doesn't know the word.)
    app.request("tabs", { act: "list" }).then(
      (r) => setTabs(r.tabs),
      () => {},
    );
    return () => removeEventListener("agentbook-tabs", said);
  }, []);
  const shown = tabs.length > 1;
  useEffect(() => {
    document.documentElement.toggleAttribute("data-mac-tabs", shown);
    return () => document.documentElement.removeAttribute("data-mac-tabs");
  }, [shown]);
  if (!shown) return null;
  const close = (id: string) => tellShell("tabs", { act: "close", id });
  return (
    <nav className="mac-tabs" aria-label="Tabs">
      {tabs.map((t) => (
        <div key={t.id} className={`mac-tab${t.on ? " is-on" : ""}`} onAuxClick={(e) => e.button === 1 && close(t.id)}>
          <button className="mac-tab-t" type="button" aria-current={t.on || undefined} title={t.title} onClick={() => tellShell("tabs", { act: "pick", id: t.id })}>
            {t.title}
          </button>
          <button className="mac-tab-x" type="button" aria-label={`Close ${t.title}`} title="Close" onClick={() => close(t.id)}>
            <Icon name="x" />
          </button>
        </div>
      ))}
      <button className="mac-tab-new" type="button" aria-label="New tab" title="New tab" onClick={() => tellShell("tabs", { act: "new" })}>
        <Icon name="plus" />
      </button>
    </nav>
  );
}
