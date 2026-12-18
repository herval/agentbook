// Your settings, on your profile (#/people/<you>/settings): a menu on the left that jumps to each, and each in its own
// card of plain rows (SetRows.tsx): Threads, App, Appearance (the theme), Phones, Passkeys, Post keys, Updates (agentbook
// on your machines), Signing out and Delete account. Pipelines, Vault and Connectors have their own pages. Agents
// are managed on the profile’s Agents tab.
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import type { ReactNode } from "react";
import { getJSON, post } from "../../lib/api.ts";
import { agoText, plural } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { go, personHref, useRoute } from "../../lib/route.ts";
import { makePasskey, passkeysOff, sessionEnd, untilText } from "../../lib/passkeys.ts";
import { signedOut } from "../../lib/session.ts";
import { getApp, setApp, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { AuthInfo, MachineRow, Passkeys } from "../../lib/types.ts";

type Prefs = NonNullable<AuthInfo["prefs"]>;
type PrefKey = "auto_archive" | "private_terminals" | "agent_thread_titles";
import { Icon } from "../Icon.tsx";
import { ErrorBox } from "../ErrorBox.tsx";
import type { IconName } from "../Icon.tsx";
import { InstallSettingsBox } from "../InstallApp.tsx";
import { ThemeBox } from "../ThemePick.tsx";
import { machinesBehind } from "../machines/UpdateBanner.tsx";
import { day } from "../agents/words.ts";
import { copyText, useSessionKey } from "./signing.ts";
import { PhonesBox, ShellBox } from "./Phones.tsx";
import { PostKeysBox } from "./PostKeys.tsx";
import { SetAct, SetCard, SetDialog, SetRow, SetRows, SetSwitch } from "./SetRows.tsx";
import { shell } from "../../lib/shell.ts";

// Keep the selected card while navigating from a direct Passkeys link to the main Settings page.
const useSetNav = create<{ on: string | null; jump: string | null }>(() => ({ on: null, jump: null }));

// A field with its label (the old page's `field`).
export function Field({ name, label, type = "text", ref, ...rest }: { name: string; label: ReactNode; type?: string; ref?: React.Ref<HTMLInputElement> } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="field">
      <span>{label}</span>
      <input ref={ref} name={name} type={type} {...rest} />
    </label>
  );
}
// A button that asks once more before it does what it does: the first press says what it'll do ("Remove it?").
export function SureButton({ ask, className = "btn btn--sm", title, disabled = false, run, children }: { ask: string; className?: string; title?: string; disabled?: boolean; run: () => unknown; children: ReactNode }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={className}
      type="button"
      title={title}
      disabled={busy || disabled}
      onClick={async () => {
        if (!sure) return setSure(true);
        setBusy(true);
        await run();
        setBusy(false);
      }}
    >
      {sure ? ask : children}
    </button>
  );
}

const THREAD_PREFS: [PrefKey, string][] = [
  // Threads done already when it's turned on stay (server/api/archive.ts).
  ["auto_archive", "Archive merged threads"],
  // Private terminals, as agentbook-cli and the docs call it: what you start outside agentbook isn't sent here at all.
  ["private_terminals", "Hide terminal threads"],
  ["agent_thread_titles", "Agents rename threads"],
];
function PrefSwitch({ k, name }: { k: PrefKey; name: string }) {
  const on = useApp((s) => !!s.auth.prefs?.[k]);
  // As you set it, until the server has it.
  const [want, setWant] = useState<boolean | null>(null);
  const change = async (next: boolean) => {
    setWant(next);
    const user = getApp().me?.id;
    const r = await post<{ prefs: Prefs }>("/api/me/prefs", { [k]: next });
    if (r.ok && getApp().me?.id === user) setApp((s) => ({ auth: { ...s.auth, prefs: { ...s.auth.prefs, [k]: r.data.prefs[k] } } }));
    setWant(null);
  };
  return <SetSwitch name={name} on={want ?? on} disabled={want !== null} change={(next) => void change(next)} />;
}
function ThreadPrefsBox() {
  return (
    <SetCard id="threads" title="Threads">
      <SetRows>
        {THREAD_PREFS.map(([k, name]) => (
          <PrefSwitch key={k} k={k} name={name} />
        ))}
      </SetRows>
    </SetCard>
  );
}

// Your passkeys, and the machines that take what can run something only when one signs it.
type Key = Passkeys["passkeys"][number];
type KeyMachine = NonNullable<Passkeys["machines"]>[number];
const trusts = (m: KeyMachine, key: Key) => m.keys.includes(key.fingerprint);
// A machine that's on, signs already, and doesn't take this key until you approve it there.
const needsApproval = (m: KeyMachine, key: Key) => m.online && m.keys.length > 0 && !key.removing && !trusts(m, key);

