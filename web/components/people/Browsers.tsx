import { useEffect, useState } from "react";
import type { PairedBrowser } from "../../../plugin/shared/chrome.ts";
import { post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { shell } from "../../lib/shell.ts";
import { toast } from "../../lib/toast.ts";
import { SetAct, SetCard, SetDialog, SetRow, SetRows } from "./SetRows.tsx";

export function BrowsersBox() {
  const { data, reload } = useLoad<{ browsers: PairedBrowser[] }>("/api/browsers");
  const [open, setOpen] = useState<string>();
  const [busy, setBusy] = useState(false);
  const app = shell();
  useEffect(() => {
    const refresh = () => { if (!document.hidden) void reload(); };
    const timer = setInterval(refresh, 10000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [reload]);

  if (!data) return null;
  const shown = data.browsers.find(b => b.id === open);
  const remove = async (browser: PairedBrowser) => {
    setBusy(true);
    try {
      const r = await post(`/api/browsers/${encodeURIComponent(browser.id)}/remove`);
      if (r.ok) {
        setOpen(undefined);
        toast(browser.name + " disconnected.");
      }
      await reload();
    } finally { setBusy(false); }
  };
  return (
    <SetCard
      id="browsers"
      title="Browsers"
      acts={app?.scanBrowser ?
        <SetAct onClick={() => app.request("scanBrowser", {}).catch(e => toast(e.message))}>Scan code</SetAct> :
        !app && <a className="set-act" href="https://github.com/herval/agentbook/blob/main/docs/chrome.md#install" target="_blank" rel="noopener noreferrer">Install extension</a>}
    >
      {data.browsers.length ? (
        <SetRows>
          {data.browsers.map(b => (
            <SetRow key={b.id} name={b.name} end={"Used " + agoText(b.seen)} open={() => setOpen(b.id)} />
          ))}
        </SetRows>
      ) : (
        <p className="set-none">{app ? "No browsers yet." : "Open Agentbook from the Chrome toolbar."}</p>
      )}
      {shown && (
        <SetDialog
          title={shown.name} open onClose={() => setOpen(undefined)}
          acts={<button type="button" className="btn set-red" disabled={busy} onClick={() => remove(shown)}>Disconnect</button>}
        >
          <SetRows>
            <SetRow name="Connected" end={new Date(shown.created).toLocaleString()} />
            <SetRow name="Last used" end={agoText(shown.seen)} />
          </SetRows>
        </SetDialog>
      )}
    </SetCard>
  );
}
