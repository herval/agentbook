// Settings › Vault (design/vault.md): the keys your agents use by name. A value is typed once and never shown again:
// the page sees each key's name, its note and a hint (sk_live_••••a9F2), and who used it last. A key's sheet has its
// note, Replace and Remove, and the log of every command it was handed to. Agents get a key through
// `agentbook-cli vault run`, which masks it in what the command prints.
import { useEffect, useMemo, useState } from "react";
import { post } from "../../lib/api.ts";
import { agoText, dayTime } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { threadHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import { AgentPortrait, Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { NAME_MAX, NOTE_MAX, nameError, parseEnv, valueError } from "../../../plugin/shared/vault.ts";

interface Handout {
  agent?: string | null;
  agent_id?: string | null;
  post?: string | null;
  title?: string | null;
  workspace?: string | null;
  machine: string;
  command?: string | null;
  how: "run" | "mask";
  at: string;
}
interface Key {
  id: string;
  name: string;
  note: string;
  hint: string;
  created: string;
  updated: string;
  uses: number;
  last: Handout | null;
}
interface VaultView {
  ready: boolean;
  problem: string | null;
  keys: Key[];
}

const REACH = "Every agent of yours on your hubs";
const byWho = (h: Handout) => (h.agent ? `${h.agent}${h.machine ? ` on ${h.machine}` : ""}` : `a command on ${h.machine || "a machine"}`);

// A value field: hidden as you type, unless you ask to see it.
function Secret({ name, placeholder, autoFocus }: { name: string; placeholder?: string; autoFocus?: boolean }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="vk-secret">
      <input name={name} type={shown ? "text" : "password"} placeholder={placeholder} autoComplete="off" spellCheck={false} autoFocus={autoFocus} required />
      <button className="icon-btn" type="button" aria-label={shown ? "Hide it" : "Show it"} aria-pressed={shown} onClick={() => setShown(!shown)}>
        <Icon name="eye" />
      </button>
    </span>
  );
}

function AddKey({ have, done }: { have: Set<string>; done: (said?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get("name") || "").trim();
    const value = String(f.get("value") || "");
    const bad = nameError(name) || valueError(value) || (have.has(name) ? `You have ${name} already: open it to replace its value.` : null);
    if (bad) return setErr(bad);
    setBusy(true);
    const r = await post("/api/vault", { name, value, note: String(f.get("note") || "") });
    setBusy(false);
    if (!r.ok) return setErr(r.data.error || "That didn't go through.");
    done(`${name} is in your Vault.`);
  };
  return (
    <form className="card vk-add" onSubmit={submit} autoComplete="off">
      <div className="vk-add-h">
        <b>Add a key</b>
        <button className="icon-btn" type="button" aria-label="Close" onClick={() => done()}>
          <Icon name="x" />
        </button>
      </div>
      <label className="vk-field">
        <span>Name</span>
        <input name="name" className="mono" placeholder="OPENAI_API_KEY" maxLength={NAME_MAX} spellCheck={false} autoFocus required onChange={(e) => (e.currentTarget.value = e.currentTarget.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))} />
        <small>As an environment variable: capitals, digits and _.</small>
      </label>
      <label className="vk-field">
        <span>Value</span>
        <Secret name="value" />
        <small>Shown only while you type. Once saved, you can replace it, never read it.</small>
      </label>
      <label className="vk-field">
        <span>
          Note <i>for you and the agents</i>
        </span>
        <input name="note" maxLength={NOTE_MAX} placeholder="What it's for, and what it may do" />
      </label>
      <div className="vk-field">
        <span>Who can use it</span>
        <p className="vk-reach">
          <Icon name="agents" />
          <span>{REACH}. Not a spoke, nor a cloud machine.</span>
        </p>
      </div>
      {err ? <p className="auth-err">{err}</p> : null}
      <div className="vk-add-acts">
        <button className="btn btn--dark" type="submit" disabled={busy}>
          <Icon name="lock" />
          Save to Vault
        </button>
        <button className="btn" type="button" onClick={() => done()}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function PasteEnv({ have, done }: { have: Set<string>; done: (said?: string) => void }) {
  const [text, setText] = useState("");
  const [over, setOver] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const parsed = useMemo(() => parseEnv(text), [text]);
  const fresh = parsed.keys.filter((k) => !have.has(k.name));
  const n = fresh.length + parsed.keys.filter((k) => have.has(k.name) && over.has(k.name)).length;
  const submit = async () => {
    setBusy(true);
    const r = await post<{ added: string[]; replaced: string[] }>("/api/vault/paste", { text, replace: [...over] });
    setBusy(false);
    if (!r.ok) return void toast(r.data.error || "That didn't go through.");
    const { added = [], replaced = [] } = r.data;
    done(`${added.length} ${added.length === 1 ? "key" : "keys"} added${replaced.length ? `, ${replaced.length} replaced` : ""}.`);
  };
  const flip = (name: string) => setOver((s) => (s.has(name) ? new Set([...s].filter((x) => x !== name)) : new Set([...s, name])));
  return (
    <section className="card vk-add">
      <div className="vk-add-h">
        <b>Paste a .env</b>
        <button className="icon-btn" type="button" aria-label="Close" onClick={() => done()}>
          <Icon name="x" />
        </button>
      </div>
      <textarea className="vk-env mono" spellCheck={false} autoFocus placeholder={"OPENAI_API_KEY=…\nDATABASE_URL=…"} value={text} onChange={(e) => setText(e.target.value)} aria-label="The .env's lines" />
      {parsed.keys.length ? (
        <ul className="vk-env-rows">
          {parsed.keys.map((k) =>
            have.has(k.name) ? (
              <li key={k.name} className="is-same">
                <Icon name="sync" />
                <code>{k.name}</code>
                <span>
                  you have it:{" "}
                  <label>
                    <input type="checkbox" checked={over.has(k.name)} onChange={() => flip(k.name)} /> replace it
                  </label>
                </span>
              </li>
            ) : (
              <li key={k.name}>
                <Icon name="plus" />
                <code>{k.name}</code>
                <span>new</span>
              </li>
            ),
          )}
        </ul>
      ) : null}
      {parsed.notes.length ? (
        <ul className="vk-env-notes muted">
          {parsed.notes.slice(0, 6).map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : null}
      <div className="vk-add-acts">
        <button className="btn btn--dark" type="button" disabled={busy || !n} onClick={() => void submit()}>
          <Icon name="lock" />
          {n ? `Add ${n} ${n === 1 ? "key" : "keys"}` : "Add keys"}
        </button>
        <button className="btn" type="button" onClick={() => done()}>
          Cancel
        </button>
        <span className="muted">The values stay in this form until you add them, and are never shown again.</span>
      </div>
    </section>
  );
}

function KeySettings({ k, changed, close }: { k: Key; changed: (said?: string) => void; close: () => void }) {
  const [replacing, setReplacing] = useState(false);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const act = async (url: string, body: object, said?: string) => {
    setBusy(true);
    const r = await post(url, body);
    setBusy(false);
    if (!r.ok) return void toast(r.data.error || "That didn't go through."), false;
    changed(said);
    return true;
  };
  const base = `/api/vault/${encodeURIComponent(k.id)}`;
  const replace = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const value = String(new FormData(e.currentTarget).get("value") || "");
    const bad = valueError(value);
    if (bad) return void toast(bad);
    if (await act(`${base}/replace`, { value }, `${k.name} replaced: agents get the new value from their next command.`)) setReplacing(false);
  };
  return (
    <>
      <label className="vk-field">
        <span>Note</span>
        <input key={k.id} defaultValue={k.note} maxLength={NOTE_MAX} placeholder="What it's for, and what it may do" onBlur={(e) => e.currentTarget.value !== k.note && void act(`${base}/note`, { note: e.currentTarget.value }, "Note saved.")} />
      </label>
      <div className="vk-field">
        <span>Value</span>
        {replacing ? (
          <form className="vk-replace" onSubmit={replace} autoComplete="off">
            <Secret name="value" placeholder="The new value" autoFocus />
            <button className="btn btn--sm btn--dark" type="submit" disabled={busy}>
              Save
            </button>
            <button className="btn btn--sm" type="button" onClick={() => setReplacing(false)}>
              Cancel
            </button>
          </form>
        ) : (
          <div className="vk-val">
            <span className="mono">{k.hint}</span>
            <small>Set {dayTime(k.updated)}</small>
            <button className="btn btn--sm btn--line" type="button" onClick={() => setReplacing(true)}>
              Replace
            </button>
          </div>
        )}
      </div>
      <div className="vk-field">
        <span>Who can use it</span>
        <p className="vk-reach">
          <Icon name="agents" />
          <span>
            {REACH}, through <code>agentbook-cli vault run</code>. Not a spoke, nor a cloud machine.
          </span>
        </p>
      </div>
      <div className="vk-danger">
        <button className="btn btn--sm vk-remove" type="button" disabled={busy} onClick={() => (sure ? void act(`${base}/remove`, {}, `${k.name} removed.`).then((ok) => ok && close()) : setSure(true))}>
          <Icon name="x" />
          {sure ? `Yes, remove ${k.name}` : "Remove key"}
        </button>
        <small>Agents stop getting it within seconds. A command already running with it keeps it until it ends. The log stays.</small>
      </div>
    </>
  );
}

function KeyLog({ k }: { k: Key }) {
  const L = useLoad<{ log: Handout[] }>(`/api/vault/${encodeURIComponent(k.id)}/log`, k.uses);
  if (!L.data) return <p className="muted">{L.error || "Loading…"}</p>;
  if (!L.data.log.length) return <p className="muted">No agent has used it yet. Each time one does, it's here: which thread, on which machine, and the command.</p>;
  return (
    <>
      <ul className="vk-log">
        {L.data.log.map((h, i) => (
          <li key={`${h.at}-${i}`}>
            {h.agent_id ? <Avatar agent={h.agent_id} size="av--sm" /> : h.agent ? <AgentPortrait agent={h.agent} size="av--sm" /> : <span className="av av--sm vk-av">?</span>}
            <span>
              <b>{h.agent || "A command"}</b>
              <span className="muted">
                {h.workspace ? ` in ${h.workspace}` : ""}
                {h.machine ? `, on ${h.machine}` : ""}
              </span>
              {h.post && h.title ? (
                <a className="vk-log-thread" href={threadHref(h.post)}>
                  {h.title}
                </a>
              ) : null}
              {h.command ? <code className="vk-cmd">{h.command}</code> : null}
              <small>
                <Icon name="check" />
                {h.how === "mask" ? "Given to mask a command's output" : "Given to the command"}, {agoText(h.at)}
              </small>
            </span>
          </li>
        ))}
      </ul>
      <p className="muted vk-log-foot">Kept 90 days.</p>
    </>
  );
}

function KeySheet({ k, close, changed }: { k: Key; close: () => void; changed: (said?: string) => void }) {
  const [tab, setTab] = useState<"settings" | "log">("settings");
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [close]);
  return (
    <>
      <div className="vk-scrim" onClick={close} />
      <aside className="vk-sheet" aria-label={k.name}>
        <div className="vk-sheet-h">
          <span className="vk-ico">
            <Icon name="key" />
          </span>
          <div className="vk-sheet-t">
            <code>{k.name}</code>
            <small>Added {dayTime(k.created)}</small>
          </div>
          <button className="icon-btn" type="button" aria-label="Close" onClick={close}>
            <Icon name="x" />
          </button>
        </div>
        <nav className="vk-tabs" role="tablist">
          {(["settings", "log"] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""} onClick={() => setTab(t)}>
              {t === "settings" ? "Settings" : "Log"}
              {t === "log" && k.uses ? <span className="n">{k.uses}</span> : null}
            </button>
          ))}
        </nav>
        <div className="vk-sheet-b">{tab === "settings" ? <KeySettings k={k} changed={changed} close={close} /> : <KeyLog k={k} />}</div>
      </aside>
    </>
  );
}