function PasskeysBox({ keys: k, reload }: { keys: Passkeys | null; reload: () => unknown }) {
  const [held, endHeld] = useSessionKey();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  if (!k) return null;
  const off = passkeysOff();
  const machines = k.machines || [];
  const rows = k.passkeys || [];
  const shown = rows.find((key) => key.id === open) || null;
  const add = async () => {
    setBusy(true);
    try {
      if (await makePasskey()) await reload();
    } catch (err) {
      toast(err.message || "Couldn't reach agentbook.");
    } finally {
      setBusy(false);
    }
  };
  const state = (key: Key) =>
    key.removing ? "Removing" : machines.some((m) => needsApproval(m, key)) ? <span className="chip chip--sun">Needs approval</span> : machines.length ? `${machines.filter((m) => trusts(m, key)).length} of ${plural(machines.length, "machine")}` : `Added ${day(key.created)}`;
  return (
    <SetCard
      id="passkeys"
      title="Passkeys"
      acts={
        off || shell() ? null : (
          <SetAct aria-label="Add passkey" disabled={busy} onClick={() => void add()}>
            Add
          </SetAct>
        )
      }
    >
      <SetRows>
        {rows.map((key) => (
          <SetRow key={key.id} name={key.name || "Passkey"} end={state(key)} open={() => setOpen(key.id)} />
        ))}
        {held && machines.length > 0 && !off ? (
          <SetRow
            name="This browser"
            // One Face ID for a while: this browser's key, while it holds (signCommand).
            sub={`Signs until ${untilText(held.envelope.expires)}`}
            end={
              <button
                className="btn btn--sm"
                type="button"
                onClick={async () => {
                  await sessionEnd();
                  endHeld();
                }}
              >
                Ask again
              </button>
            }
          />
        ) : null}
      </SetRows>
      {off ? <p className="set-none">{off}</p> : rows.length ? null : <p className="set-none">No passkeys yet.</p>}
      <PasskeyDialog key={open} k={shown} machines={machines} off={!!off} reload={reload} onClose={() => setOpen(null)} />
    </SetCard>
  );
}

// One passkey: each machine, whether it takes this key, and what makes it take one.
function PasskeyDialog({ k: key, machines, off, reload, onClose }: { k: Key | null; machines: KeyMachine[]; off: boolean; reload: () => unknown; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [naming, setNaming] = useState(false);
  // A machine says what it trusts when it's next heard from: asked again while this is open and one hasn't.
  const waits = !!key && (!!key.removing || machines.some((m) => !trusts(m, key)));
  const again = useRef(reload);
  again.current = reload;
  useEffect(() => {
    if (!waits) return;
    const t = setInterval(() => void again.current(), 3000);
    return () => clearInterval(t);
  }, [waits]);
  if (!key) return null;

  const update = async (action: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      setNotice(await action());
      await reload();
    } catch (err) {
      setNotice(err.message || "Couldn't reach agentbook.");
    } finally {
      setBusy(false);
    }
  };
  type Change = { removed?: boolean; sent?: string[]; pending?: { machine: string; reason: string }[] };
  const remove = () => update(async () => {
    const r = await post<Change>(`/api/passkeys/${encodeURIComponent(key.id)}/remove`, {});
    if (!r.ok) return r.data.error;
    if (r.data.removed) return toast(`${key.name || "Passkey"} removed.`), "";
    return (r.data.pending || []).map((p) => `${p.machine}: ${p.reason}`).join(" ");
  });
  const approve = (m: KeyMachine) => update(async () => {
    if (!m.keys.length) {
      const r = await post(`/api/machines/${encodeURIComponent(m.name)}/signing`, { on: true, origin: location.origin, rp_id: location.hostname });
      return r.ok ? "" : r.data.error;
    }
    const r = await post<Change>(`/api/passkeys/${encodeURIComponent(key.id)}/spread`, { machine: m.name });
    if (!r.ok) return r.data.error;
    return r.data.sent?.includes(m.name) ? "" : r.data.pending?.[0]?.reason || `${m.name} hasn't answered yet.`;
  });
  const rename = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = new FormData(e.currentTarget).get("name");
    void update(async () => {
      const r = await post(`/api/passkeys/${encodeURIComponent(key.id)}/rename`, { name });
      if (!r.ok) return r.data.error;
      setNaming(false);
      return "";
    });
  };
  const machine = (m: KeyMachine) => {
    const trusted = trusts(m, key);
    const asks = !trusted && !key.removing;
    const recovery = asks && m.source && /^[a-zA-Z0-9_-]+$/.test(m.source) && /^[a-zA-Z0-9_-]{12}$/.test(key.fingerprint) ? `agentbook keys recover ${m.source} ${key.fingerprint}` : null;
    return (
      <SetRow
        key={m.name}
        name={m.name}
        end={
          asks && m.online && !off ? (
            <button className="btn btn--sm" type="button" disabled={busy} onClick={() => void approve(m)}>
              {m.keys.length ? "Approve" : "Set up signing"}
            </button>
          ) : (
            `${trusted ? "Trusted" : key.removing ? "Removed" : "Not approved"}${m.online ? "" : ", offline"}`
          )
        }
        note={asks && m.keys.length > 0 ? `Approve from a device with a passkey ${m.name} trusts.` : null}
      >
        {recovery ? (
          <details className="set-more">
            <summary>Recover access</summary>
            <p>Run on {m.name}, as the user who runs agentbook there:</p>
            <pre className="cmd">{recovery}</pre>
            <button className="btn btn--sm" type="button" onClick={() => void copyText(recovery)}>
              Copy
            </button>
          </details>
        ) : null}
      </SetRow>
    );
  };
  return (
    <SetDialog
      title={key.name || "Passkey"}
      open
      onClose={onClose}
      acts={
        <>
          <button className="btn" type="button" disabled={busy || naming} onClick={() => setNaming(true)}>
            Rename
          </button>
          <SureButton className="btn set-red" ask={`Remove ${key.name || "passkey"}?`} disabled={busy} run={remove}>
            {key.removing ? "Retry removal" : "Remove"}
          </SureButton>
        </>
      }
    >
      {naming ? (
        <form className="set-form" onSubmit={rename}>
          <input autoFocus name="name" aria-label="Passkey name" maxLength={80} required defaultValue={key.name} />
          <button className="btn btn--dark" type="submit" disabled={busy}>
            Save
          </button>
        </form>
      ) : null}
      <SetRows>
        <SetRow name="Added" end={day(key.created)} />
        <SetRow name="Fingerprint" end={<code>{key.fingerprint}</code>} />
        {machines.map(machine)}
      </SetRows>
      {notice ? (
        <p className="set-none" role="status">
          {notice}
        </p>
      ) : null}
    </SetDialog>
  );
}

