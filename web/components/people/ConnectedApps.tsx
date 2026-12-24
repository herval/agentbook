// The apps you connect, in Settings: Claude and ChatGPT, which read your agentbook over MCP (design/connected-apps.md).
// Add opens the address they call and lets one sign in for ten minutes: Claude from its own form, with the address filled
// in, any other with the address copied. The app then sends your browser to ConnectApp.tsx, where your passkey connects
// it. Each app is a row, and its panel has what it does, its calls, and Remove.
import { useEffect, useState } from "react";
import { post } from "../../lib/api.ts";
import { agoText, plural } from "../../lib/format.ts";
import { useLoad, useNow } from "../../lib/hooks.ts";
import type { Loaded } from "../../lib/hooks.ts";
import { toast } from "../../lib/toast.ts";
import type { ConnectedApp, ConnectedApps } from "../../lib/types.ts";
import { ErrorBox } from "../ErrorBox.tsx";
import { day } from "../agents/words.ts";
import { SetAct, SetCard, SetDialog, SetRow, SetRows, SetSwitch, StateText } from "./SetRows.tsx";
import { SureButton } from "./Settings.tsx";
import { copyText } from "./signing.ts";

// Claude's form for a custom connector, with agentbook's name and address in it (claude.com/docs/connectors, "Custom
// connector install link").
const claudeForm = (address: string) => `https://claude.ai/customize/connectors?${new URLSearchParams({ modal: "add-custom-connector", connectorName: "agentbook", connectorUrl: address })}`;
const enc = encodeURIComponent;

type Trouble = { error: string; link?: string | null };

