// Setting a connector up, or changing it, in a modal: a task connector's sign-in (Linear's always, GitHub's when there's
// agentbook's GitHub App, else a token), which of its work comes in and from where; a Data or machines connector's keys
// and settings; an API one's key, the APIs it starts with on, and its day limit. It posts to /api/connectors itself, so
// what's wrong shows in the form. On Connectors, and a step of Add machine (onBack, onDone).
// A label says what its box is and no more. Where a key comes from is on a line of its own under it (Field's `help`),
// and what to type is the box's placeholder.
import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { onGitHub, workspaces } from "../../lib/agents.ts";
import { signedOut } from "../../lib/session.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { ConnectorKind } from "../../lib/types.ts";
import type { WorkspaceIssueSync } from "../../../plugin/shared/types.ts";
import { Icon } from "../Icon.tsx";
import { ModalForm, ModalSec, useFocusFirst } from "../ModalForm.tsx";
import type { ModalStep } from "../ModalForm.tsx";
import { switchKey } from "../../../plugin/shared/apis.ts";
import { SigninPanel, ghInstallUrl } from "./GitHubApp.tsx";
import { GhWorkspaces } from "./GhWorkspaces.tsx";
import { ConnectorBrand, Field, categoryOf, dataOnly, effectiveIssueSync, keyCommand, kindOf, kindText, reloadConnectors, secretLabel, setConnUi, setWorkspaceIssueSync, signin as startSignin, useConnUi } from "./connectors.tsx";
import type { ConnCtx, ConnSeen } from "./connectors.tsx";

// What a connector's form sends (POST /api/connectors): a Data connector's settings and keys, by name; a task
// connector's states, teams and whether to close; its key and name; and its kind (a new one) or id.
interface ConnectorFormBody {
  settings?: Record<string, string>;
  states?: FormDataEntryValue[];
  teams?: string;
  close?: boolean;
  api_key?: string;
  name?: string;
  kind?: string;
  id?: string;
  [key: string]: unknown;
}
// The connector a form is for: one set up (with its id), or a new one of a kind.
export type FormFor = Partial<ConnSeen> & { kind: string };
// `onDone`: what follows connecting it (Add machine goes on to a new machine on it), in place of closing.
type FormProps = ModalStep & { c: FormFor; x: ConnCtx; onDone?: (id: string) => void };

// What every form does: send what's in it, saying in the form what's wrong, or start a sign-in instead (`signin`: its
// button is the form's). Done, the form closes, a toast says what came of it, and the list comes again. `also`: what's
// saved besides the connector, once it is (a GitHub one's workspaces), which answers with what went wrong.
function useSubmit({ c, x, onClose, onDone }: FormProps, signin = false, also?: () => Promise<string | null>) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const which = c.id || `new:${c.kind}`;
  const kind = c.kind;
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    // A Data connector (Datadog): its keys and its settings, nothing about tasks.
    const isData = dataOnly(x, kind) || !!kindOf(x, kind)?.apis?.length;
    const body: ConnectorFormBody = isData
      ? { settings: Object.fromEntries([...f.entries()].filter(([k]) => k.startsWith("setting:")).map(([k, v]) => [k.slice(8), String(v)])) }
      : { states: f.getAll("states"), teams: String(f.get("teams") || ""), close: f.get("close") === "on" };
    if (isData) for (const name of Object.keys(kindOf(x, kind).secrets || {})) if (String(f.get(name) || "").trim()) body[name] = String(f.get(name)).trim();
    if (!isData && !body.states.length && !kindOf(x, kind)?.optional) return setErr("Pick at least one kind of issue.");
    if (String(f.get("api_key") || "").trim()) body.api_key = String(f.get("api_key")).trim();
    if (f.get("name")) body.name = String(f.get("name")).trim();
    if (which.startsWith("new:")) body.kind = which.slice(4);
    else body.id = which;
    setErr("");
    // Signing in: the same settings, and Linear's page or a code to enter on GitHub rather than a key.
    if (signin) {
      delete body.kind;
      return setErr((await startSignin(kind, which, body)) || "");
    }
    setBusy(true);
    const res = await fetch("/api/connectors", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const data: { error?: string; connector?: { id?: string; name?: string; who?: string } } = (await res?.json().catch(() => null)) || {};
    const wrong = !res ? "Couldn't reach agentbook. Try again." : res.ok ? await also?.() : data.error || `Something went wrong (HTTP ${res.status})`;
    setBusy(false);
    if (res?.status === 401) return signedOut();
    if (wrong) return setErr(wrong);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    reloadConnectors();
    if (onDone && data.connector?.id) return onDone(data.connector.id);
    onClose();
    toast(
      body.id
        ? "Saved."
        : isData
          ? `Connected ${data.connector?.name || kindOf(x, kind).name}${data.connector?.who ? `: ${data.connector.who}` : ""}`
          : kind === "github"
            ? `Connected ${data.connector.name}${data.connector.who ? `, as ${data.connector.who}` : ""}. ${body.states.length ? "What's yours there is on its way to your Tasks, and" : "From now on"} your workspaces' pull requests are read as you.`
            : `Connected ${data.connector.name}. Your issues are on their way to Tasks.`,
    );
  };
  return { err, busy, onSubmit };
}

