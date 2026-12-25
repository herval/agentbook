// Your phones, in Settings. Add opens this page's address for phones where there's none yet, on your tailnet
// (plugin/cli/page-address.ts), and shows a QR code of the address, for the phone's own browser: Address has it from then
// on, with Turn off.
// With agentbook's app on the phone, the app scans a code of its own (server/api/phones.ts). The phone and this page then
// show the same number, and you say yes to it here, signed with your passkey: that puts its key on this page and on your
// machines. Each of these is a row, with Remove in its panel. On a Mac, Add this Mac does the same for agentbook for Mac
// (mac/), with a link the Mac opens in place of the QR code. The app on a PC (desktop/) starts that itself (AddMac.tsx).
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { PhoneAddress } from "../../../plugin/shared/page-address.ts";
import { getJSON, post } from "../../lib/api.ts";
import { agoText, cap } from "../../lib/format.ts";
import type { Loaded } from "../../lib/hooks.ts";
import { isMobileSurface } from "../../lib/install.ts";
import { useInstall } from "../../lib/install-store.ts";
import { namesText } from "../../lib/passkey-ask.ts";
import { qrCode, qrPath } from "../../lib/qr.ts";
import { go, personHref, useRoute } from "../../lib/route.ts";
import { signOut } from "../../lib/session.ts";
import { hubsName, isComputer, onComputer, shell, tellShell, thisDevice } from "../../lib/shell.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { Passkeys } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";
import { ErrorBox } from "../ErrorBox.tsx";
import { Icon } from "../Icon.tsx";
import { SetAct, SetCard, SetDialog, SetRow, SetRows } from "./SetRows.tsx";
import { SureButton } from "./Settings.tsx";
import { copyText } from "./signing.ts";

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

// `address`: none from an agentbook older than this page.
export type Phones = Loaded<{ phones: Phone[]; address?: PhoneAddress }>;
export function PhonesBox({ phones: got, reload: reloadKeys }: { phones: Phones; reload: () => unknown }) {
  const { data, reload } = got;
  const [addMac, setAddMac] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  // Add phone is in the page's address: agentbook for Mac can load the page at another of its addresses while it's open
  // (move in mac/App/Sources/Model.swift), and the dialog is open there too.
  const route = useRoute();
  const username = useApp((s) => s.me?.username);
  const here = personHref(username, "settings/phones");
  const phones = data?.phones;
  if (!phones) return null;
  const { address } = data;
  const adding = addMac ? "mac" : route.sub === "phones" && route.open === "add" ? "phone" : null;
  const turnOff = async () => {
    const r = await post<{ address: PhoneAddress }>("/api/phones/address", { on: false }).catch(() => null);
    // At that address, this page can go before the answer comes.
    if (!r && location.origin !== address.at) return toast("Couldn't reach agentbook. Try again.");
    if (r && !r.ok) return;
    if (r?.data.address.error) return toast(r.data.address.error);
    toast("Address turned off.");
    setOpen(null);
    void reload();
  };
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
      title={phones.some((p) => p.platform === "windows" || p.platform === "linux") ? "Phones and computers" : mac || phones.some((p) => p.platform === "macos") ? "Phones and Macs" : "Phones"}
      acts={
        shell() && !(onComputer() && address) ? null : (
          <>
            {mac && (
              <SetAct data-mac-add onClick={() => setAddMac(true)}>
                Add this Mac
              </SetAct>
            )}
            <SetAct aria-label="Add phone" data-phone-add onClick={() => go(`${here}?open=add`)}>
              Add
            </SetAct>
          </>
        )
      }
    >
      {phones.length || address?.ours ? (
        <SetRows>
          {phones.map((p) => (
            <SetRow key={p.id} name={p.name} end={used(p)} open={() => setOpen(p.id)} />
          ))}
          {address?.ours ? <SetRow name="Address" end={new URL(address.at).host} open={() => setOpen("address")} /> : null}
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
      {open === "address" && address?.ours ? (
        <SetDialog
          title="Address"
          open
          onClose={() => setOpen(null)}
          acts={
            <SureButton className="btn set-red" ask="Turn off for every phone?" run={turnOff}>
              Turn off
            </SureButton>
          }
        >
          <AddressRow at={address.at} />
        </SetDialog>
      ) : null}
      <AddPhone
        got={got}
        open={!!adding}
        mac={adding === "mac"}
        onClose={() => {
          if (addMac) setAddMac(false);
          // Back is the screen before, not this dialog again.
          else location.replace(here);
          void reload();
          void reloadKeys();
        }}
      />
    </SetCard>
  );
}
function AddressRow({ at }: { at: string }) {
  return (
    <SetRows>
      <SetRow
        mono
        name={new URL(at).host}
        end={
          <button className="btn btn--sm" type="button" aria-label="Copy address" onClick={() => void copyText(at, "Copied.")}>
            Copy
          </button>
        }
      />
    </SetRows>
  );
}

function AddPhone({ got, open, mac, onClose }: { got: Phones; open: boolean; mac: boolean; onClose: () => void }) {
  const label = mac ? "Add this Mac" : "Add phone";
  const onPhone = isMobileSurface(useInstall((s) => s.surface));
  const address = got.data.address;
  // One that has no address for phones, and can't open one, says so as a code is asked for.
  const scans = !mac && !onPhone && !!address && (!!address.at || address.can);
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
        {open && (scans ? <Scan got={got} done={onClose} /> : <Pair key={String(mac)} mac={mac} done={onClose} />)}
      </div>
    </Dialog>
  );
}

