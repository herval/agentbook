import { Fragment, useState } from "react";
import type { FormEvent } from "react";
import { post } from "../../lib/api.ts";
import { webUrl } from "../../lib/format.ts";
import { toast } from "../../lib/toast.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { MODAL_FORM, ModalForm, ModalSec } from "../ModalForm.tsx";
import { SetCard, SetRow, SetRows } from "../people/SetRows.tsx";
import { ConnectorBrand, Field, ListOf, githubSignin, reloadConnectors, setConnUi, useConnUi } from "./connectors.tsx";
import type { ConnCtx } from "./connectors.tsx";

// Signing in with GitHub needs agentbook's GitHub App (from the sign-in relay, or one an admin makes here).
// Renders nothing when an app is already configured and healthy; shows an actionable banner when Device Flow needs
// enabling, or a card for admins to set one up on an isolated server with no app at all.
export function GithubAppBox({ x }: { x: ConnCtx }) {
  const note = useConnUi((s) => s.note);
  const [setup, setSetup] = useState(false);
  const g = x.app;
  if (!g) return null;
  const links = g.app?.links || {};
  if (note && note !== "created")
    return (
      <section className="card box cn-err-box">
        <p className="auth-err">{note}</p>
      </section>
    );
  if (!g.admin) return null;

  if (g.app && (note === "created" || g.app.device_flow === false))
    return (
      <div className="cn-banner">
        <Icon name="alert" />
        <span>
          Tick <b>Enable Device Flow</b> for {g.app.slug ? <code>{g.app.slug}</code> : "the GitHub App"} on GitHub. Until then, nobody here can sign in with GitHub.
        </span>
        <div className="cn-banner-acts">
          {links.settings ? (
            <a className="btn btn--sm btn--dark" href={links.settings} target="_blank" rel="noopener">
              <Icon name="external" />
              Settings
            </a>
          ) : null}
          {links.install ? (
            <a className="btn btn--sm" href={links.install} target="_blank" rel="noopener">
              <Icon name="external" />
              Install
            </a>
          ) : null}
          {note === "created" ? (
            <button className="btn btn--sm" type="button" onClick={() => setConnUi({ note: null })}>
              Done
            </button>
          ) : null}
        </div>
      </div>
    );

  if (g.app) return null;

  return (
    <SetCard id="github-app" title="GitHub App">
      <SetRows>
        <SetRow
          name="Not set up"
          note="Everyone here pastes a token to connect GitHub."
          end={
            <button className="btn btn--sm" type="button" aria-label="Set up GitHub App" onClick={() => setSetup(true)}>
              Set up
            </button>
          }
        />
      </SetRows>
      <Dialog open={setup} onClose={() => setSetup(false)} label="Set up GitHub App" className={MODAL_FORM}>
        <SetupApp onClose={() => setSetup(false)} />
      </Dialog>
    </SetCard>
  );
}

// Made on GitHub from what agentbook fills in, or one the admin has already.
function SetupApp({ onClose }: { onClose: () => void }) {
  const [own, setOwn] = useState(false);
  const back = own ? () => setOwn(false) : undefined;
  const mark = <ConnectorBrand kind="github" size="sm" />;
  const word = { type: "text", autoComplete: "off", spellCheck: false, autoCapitalize: "off" };
  if (own)
    return (
      <ModalForm key="own" mark={mark} title="Use your own app" onClose={onClose} onBack={back} onSubmit={(e) => void ownApp(e).then((ok) => ok && onClose())} acts={<button className="btn btn--dark" type="submit">Save</button>}>
        <ModalSec>
          <Field name="client_id" label="Client ID" {...word} required />
          <Field name="slug" label="Slug" {...word} />
          <p className="modal-hint">Needs Device Flow on, and access to read pull requests, contents, checks and statuses, and to write issues.</p>
        </ModalSec>
      </ModalForm>
    );
  return (
    <ModalForm
      key="new"
      mark={mark}
      title="Set up GitHub App"
      onClose={onClose}
      onSubmit={makeApp}
      acts={
        <>
          <button className="btn" type="button" onClick={() => setOwn(true)}>
            Use your own app
          </button>
          <button className="btn btn--dark" type="submit">
            <Icon name="external" />
            Create on GitHub
          </button>
        </>
      }
    >
      <ModalSec>
        <Field name="org" label="Organization" {...word} placeholder="Your own account" />
      </ModalSec>
    </ModalForm>
  );
}

