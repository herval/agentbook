// Claude or ChatGPT asks to read your agentbook: where its sign-in sends your browser (#/connect/<id>), from Add in
// Settings, Connected apps. The page says which app asks, by agentbook's own name for the app, and your passkey connects
// the app (server/api/connected-apps.ts), signed on this page's own address. Then your browser goes back to the app.
import { useState } from "react";
import { Icon } from "../../components/Icon.tsx";
import { SetRow, SetRows, SetSwitch } from "../../components/people/SetRows.tsx";
import { getJSON, post } from "../../lib/api.ts";
import { useLoad } from "../../lib/hooks.ts";
import { closePasskeyAsk } from "../../lib/passkey-ask.ts";
import { makePasskey, passkeysOff } from "../../lib/passkeys.ts";
import { personHref, useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { AppSignIn } from "../../lib/types.ts";

const LOCAL = /^localhost$|^127\.|^\[::1\]$/;

export function ConnectApp() {
  const { id } = useRoute();
  const me = useApp((s) => s.me.username);
  const url = `/api/connected-apps/requests/${encodeURIComponent(id)}`;
  const { data: d, missing, error, reload } = useLoad<AppSignIn>(url);
  const [control, setControl] = useState(false);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // Whatever the button does, once at a time, and whatever happens to the connection meanwhile.
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
    } catch {
      toast("Couldn't reach agentbook. Try again.");
    } finally {
      setBusy(false);
    }
  };
  // Signed, or turned down: back to the app. Else why not, in a toast, unless the sign-in is over meanwhile: the page
  // says that.
  const answer = (body: object) =>
    run(async () => {
      const r = await post<{ to: string }>(url, body, { quiet: true });
      if (r.ok) {
        setLeaving(true);
        return location.replace(r.data.to);
      }
      if (!r.data.passkey && (await getJSON(url))) toast(r.data.error || "agentbook didn't answer.");
      await reload();
    });
  // Your first passkey, made here, connects the app. The ask for one after signing in (PasskeyAsk) has its answer.
  const make = () =>
    run(async () => {
      if ((await makePasskey())?.waiting === false) closePasskeyAsk();
      await reload();
    });

  if ((missing || error) && !leaving)
    return (
      <Card title="Couldn't connect the app">
        <p>{error}</p>
        {missing ? (
          <a className="btn btn--dark" href={personHref(me, "settings/connected-apps")}>
            Connected apps
          </a>
        ) : null}
      </Card>
    );
  if (!d) return null;

  const { name, client, controls } = d.request;
  const off = passkeysOff();
  // Your passkeys sign only on the address they're for. This computer's own one, another device can't open.
  const at = new URL(d.origin);
  const elsewhere = at.origin !== location.origin ? at : null;
  return (
    <Card title={`Connect ${name}`} close={busy ? undefined : () => void answer({ refuse: true })}>
      <SetRows>
        <SetRow name="App" end={new URL(client).host} />
        {d.machine ? <SetRow name="Machine" end={d.machine} /> : null}
        {controls && d.passkey && !elsewhere && !off ? <SetSwitch name="Control threads and tasks" on={control} disabled={busy} change={setControl} /> : null}
      </SetRows>
      {elsewhere ? (
        LOCAL.test(at.hostname) && !LOCAL.test(location.hostname) ? (
          <p>
            Open <b>{at.host}</b> on {d.machine || "the machine agentbook runs on"} to connect {name}.
          </p>
        ) : (
          <a className="btn btn--dark" href={`${at.origin}/#/connect/${id}`}>
            Open {at.host}
          </a>
        )
      ) : off ? (
        <p>{off}</p>
      ) : d.passkey ? (
        <>
          <p>
            Connect only if you just added agentbook to {name}. {name} can then read {controls && control ? "and change " : ""}all your threads, tasks, pages and docs.
          </p>
          <button className="btn btn--dark" type="button" disabled={busy} onClick={() => void answer({ control: controls && control })}>
            <Icon name="key" />
            Connect
          </button>
        </>
      ) : d.kept ? (
        <>
          <p>
            <b>{d.machine || "This machine"}</b> trusts none of your passkeys.
          </p>
          <a className="btn btn--dark" href={personHref(me, "settings/passkeys")}>
            Passkeys
          </a>
        </>
      ) : (
        <button className="btn btn--dark" type="button" disabled={busy} onClick={() => void make()}>
          <Icon name="key" />
          Make a passkey
        </button>
      )}
    </Card>
  );
}

function Card({ title, close, children }: { title: string; close?: () => void; children: React.ReactNode }) {
  return (
    <main className="auth">
      <section className="card auth-card auth-card--app" aria-label={title}>
        <header>
          <h1>{title}</h1>
          {close ? (
            <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
              <Icon name="x" />
            </button>
          ) : null}
        </header>
        {children}
      </section>
    </main>
  );
}
