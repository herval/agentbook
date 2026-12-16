// Machines on a person's profile: yours on its Machines tab (each one's state, whether it takes only what you sign,
// Disconnect), and, for an admin on someone else's About, their account (their machines, and turning it off or
// deleting it).
import { useState } from "react";
import { post } from "../../lib/api.ts";
import { getApp, setApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { DeviceRow, HubsView, MeshStatus, NotLinkedRow, Person, PersonView } from "../../lib/types.ts";
import { day } from "../agents/words.ts";
import { SureButton } from "./Settings.tsx";
import { agoText } from "../../lib/format.ts";

export function Disconnect({ d, reload, className }: { d: DeviceRow; reload: () => unknown; className?: string }) {
  return (
    <SureButton
      className={className}
      ask="Disconnect it?"
      run={async () => {
        const r = await post(`/api/devices/${encodeURIComponent(d.id)}/revoke`, {});
        if (r.ok) reload();
      }}
    >
      Disconnect
    </SureButton>
  );
}

// Unlink one of your machines linked to this one (server/mesh.ts): it's taken off your agentbook, so no page of yours
// gets its threads or sends it commands after. It asks first, and says when its page didn't hear (it does once it's
// back).
// Unlink: the machine first sends your hubs what it hasn't yet (a minute at most). One that can't (it's off, or still
// sending) says what it would keep back, and goes on a second press.
export function Unlink({ d, reload, className }: { d: DeviceRow; reload: () => unknown; className?: string }) {
  const [anyway, setAnyway] = useState(false);
  return (
    <SureButton
      className={className}
      ask={anyway ? "Unlink anyway?" : "Unlink it?"}
      run={async () => {
        const r = await post<{ unlinked?: string; told?: boolean; sure?: boolean }>(`/api/mesh/${encodeURIComponent(d.name)}/unlink`, anyway ? { sure: true } : {});
        if (!r.ok) return void (r.data?.sure && setAnyway(true));
        toast(r.data?.told ? `${d.name} is off your agentbook now.` : `${d.name} is off your agentbook now. The page there didn't hear: it will once it's back.`);
        reload();
      }}
    >
      Unlink
    </SureButton>
  );
}
// Remove one of your account's machines this page isn't linked with (Not linked): it's taken off your agentbook, by its
// id, as several may have one name.
export function RemoveMachine({ m, reload }: { m: NotLinkedRow; reload: () => unknown }) {
  return (
    <SureButton
      className="btn btn--line btn--sm"
      ask="Remove it?"
      run={async () => {
        const r = await post<{ removed?: string }>(`/api/mesh/not-linked/${encodeURIComponent(m.id)}/remove`, {});
        if (r.ok) toast(`${m.name} is off your agentbook now.`);
        reload();
      }}
    >
      Remove
    </SureButton>
  );
}
// Retry: this page's machine asks agentbook's relay again and says hello to each of your machines now, instead of
// waiting for its next start (it stops trying a link after a few tries) or the next day's renewal.
export function RetryLinks({ reload }: { reload: () => unknown }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="btn btn--line btn--sm"
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const r = await post<{ status?: MeshStatus }>("/api/mesh/retry", {});
        setBusy(false);
        if (!r.ok) return void toast(r.data?.error || "Couldn't try again.");
        const t = r.data?.status?.trouble;
        toast(t ? `Still: ${t}` : "Tried again: your machines are linked.");
        reload();
      }}
    >
      {busy ? "Trying…" : "Retry"}
    </button>
  );
}

// A machine's role (design/hubs-and-spokes.md), as two options: a hub gets every machine's threads, with their work;
// a spoke keeps only its own. With no list signed yet, neither is picked; picking Hub then makes that machine your one
// hub, the others spokes until you make them hubs too. Your passkey signs the new list for all your machines, which is
// the confirmation. On a spoke's page it only shows the role.
export function HubSwitch({ hubs, id, reload }: { hubs: HubsView; id: string; reload: () => unknown }) {
  const m = hubs.machines.find((x) => x.id === id);
  const [busy, setBusy] = useState<Role | null>(null);
  if (!m) return null;
  const chosen = hubs.primary?.chosen || null;
  const role: Role | null = !hubs.signed ? null : m.hub ? (chosen === id ? "primary" : "hub") : "spoke";
  const tips = {
    primary: "Primary: a hub that also connects you to contacts on other agentbooks, syncs your connectors and reads your pull requests. Another hub fills in while the primary is offline",
    hub: "Hub: gets every machine's threads, with their work and files, and their artifacts, routines and tasks",
    spoke: "Spoke: keeps only its own threads and records, and gets nothing of your other machines'",
  };
  const pick = async (to: Role) => {
    if ((to === role && (to !== "primary" || hubs.primary?.picked)) || busy) return;
    const others = hubs.machines.filter((x) => x.hub && x.id !== id).map((x) => x.id);
    const want = to === "spoke" ? others : role === null ? [id] : [...others, id];
    if (!want.length) return void toast("Keep at least one hub: it's where your machines' threads are kept.");
    setBusy(to);
    const r = await post<{ hubs?: string[] }>("/api/mesh/hubs", { hubs: want, ...(to === "primary" ? { primary: id } : {}) });
    setBusy(null);
    if (!r.ok) return;
    toast(
      to === "primary"
        ? `${m.name} is your primary now, and connects your contacts, syncs your connectors and reads your pull requests.`
        : to === "spoke"
          ? `${m.name} is a spoke now: it keeps only its own threads.`
          : role === null
            ? `${m.name} is your hub now. Your other machines are spokes.`
            : `${m.name} is a hub now: it gets every machine's threads.`,
    );
    reload();
  };
  return (
    <div className="seg" role="radiogroup" aria-label={`${m.name}'s role`} data-role={role || "unset"}>
      {(["primary", "hub", "spoke"] as const).map((r) => (
        <button
          key={r}
          type="button"
          role="radio"
          aria-checked={role === r}
          className={role === r ? "is-on" : ""}
          disabled={!hubs.can || !!busy}
          title={hubs.can ? tips[r] : `${tips[r]}. Change it on a hub's page.`}
          onClick={() => pick(r)}
        >
          {busy === r ? "Signing…" : r === "primary" ? "Primary" : r === "hub" ? "Hub" : "Spoke"}
        </button>
      ))}
    </div>
  );
}
type Role = "primary" | "hub" | "spoke";

// How this page's machine links your others, over the rows: agentbook's relay answering it (its certificate and your
// machines' list come from there), or what's wrong, since when, with Retry.
export function MeshLine({ s, reload }: { s: MeshStatus; reload: () => unknown }) {
  const r = s.relay;
  if (s.trouble)
    return (
      <div className="mesh-line mesh-line--bad" role="status">
        <span>
          <span className="chip chip--err">Not syncing</span> {s.trouble}
          {r?.since ? ` Since ${agoText(r.since)}.` : ""}
          {r?.ok ? ` The relay last answered ${agoText(r.ok)}.` : ""}
        </span>
        <RetryLinks reload={reload} />
      </div>
    );
  if (!r) return null;
  return (
    <p className="mesh-line muted">
      {r.error ? `The relay isn't answering this machine (${r.error.replace(/\.$/, "")}): it tries again in a moment.` : r.ok ? `Syncing through agentbook's relay: it last answered ${agoText(r.ok)}.` : "Reaching agentbook's relay…"}
    </p>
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
