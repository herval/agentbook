// The forms of an MCP server on Connectors, each a step of the modal: what a server wants from you before it can be
// connected (a token, or the keys of an app you make at its company, which agentbook signs you in with), and changing one
// you have (its name, and that token or those keys).
import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { toast } from "../../lib/toast.ts";
import { knownMcp } from "../../../plugin/shared/mcp-servers.ts";
import { Icon } from "../Icon.tsx";
import { Cmd, ModalForm, ModalSec, useFocusFirst } from "../ModalForm.tsx";
import type { ModalStep } from "../ModalForm.tsx";
import { ConnectorBrand, Field, brandOf } from "./connectors.tsx";
import type { ConnSeen, McpWants } from "./connectors.tsx";
import { connect, pressable, rename, useMcp } from "./mcp.ts";

const Err = ({ err }: { err: string }) =>
  err ? (
    <p className="auth-err modal-err" role="alert">
      {err}
    </p>
  ) : null;
const typed = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  return (name: string) => String(f.get(name) || "").trim();
};
const plainly = { autoComplete: "off", autoCapitalize: "off", spellCheck: false };
const SignInWith = ({ name, busy }: { name: string; busy: boolean }) => (
  <button className="btn btn--dark" type="submit" disabled={busy}>
    <Icon name="external" />
    Sign in with {name}
  </button>
);

// `mark`: whose mark it has, by its id.
export function McpWantsForm({ wants, mark, ...step }: ModalStep & { wants: McpWants; mark: string }) {
  const [byToken, setByToken] = useState(wants.needs === "token");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useFocusFirst();
  const again = "id" in wants.which;
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    const v = typed(e);
    setErr("");
    setBusy(true);
    const r = await connect(wants.which, byToken ? { token: v("token") } : { client_id: v("client_id"), client_secret: v("client_secret") });
    setErr(r.error || "");
    pressable(r, () => setBusy(false));
  };
  let body: ReactNode;
  let acts: ReactNode;
  if (byToken) {
    body = <Field key="token" name="token" label="Token" type="password" required {...plainly} />;
    acts = (
      <button className="btn btn--dark" type="submit" disabled={busy}>
        {busy ? "Connecting…" : again ? "Sign in" : "Connect"}
      </button>
    );
  } else {
    body = (
      <>
        <div className="field">
          <span className="field-h">
            Redirect address
            {wants.get ? (
              <a href={wants.get} target="_blank" rel="noopener">
                Make a {wants.of} app
              </a>
            ) : null}
          </span>
          <Cmd text={wants.redirect} />
        </div>
        <Field name="client_id" label="Client ID" type="text" required {...plainly} />
        <Field name="client_secret" label="Client secret" type="password" required {...plainly} />
      </>
    );
    acts = (
      <>
        {wants.token ? (
          <button className="btn" type="button" onClick={() => setByToken(true)}>
            Use a token
          </button>
        ) : null}
        <SignInWith name={wants.of} busy={busy} />
      </>
    );
  }
  return (
    <ModalForm mark={<ConnectorBrand kind={mark} cat="tools" size="sm" />} title={`${again ? "Sign in to" : "Connect"} ${wants.name}`} {...step} onSubmit={onSubmit} formRef={ref} acts={acts}>
      <ModalSec>{body}</ModalSec>
      <Err err={err} />
    </ModalForm>
  );
}

// `onSaved`: back to its panel, which shows what changed.
export function McpEdit({ c, onSaved, ...step }: ModalStep & { c: ConnSeen; onSaved?: () => void }) {
  const s = useMcp(c.id);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // New keys of your app are signed in with, on its company's page.
  const [keys, setKeys] = useState({ id: "", secret: "" });
  const hand = s?.way === "hand";
  const id = keys.id || s?.client_id || "";
  const fresh = hand && (id !== (s.client_id || "") || !!keys.secret);
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    const v = typed(e);
    setErr("");
    setBusy(true);
    const name = v("name");
    let why = name === c.name ? null : await rename(c.id, name);
    if (!why && (v("token") || fresh)) {
      const r = await connect({ id: c.id }, v("token") ? { token: v("token") } : { client_id: id, client_secret: keys.secret });
      if (!r.error) return pressable(r, () => setBusy(false));
      why = r.error;
    }
    setBusy(false);
    if (why) return setErr(why);
    toast(`${name} saved.`);
    (onSaved || step.onClose)();
  };
  return (
    <ModalForm
      mark={<ConnectorBrand kind={brandOf(c)} cat="tools" size="sm" />}
      title={`Edit ${c.name}`}
      {...step}
      onSubmit={onSubmit}
      acts={
        fresh ? (
          <SignInWith name={knownMcp(s.server)?.app?.of || c.name} busy={busy} />
        ) : (
          <button className="btn btn--dark" type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        )
      }
    >
      <ModalSec>
        <Field name="name" label="Name" type="text" defaultValue={c.name} maxLength={60} required autoComplete="off" />
        {s?.way === "token" ? <Field name="token" label="Token" type="password" placeholder="Paste a new token" {...plainly} /> : null}
        {hand ? (
          <>
            <Field name="client_id" label="Client ID" type="text" defaultValue={s.client_id || ""} required {...plainly} onChange={(e) => setKeys((k) => ({ ...k, id: e.target.value.trim() }))} />
            <Field name="client_secret" label="Client secret" type="password" placeholder="Paste a new secret" required={fresh} {...plainly} onChange={(e) => setKeys((k) => ({ ...k, secret: e.target.value.trim() }))} />
          </>
        ) : null}
      </ModalSec>
      <Err err={err} />
    </ModalForm>
  );
}
