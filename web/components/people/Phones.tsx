// Your phones with agentbook's app, in Settings: each one, with Remove in its panel, and Add, which shows a QR code for the app to
// scan (server/api/phones.ts). The phone and this page then show the same number, and you say yes to it here, signed
// with your passkey: that puts its key on this page and on your machines. On a Mac, Add this Mac does the same for
// agentbook for Mac (mac/), with a link the Mac opens in place of the QR code.
import { useEffect, useRef, useState } from "react";
import { getJSON, post } from "../../lib/api.ts";
import { agoText, cap } from "../../lib/format.ts";
import type { Loaded } from "../../lib/hooks.ts";
import { isMobileSurface } from "../../lib/install.ts";
import { useInstall } from "../../lib/install-store.ts";
import { namesText } from "../../lib/passkey-ask.ts";
import { qrCode, qrPath } from "../../lib/qr.ts";
import { signOut } from "../../lib/session.ts";
import { hubsName, shell, tellShell, thisDevice } from "../../lib/shell.ts";
import { toast } from "../../lib/toast.ts";
import type { Passkeys } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { SetAct, SetCard, SetDialog, SetRow, SetRows } from "./SetRows.tsx";
import { SureButton } from "./Settings.tsx";

interface Phone {
  id: string;
  name: string;
  platform: string;
  seen: string | null;
  notifies: boolean;
  // Its passkey's id, and that key's fingerprint while the key is one of yours.
  key: string;
  fingerprint: string | null;
  here?: boolean;
}
type Pairing = { state: "waiting" | "added" | "over" } | { state: "asking"; name: string; platform: string; number: string };
// A Mac's browser, where agentbook for Mac opens agentbook:// links. Not an iPad, which says it's a Mac too.
const onMac = () => /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2;
type Change = { pending?: { machine: string; reason: string }[] };
// The machines that couldn't take a key off yet: " brick still trusts iPhone's key until back online."
const stillTrust = (r: Change, key: string) => {
  const left = (r.pending || []).map((x) => x.machine);
  return left.length ? ` ${namesText(left)} still ${left.length === 1 ? "trusts" : "trust"} ${key} until back online.` : "";
};
// Sign out everywhere else. The phones and Macs with agentbook's app (`others`) are off with it, and one signature takes
// their keys off this page and your machines.
type Gone = { name: string; key: string | null };
export async function signOutElsewhere(others: Phone[]) {
  const r = await post<{ phones?: Gone[] }>("/api/me/signout-everywhere");
  if (!r.ok) return;
  // An agentbook older than this page only signs them out: each is removed then, as Remove does.
  const remove = async (p: Phone): Promise<Gone> => {
    const x = await post<Gone>(`/api/phones/${encodeURIComponent(p.id)}/remove`);
    return { name: p.name, key: x.ok ? x.data.key : p.key };
  };
  const gone = (r.data.phones || (await Promise.all(others.map(remove)))).filter((p) => p.key);
  const names = namesText(gone.map((p) => p.name));
  const off = gone.length ? await post<Change>("/api/passkeys/remove", { ids: gone.map((p) => p.key) }) : null;
  toast(`Signed out everywhere else.${!off ? "" : off.ok ? stillTrust(off.data, `${names}'s ${gone.length === 1 ? "key" : "keys"}`) : ` Still to remove under Passkeys: ${names}.`}`);
}

export type Phones = Loaded<{ phones: Phone[] }>;
export function PhonesBox({ phones: { data, reload }, reload: reloadKeys }: { phones: Phones; reload: () => unknown }) {
  const [adding, setAdding] = useState<"phone" | "mac" | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const phones = data?.phones;
  if (!phones) return null;
  const removeKey = async (p: Phone) => {
    const k = await post<Change>(`/api/passkeys/${encodeURIComponent(p.key)}/remove`);
    if (k.ok) toast(`${p.name} removed.${stillTrust(k.data, `${p.name}'s key`)}`);
    return k.ok;
  };
  const remove = async (p: Phone) => {
    // The one in your hand: its key signs its own removal, and the phone goes with it. Signed out first, nothing here
    // could ask for that any more.
    if (p.here && p.fingerprint) return signOut(() => removeKey(p));
    const r = await post<{ key: string | null }>(`/api/phones/${encodeURIComponent(p.id)}/remove`);
    if (r.ok && r.data.key && !(await removeKey(p))) toast(`${p.name} is signed out. Remove the key under Passkeys.`);
    await Promise.all([reload(), reloadKeys()]);
  };
  const shown = phones.find((p) => p.id === open) || null;
  const used = (p: Phone) => (p.here ? cap(thisDevice()) : p.seen ? `Used ${agoText(p.seen)}` : "Signed out");
  const mac = !shell() && onMac();
  return (
    <SetCard
      id="phones"
      title={mac || phones.some((p) => p.platform === "macos") ? "Phones and Macs" : "Phones"}
      acts={
        shell() ? null : (
          <>
            {mac && (
              <SetAct data-mac-add onClick={() => setAdding("mac")}>
                Add this Mac
              </SetAct>
            )}
            <SetAct aria-label="Add phone" data-phone-add onClick={() => setAdding("phone")}>
              Add
            </SetAct>
          </>
        )
      }
    >
      {phones.length ? (
        <SetRows>
          {phones.map((p) => (
            <SetRow key={p.id} name={p.name} end={used(p)} open={() => setOpen(p.id)} />
          ))}
        </SetRows>
      ) : (
        <p className="set-none">No phones yet.</p>
      )}
      {shown ? (
        <SetDialog
          key={shown.id}
          title={shown.name}
          open
          onClose={() => setOpen(null)}
          acts={
            <SureButton className="btn set-red" ask={`Remove ${shown.name}?`} run={() => remove(shown)}>
              Remove
            </SureButton>
          }
        >
          <SetRows>
            <SetRow name="Used" end={shown.here ? cap(thisDevice()) : shown.seen ? agoText(shown.seen) : "Signed out"} />
            <SetRow name="Notifications" end={shown.notifies ? "On" : "Off"} />
          </SetRows>
        </SetDialog>
      ) : null}
      <AddPhone
        open={!!adding}
        mac={adding === "mac"}
        onClose={() => {
          setAdding(null);
          void reload();
          void reloadKeys();
        }}
      />
    </SetCard>
  );
}

function AddPhone({ open, mac, onClose }: { open: boolean; mac: boolean; onClose: () => void }) {
  const label = mac ? "Add this Mac" : "Add phone";
  return (
    <Dialog open={open} onClose={onClose} label={label} className="viewer modal modal--phone">
      <header className="viewer-h">
        <span className="viewer-t">
          <b>{label}</b>
        </span>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
      </header>
      <div className="modal-body">
        {open && <Pair key={String(mac)} mac={mac} done={onClose} />}
      </div>
    </Dialog>
  );
}

// A code, until a phone scans it (a new one as each runs out); then that phone, to say yes to. `mac`: a link for
// agentbook for Mac on this computer to open. `app`: started by agentbook for Mac in its sign-in sheet (AddMac), which
// collects the link itself with the secret this is the hash of.
export function Pair({ mac, app, done }: { mac: boolean; app?: string; done: () => void }) {
  const [code, setCode] = useState<{ id: string; link: string } | null>(null);
  const [at, setAt] = useState<Pairing>({ state: "waiting" });
  const [no, setNo] = useState<{ error: string; at?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const onPhone = isMobileSurface(useInstall((s) => s.surface));
  const alive = useRef(true);
  const fresh = async () => {
    const r = await post<{ id: string; link: string; at?: string }>("/api/phones/pair", { origin: location.origin, ...(mac ? { mac: true } : {}), ...(app ? { app } : {}) }, { quiet: true });
    if (!alive.current) return;
    setAt({ state: "waiting" });
    if (r.ok) setCode({ id: r.data.id, link: r.data.link });
    else setNo({ error: r.data.error, at: r.data.at });
  };
  useEffect(() => {
    alive.current = true;
    void fresh();
    return () => void (alive.current = false);
  }, []);
  useEffect(() => {
    if (!code || busy) return;
    const t = setInterval(async () => {
      const r = await getJSON<Pairing>(`/api/phones/pair/${code.id}`).catch(() => null);
      if (!r || !alive.current) return;
      if (r.state === "over") return void fresh();
      setAt((was) => (JSON.stringify(was) === JSON.stringify(r) ? was : r));
    }, 1000);
    return () => clearInterval(t);
  }, [code, busy]);

  const add = async () => {
    if (at.state !== "asking") return;
    setBusy(true);
    const r = await post<{ key: string } & Change>(`/api/phones/pair/${code.id}/approve`);
    if (!r.ok) {
      setBusy(false);
      // Not signed: the phone still waits for your yes.
      return r.data.passkey ? undefined : void fresh();
    }
    const left = [...(r.data.pending || []).map((p) => p.machine), ...(await handOver())];
    toast(left.length ? `${at.name} added. Approve ${at.name} for ${namesText(left)} under Passkeys.` : `${at.name} added.`);
    done();
  };

  if (no)
    return (
      <section className="modal-sec">
        <p>{no.error}</p>
        {no.at && (
          <a className="btn btn--dark" href={`${no.at}/${location.hash}`}>
            Open {new URL(no.at).host}
          </a>
        )}
      </section>
    );
  if (at.state === "asking") {
    const app = at.platform === "macos" ? "agentbook for Mac" : "the phone";
    return (
      <section className="modal-sec phone-ask" data-phone-ask>
        <b>{at.name}</b>
        <p className="phone-num">{at.number.replace(/(...)(...)/, "$1 $2")}</p>
        <p>
          Add only if {app} shows this number. {app === "the phone" ? "The phone" : "The Mac app"} can then read and steer every thread.
        </p>
        <button className="btn btn--dark" type="button" data-phone-yes disabled={busy} onClick={() => void add()}>
          Add
        </button>
      </section>
    );
  }
  if (!code || app) return <section className="modal-sec phone-ask" />;
  return (
    <section className="modal-sec phone-ask">
      {mac ? (
        <a className="btn btn--dark" href={code.link} data-mac-open>
          Open agentbook for Mac
        </a>
      ) : onPhone ? (
        <a className="btn btn--dark" href={code.link}>
          Open the agentbook app
        </a>
      ) : (
        <QR text={code.link} />
      )}
    </section>
  );
}
function QR({ text }: { text: string }) {
  const { path, size } = qrPath(qrCode(text));
  return (
    <svg className="phone-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code for the agentbook app" data-link={text} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
// Your passkeys, the phone's with them, handed to each machine that keeps none yet. -> the ones that didn't take them.
async function handOver(): Promise<string[]> {
  const machines = (await getJSON<Passkeys>("/api/passkeys"))?.machines || [];
  const left: string[] = [];
  for (const m of machines.filter((x) => !x.keys.length)) {
    const r = await post<{ signs?: boolean }>(`/api/machines/${encodeURIComponent(m.name)}/signing`, { on: true, origin: location.origin, rp_id: location.hostname }, { quiet: true });
    if (!r.ok || !r.data.signs) left.push(m.name);
  }
  return left;
}

// In the app, in place of how to install this page: the app's own screens.
export function ShellBox() {
  return (
    <SetCard id="app" title="App">
      <SetRows>
        <SetRow name={hubsName()} open={() => tellShell("hubs", {})} />
        <SetRow name="Notifications" open={() => tellShell("notifications", {})} />
      </SetRows>
    </SetCard>
  );
}