// The agentbook each machine of yours runs, and Update where a newer one is out. A machine asks the repo it was
// installed from what main has (plugin/cli/update.ts): opening this card has each one that's on ask again, if it
// last did over 10 minutes ago, and Check asks now. Update is signed like any command that runs something there.
// One that follows main (`agentbook-cli update main` there) is told apart by commit, as main's commits share versions.
const UPDATE_FRESH_MS = 10 * 60e3;
const mainOf = (u?: { track?: string } | null) => u?.track === "main";
// Why one isn't updated from here, as its agentbook-cli says it ("it runs from a folder someone develops in").
const whyNot = (why?: string) => (why ? `${why.replace(/^it(?:'s)? /, "").replace(/^./, (c) => c.toUpperCase())}.` : null);
// What an update takes a machine to: a version, or main's commit.
const updateTo = (u: NonNullable<MachineRow["update"]>) => (mainOf(u) && u.head ? `main's ${u.head.slice(0, 7)}` : u.to || "");
function UpdatesBox() {
  const all = useApp((s) => s.data?.machines);
  const machines = (all || []).filter((m) => m.mine).sort((a, b) => Number(!!b.here) - Number(!!a.here) || a.name.localeCompare(b.name));
  const [busy, setBusy] = useState<string | null>(null);
  const on = machines.filter((m) => m.online && m.update && m.update.mode !== "none").map((m) => m.name).join("\n");
  useEffect(() => {
    for (const name of on.split("\n").filter(Boolean)) void getJSON(`/api/machines/${encodeURIComponent(name)}/update?within=${UPDATE_FRESH_MS}`);
  }, [on]);
  // Every machine that's on, asked at once what's out for it.
  const check = async () => {
    setBusy("*");
    const names = on.split("\n").filter(Boolean);
    const said = await Promise.all(
      names.map(async (name) => {
        const r = await fetch(`/api/machines/${encodeURIComponent(name)}/update?within=0`).catch(() => null);
        const d = await r?.json().catch(() => null);
        return { name, behind: d?.update?.state === "behind", error: r?.ok ? d?.update?.checked?.error : d?.error || "agentbook didn't answer" };
      }),
    );
    setBusy(null);
    const failed = said.find((x) => x.error);
    const behind = said.filter((x) => x.behind);
    toast(failed ? `Couldn't check ${failed.name}: ${failed.error}` : behind.length ? `Update ready for ${behind.map((x) => x.name).join(", ")}.` : names.length === 1 ? `${names[0]} is up to date.` : `${names.length} machines are up to date.`);
  };
  const update = async (name: string) => {
    setBusy(name);
    const r = await post<{ started?: boolean }>(`/api/machines/${encodeURIComponent(name)}/update`, {});
    setBusy(null);
    if (r.ok) toast(r.data.started === false ? `${name} is up to date already.` : `${name} is updating, and back in a moment.`);
  };
  if (!all) return null;
  const behind = new Set(machinesBehind(machines).map((b) => b.name));
  const row = (m: MachineRow) => {
    const u = m.update;
    const main = mainOf(u);
    const to = u ? updateTo(u) : "";
    const press = (label: string, className = "btn btn--sm") => (
      <button className={className} type="button" disabled={!!busy} onClick={() => void update(m.name)}>
        {busy === m.name ? "…" : label}
      </button>
    );
    // Update only where one is taken from here.
    const can = !!m.online && (u?.mode === "auto" || u?.mode === "ask");
    let end: ReactNode = null;
    let note: ReactNode = null;
    let under: ReactNode = null;
    if (!m.cli || !u) note = `Too old to update from here: update on ${m.name} (docs/install.md).`;
    else if (u.state === "updating") end = `Updating to ${to}`;
    else if (u.mode === "none") [end, note] = ["Not updated from here", whyNot(u.why)];
    else if (u.state === "failed")
      under = <ErrorBox className="err-box--compact" title={`Couldn't update to ${to}`} text={u.error || `${m.name} gave no reason.`} actions={can ? press("Try again", "btn btn--sm btn--dark") : null} />;
    else if (u.state === "behind" && u.mode === "off") {
      end = `${to} is out`;
      note = (
        <>
          Updates are off. To turn updates on, run <code>agentbook-cli update auto</code> on {m.name}.
        </>
      );
    } else if (u.state === "behind") end = can ? press(`Update to ${to}`, behind.has(m.name) ? "btn btn--sm btn--sun" : "btn btn--sm") : null;
    else {
      end = u.mode === "off" ? "Up to date, updates off" : "Up to date";
      if (u.checked?.error) note = `Couldn't check ${agoText(u.checked.at)}: ${u.checked.error}`;
    }
    // One that's off says so, whatever it last said of updates.
    if (!m.online) [end, note] = [m.seen ? `Offline, seen ${agoText(m.seen)}` : "Offline", null];
    return (
      <SetRow
        key={m.name}
        name={m.name}
        sub={
          m.cli ? (
            <code>
              {m.cli.replace(/^v/, "")}
              {main && u?.commit ? ` · main ${u.commit.slice(0, 7)}` : ""}
            </code>
          ) : null
        }
        end={end}
        note={note}
      >
        {under}
      </SetRow>
    );
  };
  return (
    <SetCard
      id="updates"
      title="Updates"
      acts={
        on ? (
          <SetAct icon="sync" disabled={!!busy} onClick={() => void check()}>
            {busy === "*" ? "Checking…" : "Check now"}
          </SetAct>
        ) : null
      }
    >
      {machines.length ? <SetRows>{machines.map(row)}</SetRows> : <p className="set-none">No machines yet.</p>}
    </SetCard>
  );
}