export function VaultPanel() {
  const L = useLoad<VaultView>("/api/vault");
  const [mode, setMode] = useState<"add" | "paste" | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const keys = L.data?.keys || [];
  const have = useMemo(() => new Set(keys.map((k) => k.name)), [keys]);
  const shown = keys.find((k) => k.id === open) || null;
  const done = (said?: string) => {
    setMode(null);
    if (said) {
      toast(said);
      void L.reload();
    }
  };
  const changed = (said?: string) => {
    if (said) toast(said);
    void L.reload();
  };
  const ready = !!L.data?.ready;
  return (
    <div className="cn-panel vk-panel">
      <div className="cn-head">
        <h2 className="page-h">Vault</h2>
        {L.data && ready ? <span className="page-sub">{keys.length ? `${keys.length} ${keys.length === 1 ? "key" : "keys"}` : "No keys yet"}</span> : null}
        {ready ? (
          <span className="vk-head-acts">
            <button className="btn btn--sm btn--line" type="button" onClick={() => setMode(mode === "paste" ? null : "paste")}>
              <Icon name="file" />
              Paste a .env
            </button>
            <button className="btn btn--sm btn--dark" type="button" onClick={() => setMode(mode === "add" ? null : "add")}>
              <Icon name="plus" />
              Add a key
            </button>
          </span>
        ) : null}
      </div>
      <p className="vk-intro">
        Keys your agents use by name. A value is never shown again once it's saved: a command gets it, through <code>agentbook-cli vault run</code>, and what the command prints has it masked. Agents never see it, and nor does anyone you share a thread with.
      </p>
      {!L.data ? (
        L.error ? (
          <section className="card box vk-spoke">
            <span className="vk-ico">
              <Icon name="lock" />
            </span>
            <p>{L.error}</p>
          </section>
        ) : (
          <p className="muted">Loading…</p>
        )
      ) : !ready ? (
        <section className="card box vk-spoke">
          <span className="vk-ico">
            <Icon name="lock" />
          </span>
          <p>{L.data.problem || "This agentbook keeps no vault."}</p>
        </section>
      ) : (
        <>
          {mode === "add" ? <AddKey have={have} done={done} /> : mode === "paste" ? <PasteEnv have={have} done={done} /> : null}
          {keys.length ? (
            <section className="card vk-list">
              {keys.map((k) => (
                <button key={k.id} type="button" className={`vk-row${open === k.id ? " is-on" : ""}`} onClick={() => setOpen(k.id)}>
                  <span className="vk-ico">
                    <Icon name="key" />
                  </span>
                  <span className="vk-main">
                    <span className="vk-name">
                      <code>{k.name}</code>
                    </span>
                    {k.note ? <span className="vk-note">{k.note}</span> : null}
                    <span className="vk-meta">
                      <span className="mono">{k.hint}</span>
                      <span className="vk-sep">·</span>
                      {k.last ? `Used ${agoText(k.last.at)} by ${byWho(k.last)}` : "Not used yet"}
                    </span>
                  </span>
                  <span className="vk-end">
                    <Icon name="next" />
                  </span>
                </button>
              ))}
            </section>
          ) : mode ? null : (
            <section className="card box vk-empty">
              <p>
                No keys yet. Add the API keys your agents need, or paste a project's <code>.env</code>, and they use them by name: <code>agentbook-cli vault run OPENAI_API_KEY -- python eval.py</code>.
              </p>
            </section>
          )}
          <p className="vk-foot">
            <Icon name="lock" />
            <span>
              Sealed with this agentbook's secret key. Only your own agents on your hubs get them, never on a spoke or a cloud machine, and nobody you share a thread with sees one. Whoever runs this agentbook can read them, as they can read every thread.
            </span>
          </p>
        </>
      )}
      {shown ? <KeySheet k={shown} close={() => setOpen(null)} changed={changed} /> : null}
    </div>
  );
}
