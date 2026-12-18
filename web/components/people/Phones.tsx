// Your phones with agentbook's app, in Settings: each one, with Remove in its panel, and Add, which shows a QR code for the app to
// scan (server/api/phones.ts). The phone and this page then show the same number, and you say yes to it here. Its key
// goes to your machines signed with your passkey, as any new passkey's does.
import { useEffect, useRef, useState } from "react";
import { getJSON, post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { isMobileSurface } from "../../lib/install.ts";
import { useInstall } from "../../lib/install-store.ts";
import { namesText } from "../../lib/passkey-ask.ts";
import { qrCode, qrPath } from "../../lib/qr.ts";
import { shell, tellShell } from "../../lib/shell.ts";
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
  here?: boolean;
}
type Pairing = { state: "waiting" | "added" | "over" } | { state: "asking"; name: string; platform: string; number: string };
type Change = { pending?: { machine: string; reason: string }[] };

export function PhonesBox({ reload: reloadKeys }: { reload: () => unknown }) {
  const { data, reload } = useLoad<{ phones: Phone[] }>("/api/phones");
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const phones = data?.phones;
  if (!phones) return null;
  const remove = async (p: Phone) => {
    const r = await post<{ key: string | null }>(`/api/phones/${encodeURIComponent(p.id)}/remove`);
    if (r.ok && r.data.key) {
      const k = await post<Change>(`/api/passkeys/${encodeURIComponent(r.data.key)}/remove`);
      const left = k.ok ? (k.data.pending || []).map((x) => x.machine) : [];
      toast(left.length ? `${p.name} removed. ${namesText(left)} still ${left.length === 1 ? "trusts" : "trust"} the phone's key until back online.` : k.ok ? `${p.name} removed.` : `${p.name} is signed out. Remove the phone's key under Passkeys.`);
    }
    await Promise.all([reload(), reloadKeys()]);
  };
  const shown = phones.find((p) => p.id === open) || null;
  const used = (p: Phone) => (p.here ? "This phone" : p.seen ? `Used ${agoText(p.seen)}` : "Signed out");
  return (
    <SetCard
      id="phones"
      title="Phones"
      acts={
        shell() ? null : (
          <SetAct aria-label="Add phone" data-phone-add onClick={() => setAdding(true)}>
            Add
          </SetAct>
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
            <SetRow name="Used" end={shown.here ? "This phone" : shown.seen ? agoText(shown.seen) : "Signed out"} />
            <SetRow name="Notifications" end={shown.notifies ? "On" : "Off"} />
          </SetRows>
        </SetDialog>
      ) : null}
      <AddPhone
        open={adding}
        onClose={() => {
          setAdding(false);
          void reload();
          void reloadKeys();
        }}
      />
    </SetCard>
  );
}

function AddPhone({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} label="Add phone" className="viewer modal modal--phone">
      <header className="viewer-h">
        <span className="viewer-t">
          <b>Add phone</b>
        </span>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
      </header>
      <div className="modal-body">
        <Pair done={onClose} />
      </div>
    </Dialog>
  );
}

// A code, until a phone scans it (a new one as each runs out); then that phone, to say yes to.
function Pair({ done }: { done: () => void }) {
  const [code, setCode] = useState<{ id: string; link: string } | null>(null);
  const [at, setAt] = useState<Pairing>({ state: "waiting" });
  const [no, setNo] = useState<{ error: string; at?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const onPhone = isMobileSurface(useInstall((s) => s.surface));
  const alive = useRef(true);
  const fresh = async () => {
    const r = await post<{ id: string; link: string; at?: string }>("/api/phones/pair", { origin: location.origin }, { quiet: true });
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
    const r = await post<{ key: string }>(`/api/phones/pair/${code.id}/approve`);
    if (!r.ok) {
      setBusy(false);
      return void fresh();
    }
    const left = await handOver(r.data.key);
    toast(left.length ? `${at.name} added. Approve the phone for ${namesText(left)} under Passkeys.` : `${at.name} added.`);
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
  if (at.state === "asking")
    return (
      <section className="modal-sec phone-ask" data-phone-ask>
        <b>{at.name}</b>
        <p className="phone-num">{at.number.replace(/(...)(...)/, "$1 $2")}</p>
        <p>Add only if the phone shows this number. The phone can then read and steer every thread.</p>
        <button className="btn btn--dark" type="button" data-phone-yes disabled={busy} onClick={() => void add()}>
          Add
        </button>
      </section>
    );
  if (!code) return <section className="modal-sec phone-ask" />;
  return (
    <section className="modal-sec phone-ask">
      {onPhone ? (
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
// The phone's key, on each machine of yours that takes only what's signed: signed in with your passkey, or handed to one
// that keeps none yet. -> the machines that don't take the key yet.
async function handOver(key: string): Promise<string[]> {
  const machines = (await getJSON<Passkeys>("/api/passkeys"))?.machines || [];
  const left: string[] = [];
  for (const m of machines.filter((x) => !x.keys.length)) {
    const r = await post<{ signs?: boolean }>(`/api/machines/${encodeURIComponent(m.name)}/signing`, { on: true, origin: location.origin, rp_id: location.hostname }, { quiet: true });
    if (!r.ok || !r.data.signs) left.push(m.name);
  }
  const rest = machines.filter((x) => x.keys.length);
  if (rest.length) {
    const r = await post<Change>(`/api/passkeys/${encodeURIComponent(key)}/spread`, {}, { quiet: true });
    left.push(...(r.ok ? (r.data.pending || []).map((p) => p.machine) : rest.map((m) => m.name)));
  }
  return left;
}

// In the app, in place of how to install this page: the app's own screens.
export function ShellBox() {
  return (
    <SetCard id="app" title="App">
      <SetRows>
        <SetRow name="Hubs" open={() => tellShell("hubs", {})} />
        <SetRow name="Notifications" open={() => tellShell("notifications", {})} />
      </SetRows>
    </SetCard>
  );
}
