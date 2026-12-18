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
import { SetAct, SetCard, SetRow, SetRows } from "./SetRows.tsx";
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

// A value field: hidden as you type, unless you ask to see it.
function Secret({ name, placeholder, autoFocus }: { name: string; placeholder?: string; autoFocus?: boolean }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="vk-secret">
      <input name={name} type={shown ? "text" : "password"} placeholder={placeholder} autoComplete="off" spellCheck={false} autoFocus={autoFocus} required />
      <button className="icon-btn" type="button" aria-label={shown ? "Hide" : "Show"} aria-pressed={shown} onClick={() => setShown(!shown)}>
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
    const bad = nameError(name) || valueError(value) || (have.has(name) ? `${name} is in your Vault already. Open ${name} to replace the value.` : null);
    if (bad) return setErr(bad);
    setBusy(true);
    const r = await post("/api/vault", { name, value, note: String(f.get("note") || "") });
    setBusy(false);
    if (!r.ok) return setErr(r.data.error || `Couldn't save ${name}.`);
    done(`${name} added.`);
  };
  return (
    <form className="card vk-add" onSubmit={submit} autoComplete="off">
      <div className="vk-add-h">
        <b>Add key</b>
        <button className="icon-btn" type="button" aria-label="Close" onClick={() => done()}>
          <Icon name="x" />
        </button>
      </div>
      <label className="vk-field">
        <span>Name</span>
        <input name="name" className="mono" placeholder="OPENAI_API_KEY" maxLength={NAME_MAX} spellCheck={false} autoFocus required onChange={(e) => (e.currentTarget.value = e.currentTarget.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))} />
      </label>
      <label className="vk-field">
        <span>Value</span>
        <Secret name="value" />
      </label>
      <label className="vk-field">
        <span>Note</span>
        <input name="note" maxLength={NOTE_MAX} placeholder="Evals only, billed to the research project" />
      </label>
      <p className="vk-who">Every agent of yours on your hubs can use this key. Whoever runs this agentbook can read the value.</p>
      {err ? <p className="auth-err">{err}</p> : null}
      <div className="vk-add-acts">
        <button className="btn btn--dark" type="submit" disabled={busy}>
          Add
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
    if (!r.ok) return;
    const { added = [], replaced = [] } = r.data;
    done(`${added.length} ${added.length === 1 ? "key" : "keys"} added${replaced.length ? `, ${replaced.length} replaced` : ""}.`);
  };
  const flip = (name: string) => setOver((s) => (s.has(name) ? new Set([...s].filter((x) => x !== name)) : new Set([...s, name])));
  return (
    <section className="card vk-add">
      <div className="vk-add-h">
        <b>Paste .env</b>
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
                  <label>
                    <input type="checkbox" checked={over.has(k.name)} onChange={() => flip(k.name)} /> Replace
                  </label>
                </span>
              </li>
            ) : (
              <li key={k.name}>
                <Icon name="plus" />
                <code>{k.name}</code>
                <span>New</span>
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
          {n ? `Add ${n} ${n === 1 ? "key" : "keys"}` : "Add keys"}
        </button>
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
    if (!r.ok) return false;
    changed(said);
    return true;
  };
  const base = `/api/vault/${encodeURIComponent(k.id)}`;
  const replace = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const value = String(new FormData(e.currentTarget).get("value") || "");
    const bad = valueError(value);
    if (bad) return void toast(bad);
    if (await act(`${base}/replace`, { value }, `${k.name} replaced.`)) setReplacing(false);
  };
  return (
    <>
      <label className="vk-field">
        <span>Note</span>
        <input key={k.id} defaultValue={k.note} maxLength={NOTE_MAX} placeholder="Evals only, billed to the research project" onBlur={(e) => e.currentTarget.value !== k.note && void act(`${base}/note`, { note: e.currentTarget.value }, "Note saved.")} />
      </label>
      <div className="vk-field">
        <span>Value</span>
        {replacing ? (
          <form className="vk-replace" onSubmit={replace} autoComplete="off">
            <Secret name="value" placeholder="New value" autoFocus />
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
      <div className="vk-danger">
        <button className="btn btn--sm vk-remove" type="button" disabled={busy} onClick={() => (sure ? void act(`${base}/remove`, {}, `${k.name} removed.`).then((ok) => ok && close()) : setSure(true))}>
          <Icon name="x" />
          {sure ? `Remove ${k.name}?` : "Remove"}
        </button>
        <small>Agents lose {k.name} within seconds.</small>
      </div>
    </>
  );
}

function KeyLog({ k }: { k: Key }) {
  const L = useLoad<{ log: Handout[] }>(`/api/vault/${encodeURIComponent(k.id)}/log`, k.uses);
  if (!L.data) return <p className="muted">{L.error || "Loading…"}</p>;
  if (!L.data.log.length) return <p className="muted">Not used yet.</p>;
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
      {mode === "add" ? <AddKey have={have} done={done} /> : mode === "paste" ? <PasteEnv have={have} done={done} /> : null}
      <SetCard
        id="vault"
        title="Vault"
        acts={
          ready ? (
            <>
              <SetAct icon="file" onClick={() => setMode(mode === "paste" ? null : "paste")}>
                Paste .env
              </SetAct>
              <SetAct aria-label="Add key" onClick={() => setMode(mode === "add" ? null : "add")}>
                Add
              </SetAct>
            </>
          ) : null
        }
      >
        {!L.data ? (
          <p className="set-none">{L.error || "Loading…"}</p>
        ) : !ready ? (
          <p className="set-none">{L.data.problem || "This agentbook keeps no Vault."}</p>
        ) : keys.length ? (
          <SetRows>
            {keys.map((k) => (
              <SetRow key={k.id} mono name={k.name} sub={<code>{k.hint}</code>} note={k.note || null} end={k.last ? `Used ${agoText(k.last.at)}` : "Not used yet"} open={() => setOpen(k.id)} />
            ))}
          </SetRows>
        ) : (
          <p className="set-none">No keys yet.</p>
        )}
      </SetCard>
      {shown ? <KeySheet k={shown} close={() => setOpen(null)} changed={changed} /> : null}
    </div>
  );
}