// What a key's box says in it: nothing for a new one, and for one that's set up, that another can go in its place.
const pasteOf = (c: FormFor, what: string) => (!c.id ? "" : c.locked ? `Paste the ${what} again` : c.via === "app" ? `Paste ${/^[aeiou]/i.test(what) ? "an" : "a"} ${what} here` : `Paste a new ${what} here`);
const out = (href: string, words: string) => (
  <a href={href} target="_blank" rel="noopener">
    {words}
  </a>
);
// Where each kind's keys are made, under their label while it's being connected.
const KEY_FROM: Record<string, ReactNode> = {
  github: <>From {out("https://github.com/settings/personal-access-tokens", "GitHub › Developer settings › Personal access tokens")}, with access to contents, pull requests, checks, statuses and issues</>,
  datadog: "From Datadog › Organization Settings › API Keys",
  openai: <>From {out("https://platform.openai.com/api-keys", "platform.openai.com › API keys")}</>,
  gemini: <>From {out("https://aistudio.google.com/apikey", "Google AI Studio › Get API key")}</>,
  jev: "From TypeSafe's console",
};
// What's the same in every form: its head, its buttons, what went wrong, and the name of one that's set up.
const headOf = ({ c, x, onClose, onBack }: FormProps, k: ConnectorKind) => ({ mark: <ConnectorBrand kind={c.kind} cat={categoryOf(x, c.kind)} size="sm" />, title: c.id ? `Edit ${c.name}` : `Connect ${k.name}`, onClose, onBack });
function Acts({ c, onClose, onBack, onDone, busy, children }: FormProps & { busy: boolean; children?: ReactNode }) {
  return (
    <>
      <button className="btn" type="button" onClick={onBack || onClose}>
        {onBack ? "Back" : "Cancel"}
      </button>
      <button className="btn btn--dark" type="submit" disabled={busy}>
        {children || (c.id ? (busy ? "Saving…" : "Save") : busy ? "Connecting…" : onDone ? "Connect and continue" : "Connect")}
      </button>
    </>
  );
}
const Err = ({ err }: { err: string }) =>
  err ? (
    <p className="auth-err modal-err" role="alert">
      {err}
    </p>
  ) : null;
const NameField = ({ c }: { c: FormFor }) => (c.id ? <Field name="name" label="Name" type="text" defaultValue={c.name} maxLength={60} autoComplete="off" /> : null);

export function ConnectorForm(props: FormProps) {
  const k = kindOf(props.x, props.c.kind);
  if (!k) return null;
  if (k.apis?.length) return <ApiConnectorForm {...props} k={k} />;
  if (dataOnly(props.x, k.kind)) return <DataConnectorForm {...props} k={k} />;
  return <TaskConnectorForm {...props} k={k} />;
}

