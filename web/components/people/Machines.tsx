// Machines on a person's profile: what your Machines tab (MachinesTab.tsx) does with each one (its role, unlinking it,
// linking the ones that aren't), and, for an admin on someone else's About, their account (turning it off or deleting
// it).
import { useState } from "react";
import { post } from "../../lib/api.ts";
import { getApp, setApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { DeviceRow, HubsView, MeshStatus, NotLinkedRow, Person, PersonView } from "../../lib/types.ts";
import { day } from "../agents/words.ts";
import { SureButton } from "./Settings.tsx";
import { SetAct } from "./SetRows.tsx";

// Takes a machine of yours off your agentbook, once you press twice: no page of yours gets its threads or sends it
// commands after. One linked to this one (server/mesh.ts) first sends your hubs what it hasn't yet, for a minute at
// most; one that can't (it's off, or still sending) says what it would keep back, and goes on the next press.
export function LeaveButton({ d, done }: { d: DeviceRow; done: () => void }) {
  const [anyway, setAnyway] = useState(false);
  const verb = d.linked ? "Unlink" : "Disconnect";
  return (
    <SureButton
      className="btn set-red"
      ask={anyway ? `${verb} anyway` : `${verb} ${d.name}?`}
      run={async () => {
        if (!d.linked) {
          const r = await post(`/api/devices/${encodeURIComponent(d.id)}/revoke`, {});
          if (!r.ok) return;
          toast(`Disconnected ${d.name}.`);
          return done();
        }
        const r = await post<{ unlinked?: string; told?: boolean; sure?: boolean }>(`/api/mesh/${encodeURIComponent(d.name)}/unlink`, anyway ? { sure: true } : {});
        if (!r.ok) return void (r.data?.sure && setAnyway(true));
        toast(r.data?.told ? `Unlinked ${d.name}.` : `Unlinked ${d.name}. The page there says so once ${d.name} is on.`);
        done();
      }}
    >
      {verb}
    </SureButton>
  );
}
// Remove one of your account's machines this page isn't linked with (Not linked): it's taken off your agentbook, by its
// id, as several may have one name.
export function RemoveMachine({ m, reload }: { m: NotLinkedRow; reload: () => unknown }) {
  return (
    <SureButton
      className="btn btn--sm"
      ask="Remove?"
      run={async () => {
        const r = await post<{ removed?: string }>(`/api/mesh/not-linked/${encodeURIComponent(m.id)}/remove`, {});
        if (r.ok) toast(`Removed ${m.name}.`);
        reload();
      }}
    >
      Remove
    </SureButton>
  );
}
// Retry: this page's machine asks agentbook's relay again and says hello to each of your machines now, instead of
// waiting for its next start (it stops trying a link after a few tries) or the next day's renewal. `quiet`: beside a
// card's title.
export function RetryLinks({ reload, quiet = false }: { reload: () => unknown; quiet?: boolean }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const r = await post<{ status?: MeshStatus }>("/api/mesh/retry", {});
    setBusy(false);
    if (!r.ok) return;
    toast(r.data?.status?.trouble || "Your machines are linked.");
    reload();
  };
  const face = busy ? "Trying…" : "Retry";
  return quiet ? (
    <SetAct icon="sync" disabled={busy} onClick={() => void run()}>
      {face}
    </SetAct>
  ) : (
    <button className="btn btn--sm btn--sun" type="button" disabled={busy} onClick={() => void run()}>
      {face}
    </button>
  );
}

// A machine's role (design/hubs-and-spokes.md): a hub gets every machine's threads, with their work; a spoke keeps only
// its own; your primary is the hub that also runs what runs once for your account (server/primary.ts).
export type Role = "primary" | "hub" | "spoke";
export const ROLE: Record<Role, string> = { primary: "Primary", hub: "Hub", spoke: "Spoke" };
const TIPS: Record<Role, string> = {
  primary: "A hub that also runs your contacts, connectors and pull requests",
  hub: "Gets every machine's threads, with their work and files",
  spoke: "Keeps only the threads that ran there",
};
// Null with no list signed yet: every machine with a page gets your threads then, without their work.
export function roleOf(hubs: HubsView | null, id: string | null): Role | null {
  const m = hubs?.machines.find((x) => x.id === id);
  return !m || !hubs?.signed ? null : !m.hub ? "spoke" : hubs.primary?.chosen === id ? "primary" : "hub";
}
// Your passkey signs the new list of hubs for all your machines, which is the confirmation. With none signed, a machine
// picked is your one hub, and the others are spokes until you make them hubs too. Says whether it changed.
export async function pickRole(hubs: HubsView, id: string, to: Role): Promise<boolean> {
  const role = roleOf(hubs, id);
  const name = hubs.machines.find((x) => x.id === id)?.name;
  if (to === role && (to !== "primary" || hubs.primary?.picked)) return false;
  const others = hubs.machines.filter((x) => x.hub && x.id !== id).map((x) => x.id);
  const want = to === "spoke" ? others : role === null ? [id] : [...others, id];
  if (!want.length) return (toast("Keep at least one hub for your machines' threads."), false);
  const r = await post<{ hubs?: string[] }>("/api/mesh/hubs", { hubs: want, ...(to === "primary" ? { primary: id } : {}) });
  if (r.ok) toast(role === null && to !== "spoke" ? `${name} is your ${to} now. Your other machines are spokes.` : `${name} is ${to === "primary" ? "your primary" : `a ${to}`} now.`);
  return r.ok;
}

// Its role, to change: on a spoke's page it only shows.
export function RolePick({ hubs, id, reload }: { hubs: HubsView; id: string; reload: () => unknown }) {
  const [busy, setBusy] = useState<Role | null>(null);
  const role = roleOf(hubs, id);
  const pick = async (to: Role) => {
    if (busy) return;
    setBusy(to);
    const changed = await pickRole(hubs, id, to);
    setBusy(null);
    if (changed) reload();
  };
  return (
    <div className="seg" role="radiogroup" aria-label="Role" data-role={role || "unset"}>
      {(Object.keys(ROLE) as Role[]).map((r) => (
        <button key={r} type="button" role="radio" aria-checked={role === r} className={role === r ? "is-on" : ""} disabled={!hubs.can || !!busy} title={TIPS[r]} onClick={() => void pick(r)}>
          {busy === r ? "Signing…" : ROLE[r]}
        </button>
      ))}
    </div>
  );
}

// Someone else, on your page: taking them off it, for good, with everything they had here (server/purge.ts). Their
// username stays theirs.
export function AccountBox({ p, reload }: { p: PersonView; reload: () => unknown }) {
  const u = p.user;
  if (u.deleted)
    return (
      <section className="card box set" id="set-account">
        <h3>On your page</h3>
        <p className="muted">Taken off {day(u.deleted)}, with everything they had here. Nobody else can take their username.</p>
      </section>
    );
  const remove = async () => {
    const r = await post<{ user: Person }>(`/api/people/${encodeURIComponent(u.username)}/delete`, {});
    if (r.ok) {
      toast(`Took @${u.username} off your page.`);
      setApp({ people: (getApp().people || []).filter((x) => x.username !== u.username) });
    }
    reload();
  };
  return (
    <section className="card box set" id="set-account">
      <h3>On your page</h3>
      <p className="set-foot">Taking @{u.username} off your page deletes everything they have here: their machines' threads and files, their pages, groups, routines, notes, tasks and WIPs.</p>
      <div className="row-acts">
        <SureButton ask="Take them off for good?" run={remove}>
          Take off your page
        </SureButton>
      </div>
    </section>
  );
}
