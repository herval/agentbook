// Settings › Vault (design/vault.md): the keys your agents use by name. The list has each key's name, its note and a
// hint (sk_live_••••a9F2), and who used it last. A key's panel has its name, note, value and workspaces, each changed
// there, Remove, and the log of every command it was handed to. Reveal shows the value there, once your passkey says so,
// until you hide it or close the panel. Agents get a key through
// `agentbook-cli vault run`, which masks it in what the command prints.
import { useMemo, useState } from "react";
import { post } from "../../lib/api.ts";
import { agoText, dayTime, plural } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { threadHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import { AgentPortrait, Avatar, PersonAvatar } from "../Avatar.tsx";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { MODAL_FORM, ModalForm, ModalSec, useFocusFirst } from "../ModalForm.tsx";
import { SetAct, SetCard, SetDialog, SetRow, SetRows, SetSwitch } from "./SetRows.tsx";
import { SureButton } from "./Settings.tsx";
import { copyText } from "./signing.ts";
import { NAME_MAX, NOTE_MAX, nameError, parseEnv, valueError } from "../../../plugin/shared/vault.ts";

interface Handout {
  agent?: string | null;
  agent_id?: string | null;
  post?: string | null;
  title?: string | null;
  workspace?: string | null;
  machine: string;
  command?: string | null;
  how: "run" | "mask" | "reveal";
  at: string;
}
interface Key {
  id: string;
  name: string;
  note: string;
  hint: string;
  created: string;
  updated: string;
  // The workspaces whose threads may use it, by id; null, all of them.
  workspaces: string[] | null;
  uses: number;
  last: Handout | null;
}
interface Ws {
  id: string;
  name: string;
}
interface VaultView {
  ready: boolean;
  problem: string | null;
  keys: Key[];
  workspaces: Ws[];
}

const NOTE_LIKE = "Evals only, billed to the research project";
// A name as it's typed, in what a name can be.
const asName = (e: React.FormEvent<HTMLInputElement>) => (e.currentTarget.value = e.currentTarget.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"));
// The workspaces a key is for, on its row, in as few words: "shop, blog", "4 of 20 workspaces", "No workspaces".
const reachText = (only: string[], all: Ws[]) => {
  const on = all.filter((w) => only.includes(w.id));
  return !on.length ? "No workspaces" : on.length <= 2 ? on.map((w) => w.name).join(", ") : `${on.length} of ${all.length} workspaces`;
};
// All of them on one switch, or each on its own: rows of the list they're in.
function Workspaces({ only, all, setAll, setOne }: { only: string[] | null; all: Ws[]; setAll: (on: boolean) => void; setOne: (id: string, on: boolean) => void }) {
  return (
    <>
      <SetSwitch name="All workspaces" on={!only} change={setAll} />
      {only ? all.map((w) => <SetSwitch key={w.id} name={w.name} on={only.includes(w.id)} change={(on) => setOne(w.id, on)} />) : null}
    </>
  );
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

function AddKey({ have, all, done }: { have: Set<string>; all: Ws[]; done: (said?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [only, setOnly] = useState<string[] | null>(null);
  const ref = useFocusFirst();
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get("name") || "").trim();
    const value = String(f.get("value") || "");
    const bad = nameError(name) || valueError(value) || (have.has(name) ? `${name} is in your Vault already. Open ${name} to replace the value.` : null);
    if (bad) return setErr(bad);
    setBusy(true);
    const r = await post("/api/vault", { name, value, note: String(f.get("note") || ""), workspaces: only }, { quiet: true });
    setBusy(false);
    if (!r.ok) return setErr(r.data.error || `Couldn't save ${name}.`);
    done(`${name} added.`);
  };
  return (
    <ModalForm
      title="Add key"
      onClose={() => done()}
      formRef={ref}
      onSubmit={submit}
      acts={
        <button className="btn btn--dark" type="submit" disabled={busy}>
          Add
        </button>
      }
    >
      <ModalSec>
        <label className="field">
          <span>Name</span>
          <input name="name" className="mono" placeholder="OPENAI_API_KEY" maxLength={NAME_MAX} autoComplete="off" spellCheck={false} required onChange={asName} />
        </label>
        <label className="field">
          <span>Value</span>
          <Secret name="value" />
        </label>
        <label className="field">
          <span>Note</span>
          <input name="note" maxLength={NOTE_MAX} placeholder={NOTE_LIKE} autoComplete="off" />
        </label>
        {all.length ? <SetRows><Workspaces only={only} all={all} setAll={(on) => setOnly(on ? null : [])} setOne={(id, on) => setOnly((s) => [...(s || []).filter((x) => x !== id), ...(on ? [id] : [])])} /></SetRows> : null}
        <p className="modal-hint">Whoever runs this agentbook can read the value.</p>
        {err ? (
          <p className="auth-err" role="alert">
            {err}
          </p>
        ) : null}
      </ModalSec>
    </ModalForm>
  );
}

function PasteEnv({ have, done }: { have: Set<string>; done: (said?: string) => void }) {
  const [text, setText] = useState("");
  const [over, setOver] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const ref = useFocusFirst();
  const parsed = useMemo(() => parseEnv(text), [text]);
  const fresh = parsed.keys.filter((k) => !have.has(k.name));
  const n = fresh.length + parsed.keys.filter((k) => have.has(k.name) && over.has(k.name)).length;
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const r = await post<{ added: string[]; replaced: string[] }>("/api/vault/paste", { text, replace: [...over] }, { quiet: true });
    setBusy(false);
    if (!r.ok) return setErr(r.data.error || "Couldn't save the keys.");
    const { added = [], replaced = [] } = r.data;
    done(`${plural(added.length, "key")} added${replaced.length ? `, ${replaced.length} replaced` : ""}.`);
  };
  const flip = (name: string) => setOver((s) => (s.has(name) ? new Set([...s].filter((x) => x !== name)) : new Set([...s, name])));
  return (
    <ModalForm
      title="Paste .env"
      onClose={() => done()}
      formRef={ref}
      onSubmit={submit}
      acts={
        <button className="btn btn--dark" type="submit" disabled={busy || !n}>
          {n ? `Add ${plural(n, "key")}` : "Add"}
        </button>
      }
    >
      <ModalSec>
        <textarea className="vk-env mono" spellCheck={false} placeholder={"OPENAI_API_KEY=…\nDATABASE_URL=…"} value={text} onChange={(e) => setText(e.target.value)} aria-label=".env" />
        {parsed.keys.length ? (
          <SetRows>
            {parsed.keys.map((k) =>
              have.has(k.name) ? <SetSwitch key={k.name} mono name={k.name} sub="Replace" on={over.has(k.name)} change={() => flip(k.name)} /> : <SetRow key={k.name} mono name={k.name} end="New" />,
            )}
          </SetRows>
        ) : null}
        {parsed.notes.length ? <p className="modal-hint">{parsed.notes.slice(0, 6).join(" ")}</p> : null}
        {err ? (
          <p className="auth-err" role="alert">
            {err}
          </p>
        ) : null}
      </ModalSec>
    </ModalForm>
  );
}

// `seen`: how many times it was revealed here, each one a line of the log too.
function KeyLog({ k, seen }: { k: Key; seen: number }) {
  const L = useLoad<{ log: Handout[] }>(`/api/vault/${encodeURIComponent(k.id)}/log`, `${k.uses} ${seen}`);
  const me = useApp((s) => s.me);
  if (!L.data) return <p className="set-none">{L.error || "Loading…"}</p>;
  if (!L.data.log.length) return <p className="set-none">Not used.</p>;
  return (
      <ul className="vk-log">
        {L.data.log.map((h, i) => h.how === "reveal" ? (
          <li key={`${h.at}-${i}`}>
            <PersonAvatar who={me} size="av--sm" />
            <span>
              <b>You</b>
              {h.machine ? <span className="muted">, on {h.machine}</span> : null}
              <small>
                <Icon name="eye" />
                Revealed, {agoText(h.at)}
              </small>
            </span>
          </li>
        ) : (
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
  );
}

// One key's panel: its name, its hint, its note and its workspaces, the log of what used it, and Remove.
function KeyDialog({ k, all, close, changed }: { k: Key; all: Ws[]; close: () => void; changed: (said?: string) => void }) {
  // The row that's open under itself.
  const [open, setOpen] = useState<"name" | "value" | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // The value, while it's shown.
  const [value, setValue] = useState<string | null>(null);
  const [seen, setSeen] = useState(0);
  const reveal = async () => {
    setErr("");
    if (value !== null) return setValue(null);
    setBusy(true);
    const r = await post<{ value: string }>(`/api/vault/${encodeURIComponent(k.id)}/reveal`, {}, { quiet: true });
    setBusy(false);
    if (!r.ok) return setErr(r.data.error || `Couldn't reveal ${k.name}.`);
    setValue(r.data.value);
    setSeen((n) => n + 1);
  };
  const act = async (what: string, body: object, said?: string) => {
    setBusy(true);
    const r = await post(`/api/vault/${encodeURIComponent(k.id)}/${what}`, body, { quiet: true });
    setBusy(false);
    setErr(r.ok ? "" : r.data.error || `Couldn't save ${k.name}.`);
    if (r.ok) changed(said);
    return r.ok;
  };
  const replace = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const value = String(new FormData(e.currentTarget).get("value") || "");
    const bad = valueError(value);
    if (bad) return setErr(bad);
    if (await act("replace", { value })) (setValue(null), setOpen(null));
  };
  const rename = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name") || "").trim();
    if (name === k.name) return setOpen(null);
    const bad = nameError(name);
    if (bad) return setErr(bad);
    if (await act("rename", { name }, `${k.name} renamed ${name}.`)) setOpen(null);
  };
  const opens = (row: NonNullable<typeof open>, label: string) => (
    <button className="btn btn--sm" type="button" aria-expanded={open === row} onClick={() => (setErr(""), setOpen(open === row ? null : row))}>
      {label}
    </button>
  );
  return (
    <SetDialog
      title={k.name}
      open
      onClose={close}
      acts={
        <SureButton className="btn set-red" ask={`Remove ${k.name}?`} disabled={busy} run={async () => void ((await act("remove", {}, `${k.name} removed.`)) && close())}>
          Remove
        </SureButton>
      }
    >
      <SetRows>
        <SetRow name="Name" end={opens("name", "Rename")}>
          {open === "name" ? (
            <>
              <form className="set-form" onSubmit={rename} autoComplete="off">
                <input name="name" className="mono" aria-label="New name" defaultValue={k.name} maxLength={NAME_MAX} spellCheck={false} autoFocus required onChange={(e) => (setErr(""), asName(e))} />
                <button className="btn btn--dark" type="submit" disabled={busy}>
                  Save
                </button>
              </form>
              <p className="modal-hint">Commands that use {k.name} stop working.</p>
            </>
          ) : null}
        </SetRow>
        <SetRow
          name="Value"
          sub={<code>{k.hint}</code>}
          end={
            <>
              <button className="btn btn--sm" type="button" disabled={busy} onClick={() => void reveal()}>
                {value === null ? "Reveal" : "Hide"}
              </button>
              {opens("value", "Replace")}
            </>
          }
        >
          {value !== null ? (
            <div className="vk-value">
              <pre>{value}</pre>
              <button className="icon-btn" type="button" aria-label="Copy" title="Copy" onClick={() => void copyText(value, "Copied.")}>
                <Icon name="copy" />
              </button>
            </div>
          ) : null}
          {open === "value" ? (
            <form className="set-form" onSubmit={replace} autoComplete="off">
              <Secret name="value" placeholder="New value" autoFocus />
              <button className="btn btn--dark" type="submit" disabled={busy}>
                Save
              </button>
            </form>
          ) : null}
        </SetRow>
        <li>
          <label className="set-line">
            <span className="set-name">Note</span>
            <input className="set-in" key={k.note} defaultValue={k.note} maxLength={NOTE_MAX} placeholder={NOTE_LIKE} onBlur={(e) => e.currentTarget.value !== k.note && void act("note", { note: e.currentTarget.value })} />
          </label>
        </li>
        <SetRow name="Added" end={dayTime(k.created)} />
        {k.updated !== k.created ? <SetRow name="Replaced" end={dayTime(k.updated)} /> : null}
        {all.length || k.workspaces ? <Workspaces only={k.workspaces} all={all} setAll={(on) => void act("workspaces", { all: on })} setOne={(workspace, on) => void act("workspaces", { workspace, on })} /> : null}
      </SetRows>
      {err ? (
        <p className="auth-err" role="alert">
          {err}
        </p>
      ) : null}
      <h3 className="conn-panel-h">Last 90 days</h3>
      <KeyLog k={k} seen={seen} />
    </SetDialog>
  );
}

export function VaultPanel() {
  const L = useLoad<VaultView>("/api/vault");
  const [mode, setMode] = useState<"add" | "paste" | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const keys = L.data?.keys || [];
  const all = L.data?.workspaces || [];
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
      <SetCard
        id="vault"
        title="Vault"
        acts={
          ready ? (
            <>
              <SetAct icon="file" onClick={() => setMode("paste")}>
                Paste .env
              </SetAct>
              <SetAct aria-label="Add key" onClick={() => setMode("add")}>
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
              <SetRow key={k.id} mono name={k.name} sub={<code>{k.hint}</code>} note={[k.workspaces && reachText(k.workspaces, all), k.note].filter(Boolean).join(" · ") || null} end={k.last ? `Used ${agoText(k.last.at)}` : "Not used yet"} open={() => setOpen(k.id)} />
            ))}
          </SetRows>
        ) : (
          <p className="set-none">No keys yet.</p>
        )}
      </SetCard>
      <Dialog open={!!mode} onClose={() => setMode(null)} className={MODAL_FORM} label={mode === "paste" ? "Paste .env" : "Add key"}>
        {mode === "paste" ? <PasteEnv have={have} done={done} /> : <AddKey have={have} all={all} done={done} />}
      </Dialog>
      {shown ? <KeyDialog key={shown.id} k={shown} all={all} close={() => setOpen(null)} changed={changed} /> : null}
    </div>
  );
}