// An admin making agentbook's GitHub App: its manifest goes to GitHub in a form, and GitHub takes it from there.
async function makeApp(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  const r = await post<{ action: string; manifest: string }>("/api/github/app/manifest", { org: String(f.get("org") || "").trim() || null });
  if (!r.ok) return;
  const out = Object.assign(document.createElement("form"), { method: "post", action: r.data.action });
  out.append(Object.assign(document.createElement("input"), { type: "hidden", name: "manifest", value: r.data.manifest }));
  document.body.append(out);
  out.submit();
}

// Or an app the admin made themselves: its client ID and slug.
async function ownApp(e: FormEvent<HTMLFormElement>): Promise<boolean> {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  const r = await post("/api/github/app", { client_id: String(f.get("client_id") || "").trim(), slug: String(f.get("slug") || "").trim() });
  if (r.ok) toast("GitHub App saved.");
  reloadConnectors();
  return r.ok;
}

// Where agentbook's GitHub App is installed, for the GitHub panel's Repos row.
export function GhInstallsSummary({ x }: { x: ConnCtx }) {
  const g = x.installs;
  if (!g) return <span className="muted">Checking…</span>;
  if (g.error) return <span className="muted">Couldn't check</span>;
  const list = (g.installations || []).map((i, n) => (
    <Fragment key={n}>
      {webUrl(i.url) ? (
        <a href={i.url} target="_blank" rel="noopener">
          {i.account}
        </a>
      ) : (
        i.account
      )}
      {i.all ? "" : <span className="muted"> (some)</span>}
    </Fragment>
  ));
  if (!list.length) return <>None yet</>;
  return <ListOf items={list} />;
}

// Missing workspace repos that the GitHub App isn't installed on yet, in yellow on the GitHub panel.
export function GhMissingAlerts({ x }: { x: ConnCtx }) {
  const missing = x.installs?.missing || [];
  if (!missing.length) return null;
  return (
    <div className="cn-alerts">
      {missing.map((m, n) => (
        <div className="cn-alert" key={n}>
          <Icon name="alert" />
          <span>
            <b>{m.workspace}</b>: {m.text}
          </span>
          {webUrl(m.url) ? (
            <a href={m.url} target="_blank" rel="noopener">
              {m.label || "Install"} ↗
            </a>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export const ghInstallUrl = (x: ConnCtx) => webUrl(x.installs?.install || x.app?.app?.links?.install);

export function SigninPanel() {
  const g = useConnUi((s) => s.signin);
  if (!g) return null;
  if (g.error)
    return (
      <div className="gh-signin">
        <p className="auth-err">{g.error}</p>
        <div className="row-acts">
          <button className="btn btn--dark btn--sm" type="button" onClick={async () => { const why = await githubSignin(g.form, g.body); if (why) setConnUi({ signin: { ...g, error: why } }); }}>
            Sign in again
          </button>
        </div>
      </div>
    );
  return (
    <div className="gh-signin">
      <p>On GitHub, enter this code:</p>
      <p className="gh-code">
        <code>{g.user_code}</code>
        <button className="icon-btn" type="button" aria-label="Copy code" title="Copy code" onClick={() => void navigator.clipboard?.writeText(g.user_code || "").then(() => toast("Copied."), () => {})}>
          <Icon name="copy" />
        </button>
      </p>
      <div className="row-acts">
        <a className="btn btn--dark btn--sm" href={webUrl(g.verification_uri) || "#"} target="_blank" rel="noopener">
          <Icon name="external" />
          Open GitHub
        </a>
      </div>
      <p className="muted">Waiting for GitHub. The code lasts {Math.max(1, Math.round((g.until - Date.now()) / 60e3))} minutes.</p>
    </div>
  );
}