// The address for phones, opened first where there's none, as a code for the phone's camera. A phone with agentbook's app
// scans the app's code instead, which comes first for someone with such a phone already.
function Scan({ got, done }: { got: Phones; done: () => void }) {
  const { data, set, reload } = got;
  const { at, can, opening, error, link } = data.address;
  const [app, setApp] = useState(() => data.phones.some((p) => !isComputer(p.platform)));
  const [asked, setAsked] = useState(!can);
  const openIt = useCallback(async () => {
    const r = await post<{ address: PhoneAddress }>("/api/phones/address", { on: true }, { quiet: true }).catch(() => null);
    if (r?.ok) set((d) => d && { ...d, address: r.data.address });
    setAsked(true);
  }, [set]);
  useEffect(() => {
    if (can) void openIt();
  }, [can, openIt]);
  useEffect(() => {
    if (!opening) return;
    const t = setInterval(() => void reload(), 700);
    return () => clearInterval(t);
  }, [opening, reload]);
  const stuck = asked && !opening && !!error;
  // Put right in Tailscale meanwhile: it goes on as you come back to this page.
  useEffect(() => {
    if (!stuck) return;
    const again = () => void openIt();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [stuck, openIt]);

  if (stuck)
    return (
      <section className="modal-sec">
        <ErrorBox
          className="err-box--compact"
          title="No address for phones"
          text={error}
          actions={
            link ? (
              <a className="btn btn--sm btn--dark" href={link} target="_blank" rel="noopener noreferrer">
                {link.endsWith("/download") ? "Get Tailscale" : "Open Tailscale"}
              </a>
            ) : (
              <button className="btn btn--sm btn--dark" type="button" onClick={() => void openIt()}>
                Try again
              </button>
            )
          }
        />
      </section>
    );
  if (!at)
    return (
      <section className="modal-sec phone-ask" aria-live="polite">
        <p>Opening an address for phones. Up to a minute.</p>
      </section>
    );
  const other = (
    <button className="btn btn--sm" type="button" onClick={() => setApp(!app)}>
      {app ? "Use the browser" : "Use the iPhone app"}
    </button>
  );
  if (app) return <Pair mac={false} done={done} other={other} />;
  return (
    <section className="modal-sec phone-ask">
      <QR text={`${at}/`} label="QR code of the address" />
      {new URL(at).hostname.endsWith(".ts.net") && <p>On the phone, turn on Tailscale with the same account, then scan.</p>}
      <AddressRow at={at} />
      {other}
    </section>
  );
}

// A code, until a phone scans it (a new one as each runs out); then that phone, to say yes to. `mac`: a link for the app
// on this computer to open. `app`: started by that app, for its own sign-in (AddMac.tsx), which collects the link itself
// with the secret this is the hash of. `other`: what goes under the code.
export function Pair({ mac, app, done, other }: { mac: boolean; app?: string; done: () => void; other?: ReactNode }) {
  const [code, setCode] = useState<{ id: string; link: string; origin?: string } | null>(null);
  const [at, setAt] = useState<Pairing>({ state: "waiting" });
  const [no, setNo] = useState<{ error: string; at?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const onPhone = isMobileSurface(useInstall((s) => s.surface));
  const alive = useRef(true);
  const fresh = async () => {
    const r = await post<{ id: string; link: string; origin?: string; at?: string }>("/api/phones/pair", { origin: location.origin, ...(mac ? { mac: true } : {}), ...(app ? { app } : {}) }, { quiet: true });
    if (!alive.current) return;
    setAt({ state: "waiting" });
    if (r.ok) setCode({ id: r.data.id, link: r.data.link, origin: r.data.origin });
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
    const left = [...(r.data.pending || []).map((p) => p.machine), ...(await handOver(code.origin || location.origin))];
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
    const app = at.platform === "macos" ? "agentbook for Mac" : isComputer(at.platform) ? "the agentbook app" : "the phone";
    return (
      <section className="modal-sec phone-ask" data-phone-ask>
        <b>{at.name}</b>
        <p className="phone-num">{at.number.replace(/(...)(...)/, "$1 $2")}</p>
        <p>
          Add only if {app} shows this number. {app === "the phone" ? "The phone" : app === "the agentbook app" ? "The app" : "The Mac app"} can then read and steer every thread.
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
        <QR text={code.link} label="QR code for the agentbook app" />
      )}
      {other}
    </section>
  );
}
function QR({ text, label }: { text: string; label: string }) {
  const { path, size } = qrPath(qrCode(text));
  return (
    <svg className="phone-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} data-link={text} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
// Your passkeys, the phone's with them, handed to each machine that keeps none yet, for what's signed at `origin`, where
// the phone has this page. -> the ones that didn't take them.
async function handOver(origin: string): Promise<string[]> {
  const machines = (await getJSON<Passkeys>("/api/passkeys"))?.machines || [];
  const left: string[] = [];
  for (const m of machines.filter((x) => !x.keys.length)) {
    const r = await post<{ signs?: boolean }>(`/api/machines/${encodeURIComponent(m.name)}/signing`, { on: true, origin, rp_id: new URL(origin).hostname }, { quiet: true });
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
