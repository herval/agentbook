// Your settings, on your profile (#/people/<you>/settings): a menu on the left that jumps to each, and each in its own
// card of plain rows (SetRows.tsx): Threads, App, Appearance (the theme), Phones, Passkeys, Connected apps
// (Claude and ChatGPT), Post keys, Updates (agentbook on your machines), Signing out and Delete account. Vault, Connectors and Stats have their own pages. Agents
// are managed on the profile’s Agents tab.
import { Fragment, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import type { ReactNode } from "react";
import { getJSON, post } from "../../lib/api.ts";
import { agoText, cap, plural } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { go, passkeysHref, personHref, useRoute } from "../../lib/route.ts";
import { makePasskey, passkeysOff, sessionEnd, untilText } from "../../lib/passkeys.ts";
import { namesText } from "../../lib/passkey-ask.ts";
import { signOut } from "../../lib/session.ts";
import { getApp, setApp, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { Loaded } from "../../lib/hooks.ts";
import type { AuthInfo, ConnectedApps, MachineRow, Passkeys } from "../../lib/types.ts";

type Prefs = NonNullable<AuthInfo["prefs"]>;
type PrefKey = "auto_archive" | "private_terminals" | "agent_thread_titles";
import { Icon } from "../Icon.tsx";
import { ErrorBox } from "../ErrorBox.tsx";
import type { IconName } from "../Icon.tsx";
import { InstallSettingsBox } from "../InstallApp.tsx";
import { ThemeBox } from "../ThemePick.tsx";
import { machinesBehind } from "../machines/UpdateBanner.tsx";
import { setAlpha, updateCli, updateSays } from "../machines/cli-update.tsx";
import { day } from "../agents/words.ts";
import { copyText, useSessionKey } from "./signing.ts";
import { BrowsersBox } from "./Browsers.tsx";
import { ConnectedAppsBox } from "./ConnectedApps.tsx";
import { PhonesBox, ShellBox, signOutElsewhere } from "./Phones.tsx";
import type { Phones } from "./Phones.tsx";
import { PostKeysBox } from "./PostKeys.tsx";
import { SetAct, SetCard, SetDialog, SetRow, SetRows, SetSwitch } from "./SetRows.tsx";
import { inBrowser, onComputer, shell, thisDevice } from "../../lib/shell.ts";

// The cards with an address of their own (#/people/<you>/settings/passkeys).
const LINKED = ["phones", "passkeys", "connected-apps"];
// Keep the selected card while navigating from a direct link to one to the main Settings page.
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
// `label`: what it does, said in full where its own word alone doesn't ("Sign out everywhere else").
export function SureButton({ ask, className = "btn btn--sm", title, label, disabled = false, run, children }: { ask: string; className?: string; title?: string; label?: string; disabled?: boolean; run: () => unknown; children: ReactNode }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={className}
      type="button"
      title={title}
      aria-label={sure ? undefined : label}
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
  const route = useRoute();
  const username = useApp((s) => s.me?.username);
  // The one the address names, as a link to approve that one does (unsigned in lib/api.ts).
  const at = route.sub === "passkeys" ? route.open || null : null;
  const [open, setOpen] = useState<string | null>(at);
  useEffect(() => {
    if (at) setOpen(at);
  }, [at]);
  if (!k) return null;
  const off = passkeysOff();
  const machines = k.machines || [];
  const rows = k.passkeys || [];
  const shown = rows.find((key) => key.id === open) || null;
  const add = async () => {
    setBusy(true);
    try {
      const made = await makePasskey();
      if (made) await reload();
      // None of yours signed for the new one: Approve and Recover access are in its panel.
      if (made?.waiting) setOpen(made.id);
    } catch (err) {
      toast(err.message || "Couldn't reach agentbook.");
    } finally {
      setBusy(false);
    }
  };
  const state = (key: Key) =>
    key.removing ? "Removing" : key.waiting || machines.some((m) => needsApproval(m, key)) ? <span className="chip chip--sun">Needs approval</span> : machines.length ? `${machines.filter((m) => trusts(m, key)).length} of ${plural(machines.length, "machine")}` : `Added ${day(key.created)}`;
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
        {(k.pages || []).map((p) => (
          <SetRow key={p.url} name={`Passkeys on ${p.name}`} href={`${p.url}/${passkeysHref(username || "")}`} />
        ))}
      </SetRows>
      {off ? <p className="set-none">{off}</p> : rows.length ? null : <p className="set-none">No passkeys yet.</p>}
      <PasskeyDialog key={open} k={shown} keys={rows} machines={machines} off={!!off} reload={reload} onClose={() => setOpen(null)} />
    </SetCard>
  );
}

// What makes a machine take a passkey none of yours can approve: a command, run there.
function Recover({ on, command }: { on: string | null; command: string }) {
  return (
    <details className="set-more">
      <summary>Recover access</summary>
      <p>Run on {on || "the machine this page runs on"}, as the user who runs agentbook there:</p>
      <pre className="cmd">{command}</pre>
      <button className="btn btn--sm" type="button" onClick={() => void copyText(command)}>
        Copy
      </button>
    </details>
  );
}

// One passkey: each machine, whether it takes this key, and what makes it take one.
function PasskeyDialog({ k: key, keys, machines, off, reload, onClose }: { k: Key | null; keys: Key[]; machines: KeyMachine[]; off: boolean; reload: () => unknown; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [naming, setNaming] = useState(false);
  // A machine says what it trusts when it's next heard from: asked again while this is open and one hasn't.
  const waits = !!key && (!!key.removing || !!key.waiting || machines.some((m) => !trusts(m, key)));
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
  // Signed in with a passkey you have: here, and on your machines with the same signature.
  const signIn = () => update(async () => {
    const r = await post<Change>(`/api/passkeys/${encodeURIComponent(key.id)}/spread`, {});
    if (!r.ok) return r.data.error;
    return (r.data.pending || []).map((p) => `${p.machine}: ${p.reason}`).join(" ");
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
  // In agentbook's app only the app's own key signs, so a machine that doesn't take that key is approved in a browser.
  const app = shell();
  const own = app ? keys.find((k) => k.id === app.key) : null;
  const machine = (m: KeyMachine) => {
    const trusted = trusts(m, key);
    const asks = !trusted && !key.removing;
    const elsewhere = asks && m.keys.length > 0 && !!app && !(own && trusts(m, own));
    const by = keys.filter((k) => trusts(m, k)).map((k) => k.name || "Passkey");
    const recovery = asks && m.source && /^[a-zA-Z0-9_-]+$/.test(m.source) && /^[a-zA-Z0-9_-]{12}$/.test(key.fingerprint) ? `agentbook keys recover ${m.source} ${key.fingerprint}` : null;
    return (
      <SetRow
        key={m.name}
        name={m.name}
        end={
          elsewhere && m.online && onComputer() ? (
            <button className="btn btn--sm" type="button" onClick={() => inBrowser(passkeysHref(getApp().me?.username || "", key.id))}>
              Approve in browser
            </button>
          ) : asks && m.online && !off && !elsewhere ? (
            <button className="btn btn--sm" type="button" disabled={busy} onClick={() => void approve(m)}>
              {m.keys.length ? "Approve" : "Set up signing"}
            </button>
          ) : (
            `${trusted ? "Trusted" : key.removing ? "Removed" : "Not approved"}${m.online ? "" : ", offline"}`
          )
        }
        note={elsewhere && !onComputer() ? `Approve in a browser${by.length ? ` with ${by.join(" or ")}` : ""}.` : asks && by.length ? `Sign with ${by.join(" or ")}.` : null}
      >
        {recovery ? <Recover on={m.name} command={recovery} /> : null}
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
        {key.waiting ? (
          <SetRow
            name="This page"
            end={
              off ? (
                "Not approved"
              ) : (
                <button className="btn btn--sm" type="button" data-passkey-approve disabled={busy} onClick={() => void signIn()}>
                  Approve
                </button>
              )
            }
            note="Approve from a device with another of your passkeys."
          >
            {key.recover ? <Recover on={key.recover.machine} command={key.recover.command} /> : null}
          </SetRow>
        ) : (
          machines.map(machine)
        )}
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
const UPDATE_FRESH_MS = 10 * 60e3;
// Under a machine that one of agentbook's apps runs. `whose`: with other machines on the card, it says which it's for.
function AlphaSwitch({ m, whose }: { m: MachineRow; whose: boolean }) {
  const on = !!m.update?.alpha;
  // As you set it, until the machine says so too.
  const [want, setWant] = useState<boolean | null>(null);
  useEffect(() => setWant(null), [on]);
  const change = async (next: boolean) => {
    setWant(next);
    if (!(await setAlpha(m, next))) setWant(null);
  };
  return <SetSwitch name={whose ? `Alpha releases on ${m.name}` : "Alpha releases"} on={want ?? on} disabled={want !== null || !m.online} change={(next) => void change(next)} />;
}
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
    await updateCli(name);
    setBusy(null);
  };
  if (!all) return null;
  const behind = new Set(machinesBehind(machines).map((b) => b.name));
  const row = (m: MachineRow) => {
    const press = (label: string, className = behind.has(m.name) ? "btn btn--sm btn--sun" : "btn btn--sm") => (
      <button className={className} type="button" disabled={!!busy} onClick={() => void update(m.name)}>
        {busy === m.name ? "…" : label}
      </button>
    );
    const u = updateSays(m, press);
    // One that's off says so, whatever it last said of updates.
    const [end, note] = m.online ? [u.end, u.note] : [m.seen ? `Offline, seen ${agoText(m.seen)}` : "Offline", null];
    return (
      <Fragment key={m.name}>
        <SetRow name={m.name} sub={u.version} end={end} note={note}>
          {u.failed ? <ErrorBox className="err-box--compact" title={`Couldn't update to ${u.to}`} text={u.failed} actions={u.can ? press("Try again", "btn btn--sm btn--dark") : null} /> : null}
        </SetRow>
        {typeof m.update?.alpha === "boolean" ? <AlphaSwitch m={m} whose={machines.length > 1} /> : null}
      </Fragment>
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

// Signing out of this browser (and forgetting its passkey key), or everywhere else, which removes the phones and Macs
// with agentbook's app: a second press says yes to that.
function SignOutBox({ phones, reload }: { phones: Phones; reload: () => unknown }) {
  const others = (phones.data?.phones || []).filter((p) => !p.here);
  const elsewhere = async () => {
    await signOutElsewhere(others);
    await Promise.all([phones.reload(), reload()]);
  };
  const label = "Sign out everywhere else";
  const out = (run: () => Promise<void>, label: string) => (
    <button className="btn btn--sm" type="button" aria-label={label} onClick={() => void run()}>
      Sign out
    </button>
  );
  return (
    <SetCard id="signout" title="Signing out">
      <SetRows>
        <SetRow name={cap(thisDevice())} end={out(signOut, `Sign out of ${thisDevice()}`)} />
        <SetRow
          name="Everywhere else"
          note={others.length ? `Also removes ${namesText(others.map((p) => p.name))}.` : null}
          end={
            others.length ? (
              <SureButton ask={`${label}?`} label={label} run={elsewhere}>
                Sign out
              </SureButton>
            ) : (
              out(elsewhere, label)
            )
          }
        />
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

export function SettingsNav({ username, sub, keys, apps }: { username: string; sub?: string | null; keys: Passkeys | null; apps: ConnectedApps | null }) {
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
    ["app", "download", "App"],
    ["appearance", "status", "Appearance"],
    ["phones", "phone", "Phones"],
    ["browsers", "laptop", "Browsers"],
    ["passkeys", "key", "Passkeys", keys?.passkeys?.length],
    ...(apps?.able || apps?.apps.length ? [["connected-apps", "link", "Connected apps", apps.apps.length] as [string, IconName, string, number]] : []),
    ["postkeys", "spark", "Post keys"],
    ["vault", "lock", "Vault", vault.data?.keys?.length],
    ["connectors", "plug", "Connectors", (connectors || []).length],
    ["stats", "bars", "Stats"],
    ["updates", "sync", "Updates"],
    ["signout", "out", "Signing out"],
    ["delete", "x", "Delete account"],
  ];
  const base = personHref(username, "settings");
  const panel = (k: string) => k === "connectors" || k === "vault" || k === "stats";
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

export function SettingsCards({ keys, apps, reload }: { keys: Passkeys | null; apps: Loaded<ConnectedApps>; reload: () => unknown }) {
  const { sub, open } = useRoute();
  const phones: Phones = useLoad("/api/phones");
  // A direct link to a card and jumps back to another Settings card scroll after the cards have rendered.
  useEffect(() => {
    // Add phone is a dialog over the page as it is.
    const k = useSetNav.getState().jump || (LINKED.includes(sub) && !(sub === "phones" && open) ? sub : null);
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
        <PhonesBox phones={phones} reload={reload} />
      </div>
      <div>
        <BrowsersBox />
      </div>
      <div>
        <PasskeysBox keys={keys} reload={reload} />
      </div>
      <div>
        <ConnectedAppsBox apps={apps} />
      </div>
      <div>
        <PostKeysBox />
      </div>
      <div>
        <UpdatesBox />
      </div>
      <div>
        <SignOutBox phones={phones} reload={reload} />
      </div>
      <div>
        <DeleteBox />
      </div>
    </>
  );
}