// A task connector's form (Linear, GitHub).
function TaskConnectorForm(props: FormProps & { k: ConnectorKind }) {
  const { c, x, k } = props;
  useApp((s) => s.data);
  const token = useConnUi((s) => s.token);
  const which = c.id || `new:${c.kind}`;
  const signingIn = useConnUi((s) => s.signin?.form === which);
  const editing = !!c.id;
  const github = c.kind === "github";
  // Linear, and GitHub with agentbook's GitHub App, are signed in with. GitHub's also takes a token, for repos the App
  // isn't installed on.
  const viaApp = github && !!x.app?.app;
  const signin = !editing && (!!k.signin || (viaApp && !token));
  // A new one starts with the default picks; one being changed has its own, which for GitHub may be none.
  const [picked, setPicked] = useState<string[]>(editing && k.optional ? c.states || [] : c.states?.length ? c.states : k.default_states || []);
  // A GitHub one's workspaces, each Off, Assigned or All: picked here, and saved with the rest.
  const [sync, setSync] = useState<Record<string, WorkspaceIssueSync>>({});
  const ghWs = github ? workspaces().filter((w) => onGitHub(w)) : [];
  const modeOf = (w: (typeof ghWs)[number]) => sync[w.id] ?? effectiveIssueSync(w, { ...c, states: picked });
  const saveSync = async () => {
    for (const w of ghWs) if (sync[w.id] && sync[w.id] !== w.sync_issues && !(await setWorkspaceIssueSync(w.id, sync[w.id]))) return `The rest is saved, but not ${w.name}'s issues. Try again.`;
    return null;
  };
  const { err, busy, onSubmit } = useSubmit(props, signin && !signingIn, saveSync);
  const ref = useFocusFirst(!editing && !signin);

  const kt = kindText(c.kind);
  const toggleState = (v: string, checked: boolean) => setPicked((prev) => (checked ? (prev.includes(v) ? prev : [...prev, v]) : prev.filter((s) => s !== v)));
  // Signed in with GitHub, the repos and organizations named here only narrow where agentbook's GitHub App is installed.
  const install = github && c.via === "app" ? ghInstallUrl(x) : null;
  // Nothing of GitHub's comes in: what ticking does has nothing to say.
  const quiet = !!k.optional && !picked.length && !ghWs.some((w) => modeOf(w) !== "off");
  const key = <Field name="api_key" label={kt.key} help={editing ? null : KEY_FROM[c.kind]} type="password" autoComplete="off" spellCheck={false} placeholder={pasteOf(c, github ? "token" : "API key")} required={!editing} />;
  const teams = (
    <>
      <Field name="teams" label={kt.teams} type="text" defaultValue={(c.teams || []).join(", ")} autoCapitalize={kt.upper ? "characters" : "off"} autoComplete="off" spellCheck={false} placeholder={kt.teamsHint} />
      {install ? <small className="conn-hint">{out(install, "Add repos on GitHub")}</small> : null}
    </>
  );
  return (
    <ModalForm
      {...headOf(props, k)}
      onSubmit={onSubmit}
      formRef={ref}
      foot={
        signingIn ? (
          <div className="modal-f modal-f--wait">
            <SigninPanel />
          </div>
        ) : null
      }
      note={
        viaApp && !editing ? (
          <>
            or{" "}
            <button className="link-btn" type="button" onClick={() => setConnUi((s) => ({ token: !s.token }))}>
              {signin ? "paste a token" : "sign in with GitHub"}
            </button>
          </>
        ) : null
      }
      acts={
        <Acts {...props} busy={busy}>
          {signin ? (
            <>
              <Icon name="external" />
              Sign in with {k.name}
            </>
          ) : null}
        </Acts>
      }
    >
      {signin || editing ? null : <ModalSec>{key}</ModalSec>}
      <ModalSec>
        <fieldset className="field conn-states">
          <legend>{kt.what}</legend>
          <div className="conn-checks">
            {Object.entries(k.states || {}).map(([v, label]) => (
              <label key={v}>
                <input type="checkbox" name="states" value={v} checked={picked.includes(v)} onChange={(e) => toggleState(v, e.target.checked)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {github ? null : teams}
      </ModalSec>
      {editing && ghWs.length ? (
        <ModalSec>
          <GhWorkspaces all={ghWs} modeOf={modeOf} off={c.off} onPick={(id, mode) => setSync((s) => ({ ...s, [id]: mode }))} />
        </ModalSec>
      ) : null}
      <ModalSec hidden={quiet}>
        {github && !editing ? teams : null}
        <label className="switch switch--flush">
          <input type="checkbox" name="close" role="switch" defaultChecked={c.close !== false} />
          <span className="track" aria-hidden="true"></span>
          <span>
            <b>{kt.closeOn}</b>
          </span>
        </label>
      </ModalSec>
      {editing ? (
        <ModalSec>
          {github ? teams : null}
          <NameField c={c} />
          {key}
        </ModalSec>
      ) : null}
      <Err err={err} />
    </ModalForm>
  );
}

// A command to run in your terminal, whole, with a button that copies it.
function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };
  return (
    <pre className="cmd">
      <code>{text}</code>
      <button className="btn btn--sm" type="button" onClick={() => void copy()}>
        <Icon name={copied ? "check" : "copy"} />
        {copied ? "Copied" : "Copy"}
      </button>
    </pre>
  );
}

// One of a kind's settings: one of a few (`of`, with its unit, like "15 minutes") or words of yours (a wallet's name).
function Setting({ name, f, value }: { name: string; f: ConnectorKind["fields"][string]; value?: string }) {
  if (f.of)
    return (
      <label className="field">
        <span>{f.label || name}</span>
        <select name={`setting:${name}`} defaultValue={value ?? f.default}>
          {f.of.map((o) => (
            <option key={o} value={o}>
              {f.unit ? `${o} ${f.unit}` : o}
            </option>
          ))}
        </select>
      </label>
    );
  // Empty is its default, which is what its placeholder says.
  return <Field name={`setting:${name}`} label={f.label || name} type="text" placeholder={f.hint || f.default} defaultValue={value === f.default ? "" : value} maxLength={200} autoComplete="off" spellCheck={false} />;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
// A Data connector's form (Datadog), or a machines one's (boat, exe.dev): its key and secrets, and its settings. A
// new machines one's key comes from a command, so that's its first step.
function DataConnectorForm(props: FormProps & { k: ConnectorKind }) {
  const { c, k } = props;
  const { err, busy, onSubmit } = useSubmit(props);
  const editing = !!c.id;
  const ref = useFocusFirst(!editing);
  const datadog = c.kind === "datadog";
  const command = editing ? null : keyCommand(k);
  const fields = Object.entries(k.fields || {});
  const timed = fields.filter(([, f]) => f.unit);
  const keyed = cap(k.key || "API key");
  const secret = { type: "password", autoComplete: "off", spellCheck: false, required: !editing };
  return (
    <ModalForm {...headOf(props, k)} onSubmit={onSubmit} formRef={ref} acts={<Acts {...props} busy={busy} />}>
      <ModalSec>
        {command ? (
          <div>
            <p className="step-t">1. Run this in your terminal</p>
            <Command text={command} />
          </div>
        ) : null}
        <Field name="api_key" label={command ? "2. Paste the key it prints" : keyed} help={editing || command ? null : KEY_FROM[c.kind]} placeholder={pasteOf(c, k.key || "API key")} {...secret} />
        {Object.entries(k.secrets || {}).map(([name, label]) => (
          <Field key={name} name={name} label={cap(secretLabel(label, name))} help={!editing && datadog ? "From Datadog › Organization Settings › Application Keys, with read scopes only" : null} placeholder={pasteOf(c, secretLabel(label, name))} {...secret} />
        ))}
      </ModalSec>
      {fields.length || editing ? (
        <ModalSec>
          {fields.map(([name, f]) => (f.unit ? null : <Setting key={name} name={name} f={f} value={c.settings?.[name]} />))}
          {timed.length ? (
            <div className="two">
              {timed.map(([name, f]) => (
                <Setting key={name} name={name} f={f} value={c.settings?.[name]} />
              ))}
            </div>
          ) : null}
          <NameField c={c} />
        </ModalSec>
      ) : null}
      <Err err={err} />
    </ModalForm>
  );
}

// An API connector's form (OpenAI, Gemini, Jev): its key, its day limit, and, while it's being connected, its APIs, each
// with a switch. One that can cost dollars a call starts at Ask first. After that, they're on its card.
function ApiConnectorForm(props: FormProps & { k: ConnectorKind }) {
  const { c, k } = props;
  const { err, busy, onSubmit } = useSubmit(props);
  const editing = !!c.id;
  const ref = useFocusFirst(!editing);
  return (
    <ModalForm {...headOf(props, k)} onSubmit={onSubmit} formRef={ref} acts={<Acts {...props} busy={busy} />}>
      <ModalSec>
        <Field name="api_key" label="API key" help={editing ? null : KEY_FROM[c.kind]} type="password" autoComplete="off" spellCheck={false} placeholder={pasteOf(c, "API key")} required={!editing} />
        {editing ? null : (
          <fieldset className="field conn-states">
            <legend>APIs</legend>
            <div className="api-picks">
              {k.apis.map((a) => (
                <label key={a.id} className="switch switch--flush">
                  <input type="checkbox" role="switch" name={`setting:${switchKey(a.id)}`} value={a.ask_first ? "ask" : "on"} />
                  <span className="track" aria-hidden="true"></span>
                  <b>{a.name}</b>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <Field name="setting:day_limit" label="Day limit, in dollars" type="number" min="0" step="0.5" defaultValue={c.settings?.day_limit ?? "5"} />
        <NameField c={c} />
      </ModalSec>
      <Err err={err} />
    </ModalForm>
  );
}