export function ConnectedAppsBox({ apps: got }: { apps: Loaded<ConnectedApps> }) {
  const [busy, setBusy] = useState(false);
  const [no, setNo] = useState<Trouble | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const d = got.data;
  const { reload } = got;
  // An app signs in from a tab or a device of its own: asked again while one can.
  const waits = !!d?.signin;
  useEffect(() => {
    if (!waits) return;
    const ask = () => void (document.visibilityState === "visible" && reload());
    const t = setInterval(ask, 2000);
    document.addEventListener("visibilitychange", ask);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [waits, reload]);
  // Someone else's page, or one that runs without agentbook-cli, connects none.
  if (!d || (!d.able && !d.apps.length)) return null;

  const act = async (what: "open" | "close") => {
    setBusy(true);
    setNo(null);
    try {
      const r = await post<ConnectedApps & { link?: string }>(`/api/connected-apps/${what}`, {}, { quiet: true });
      if (r.ok) got.set(() => r.data);
      else setNo({ error: r.data.error || "agentbook didn't answer.", link: r.data.link });
    } catch {
      // Gone meanwhile (a phone that locked, say): what's so now.
      await reload();
    } finally {
      setBusy(false);
    }
  };
  const shown = d.apps.find((a) => a.id === open) || null;
  // What's wrong with an address an app uses, or that's still open. One that Add couldn't open is said once, by Add.
  const wrong: Trouble | null = no || (d.error && (d.address || d.apps.some((a) => !a.ended)) ? { error: d.error, link: d.link } : null);
  return (
    <SetCard
      id="connected-apps"
      title="Connected apps"
      acts={
        !d.able ? null : d.signin ? (
          <SetAct icon="x" aria-label="Close sign-in" disabled={busy} onClick={() => void act("close")}>
            Close
          </SetAct>
        ) : (
          <SetAct aria-label="Add app" disabled={busy} onClick={() => void act("open")}>
            {busy ? "Opening…" : "Add"}
          </SetAct>
        )
      }
    >
      {wrong ? (
        <ErrorBox
          className="err-box--compact"
          title={no ? "Couldn't open sign-in" : "Check the address"}
          text={wrong.error}
          actions={
            wrong.link ? (
              <a className="btn btn--sm btn--dark" href={wrong.link} target="_blank" rel="noopener noreferrer">
                Open Tailscale
              </a>
            ) : null
          }
        />
      ) : null}
      {d.signin && d.address ? <SignInOpen address={d.address} until={d.signin} /> : null}
      {d.apps.length ? (
        <SetRows>
          {d.apps.map((a) => (
            <SetRow key={a.id} name={a.name} sub={a.control && !a.ended ? "Control" : null} end={a.ended ? <StateText state={{ text: "Cut off", tone: "bad" }} /> : a.used ? `Used ${agoText(a.used)}` : "Not used yet"} open={() => setOpen(a.id)} />
          ))}
        </SetRows>
      ) : d.signin ? null : (
        <p className="set-none">No apps yet.</p>
      )}
      {shown ? <AppDialog key={shown.id} app={shown} controls={d.controls} got={got} onClose={() => setOpen(null)} /> : null}
    </SetCard>
  );
}

// Sign-in, while it's open: where to take the address, and how long there is.
function SignInOpen({ address, until }: { address: string; until: string }) {
  const left = Math.max(0, Math.ceil((Date.parse(until) - useNow()) / 1000));
  return (
    <div className="app-signin">
      <SetRows>
        <SetRow
          name="Claude"
          end={
            <a className="btn btn--sm btn--dark" href={claudeForm(address)} target="_blank" rel="noopener noreferrer" aria-label="Connect Claude">
              Connect
            </a>
          }
        />
        <SetRow
          name="Address"
          sub={<code>{address}</code>}
          end={
            <button className="btn btn--sm" type="button" aria-label="Copy address" onClick={() => void copyText(address, "Copied.")}>
              Copy
            </button>
          }
        />
        <SetRow name="Sign-in" end={`Closes in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`} />
      </SetRows>
    </div>
  );
}

function AppDialog({ app: a, controls, got, onClose }: { app: ConnectedApp; controls: boolean; got: Loaded<ConnectedApps>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState(false);
  const control = async (on: boolean) => {
    setBusy(true);
    try {
      const r = await post(`/api/connected-apps/${enc(a.id)}`, { control: on });
      if (r.ok) await got.reload();
    } catch {
      toast("Couldn't reach agentbook. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    const r = await post<ConnectedApps>(`/api/connected-apps/${enc(a.id)}/remove`).catch(() => null);
    if (!r) return toast(`Couldn't remove ${a.name}: agentbook didn't answer.`);
    if (!r.ok) return;
    got.set(() => r.data);
    toast(`${a.name} removed.`);
    onClose();
  };
  if (log) return <AppLog app={a} onClose={() => setLog(false)} />;
  return (
    <SetDialog
      title={a.name}
      open
      onClose={onClose}
      acts={
        <SureButton className="btn set-red" ask={`Remove ${a.name}?`} disabled={busy} run={remove}>
          Remove
        </SureButton>
      }
    >
      {a.ended ? <ErrorBox className="err-box--compact" title="Cut off" text={a.ended} /> : null}
      <SetRows>
        {controls && !a.ended ? <SetSwitch name="Control threads and tasks" on={a.control} disabled={busy} change={(on) => void control(on)} /> : null}
        <SetRow name="Connected" end={day(a.created)} />
        <SetRow name="Used" end={a.used ? agoText(a.used) : "Not yet"} />
        {a.used ? <SetRow name="Log" end={`${plural(a.calls_today, "call")} today`} open={() => setLog(true)} /> : null}
      </SetRows>
    </SetDialog>
  );
}

// Its last 200 calls, the newest first.
function AppLog({ app: a, onClose }: { app: ConnectedApp; onClose: () => void }) {
  const { data, error } = useLoad<{ calls: { at: string; tool: string; title: string; error: string | null }[] }>(`/api/connected-apps/${enc(a.id)}/calls`);
  return (
    <SetDialog title={`${a.name} log`} open onClose={onClose}>
      {error ? <p className="set-none">{error}</p> : null}
      <SetRows>
        {(data?.calls || []).map((c, i) => (
          <SetRow key={`${c.at}:${i}`} name={c.title} end={agoText(c.at)} note={c.error} />
        ))}
      </SetRows>
    </SetDialog>
  );
}