// Signing out of this browser (and forgetting its passkey key), or of every other one.
function SignOutBox() {
  const here = async () => {
    await post("/api/auth/logout", {});
    await sessionEnd();
    signedOut();
  };
  const elsewhere = async () => {
    const r = await post("/api/me/signout-everywhere", {});
    if (r.ok) toast("Signed out everywhere else.");
  };
  const out = (run: () => Promise<void>, label: string) => (
    <button className="btn btn--sm" type="button" aria-label={label} onClick={() => void run()}>
      Sign out
    </button>
  );
  return (
    <SetCard id="signout" title="Signing out">
      <SetRows>
        <SetRow name="This browser" end={out(here, "Sign out of this browser")} />
        <SetRow name="Everywhere else" end={out(elsewhere, "Sign out everywhere else")} />
      </SetRows>
    </SetCard>
  );
}

// Deleting your account: agentbook logout on this machine takes it off the account and deletes what agentbook keeps
// on it, and the relay's page deletes the account, with all its machines.
function DeleteBox() {
  const relay = useApp((s) => s.auth.relay?.url || null);
  const machines = useApp((s) => s.data?.machines)?.filter((m) => m.mine) || [];
  const here = machines.find((m) => m.here)?.name || "this machine";
  return (
    <SetCard id="delete" title="Delete account" acts={<a href="/privacy">What's kept</a>}>
      <SetRows>
        <SetRow
          name="This machine"
          sub={<code>agentbook logout</code>}
          note={`Deletes everything agentbook keeps on ${here}.`}
          end={
            <button className="btn btn--sm" type="button" aria-label="Copy agentbook logout" onClick={() => void copyText("agentbook logout")}>
              Copy
            </button>
          }
        />
        {relay ? (
          <SetRow
            name="Account"
            note={machines.length ? `Also removes ${plural(machines.length, "machine")}.` : null}
            end={
              <a className="btn btn--sm set-red" href={relay} target="_blank" rel="noopener noreferrer" aria-label={`Delete account on ${new URL(relay).host}`}>
                Delete
              </a>
            }
          />
        ) : null}
      </SetRows>
    </SetCard>
  );
}

export function SettingsNav({ username, sub, keys }: { username: string; sub?: string | null; keys: Passkeys | null }) {
  const connectors = useApp((s) => s.data?.connectors);
  // Vault's count: its keys, once more as Settings opens (Vault.tsx).
  const vault = useLoad<{ keys?: unknown[] }>("/api/vault", sub);
  const on = useSetNav((s) => s.on);
  const behind = useApp((s) => machinesBehind(s.data?.machines).length > 0);
  const at = sub || on;
  // Where the menu is a strip (a phone), the one you're at is in view, without moving the page.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const a = nav.current?.querySelector<HTMLElement>("a.is-on");
    if (a) nav.current.scrollLeft += a.getBoundingClientRect().left - nav.current.getBoundingClientRect().left - (nav.current.clientWidth - a.offsetWidth) / 2;
  }, [at]);
  const sections: [string, IconName, string, number?][] = [
    ["threads", "archive", "Threads"],
    ["pipelines", "branch", "Pipelines"],
    ["app", "download", "App"],
    ["appearance", "status", "Appearance"],
    ["phones", "phone", "Phones"],
    ["passkeys", "key", "Passkeys", keys?.passkeys?.length],
    ["postkeys", "spark", "Post keys"],
    ["vault", "lock", "Vault", vault.data?.keys?.length],
    ["connectors", "plug", "Connectors", (connectors || []).length],
    ["updates", "sync", "Updates"],
    ["signout", "out", "Signing out"],
    ["delete", "x", "Delete account"],
  ];
  const base = personHref(username, "settings");
  const panel = (k: string) => ["pipelines", "connectors", "vault"].includes(k);
  const jump = (e: React.MouseEvent, k: string) => {
    e.preventDefault();
    if (panel(k)) {
      useSetNav.setState({ jump: null });
      return go(`${base}/${k}`);
    }
    if (sub) {
      useSetNav.setState({ jump: k, on: k });
      return go(base);
    }
    useSetNav.setState({ on: k });
    document.getElementById(`set-${k}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <div>
      <nav className="card set-nav" aria-label="Settings" ref={nav}>
        {sections.map(([k, ic, label, n]) => (
          <a key={k} className={at === k ? "is-on" : ""} aria-current={at === k ? "page" : undefined} href={panel(k) ? `${base}/${k}` : base} onClick={(e) => jump(e, k)}>
            <Icon name={ic} />
            {label}
            {k === "updates" && behind ? <i className="set-dot" role="img" aria-label="Update ready" /> : n ? <span className="n">{n}</span> : null}
          </a>
        ))}
      </nav>
    </div>
  );
}

export function SettingsCards({ keys, reload }: { keys: Passkeys | null; reload: () => unknown }) {
  const sub = useRoute().sub;
  // The direct Passkeys link and jumps back to another Settings card scroll after the cards have rendered.
  useEffect(() => {
    const k = useSetNav.getState().jump || (sub === "passkeys" ? "passkeys" : null);
    if (!k) return;
    useSetNav.setState({ jump: null });
    requestAnimationFrame(() => document.getElementById(`set-${k}`)?.scrollIntoView({ block: "start" }));
  }, [sub]);
  return (
    <>
      <div>
        <ThreadPrefsBox />
      </div>
      <div>
        {shell() ? <ShellBox /> : <InstallSettingsBox />}
      </div>
      <div>
        <ThemeBox />
      </div>
      <div>
        <PhonesBox reload={reload} />
      </div>
      <div>
        <PasskeysBox keys={keys} reload={reload} />
      </div>
      <div>
        <PostKeysBox />
      </div>
      <div>
        <UpdatesBox />
      </div>
      <div>
        <SignOutBox />
      </div>
      <div>
        <DeleteBox />
      </div>
    </>
  );
}
