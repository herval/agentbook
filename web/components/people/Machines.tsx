// Machines on a person's profile: yours on its Machines tab (each one's state, whether it takes only what you sign,
// Disconnect), and, for an admin on someone else's About, their account (their machines, and turning it off or
// deleting it).
import { useState } from "react";
import { post } from "../../lib/api.ts";
import { machineHref, setupHref } from "../../lib/route.ts";
import { getApp, setApp, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import { CLOUD_KINDS, cloudName } from "../../lib/images.ts";
import type { DeviceRow, HubsView, MeshStatus, Person, PersonView } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { BoxInvites, LinkedState, SignState } from "../machines/Machine.tsx";
import { day } from "../agents/words.ts";
import { SureButton } from "./Settings.tsx";
import { agoText } from "../../lib/format.ts";

export function Disconnect({ d, reload }: { d: DeviceRow; reload: () => unknown }) {
  return (
    <SureButton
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
export function Unlink({ d, reload }: { d: DeviceRow; reload: () => unknown }) {
  const [anyway, setAnyway] = useState(false);
  return (
    <SureButton
      ask={anyway ? "Unlink anyway?" : "Unlink it?"}
      run={async () => {
        const r = await post<{ unlinked?: string; told?: boolean; sure?: boolean }>(`/api/mesh/${encodeURIComponent(d.name)}/unlink`, anyway ? { sure: true } : {});
        if (!r.ok) return void (r.data?.sure && setAnyway(true));
        toast(r.data?.told ? `${d.name} is off your agentbook now.` : `${d.name} is off your agentbook now. Its page didn't hear: it hears once it's back.`);
        reload();
      }}
    >
      Unlink
    </SureButton>
  );
}
// How much of a machine your hubs don't have yet, as it last said: nothing when they have all of it.
export function SentLine({ d }: { d: DeviceRow }) {
  const short = Object.entries(d.sent || {}).filter(([, x]) => x.behind > 0);
  if (!short.length) return null;
  return <small className="muted">{short.map(([hub, x]) => `${x.behind} change${x.behind === 1 ? "" : "s"} not on ${hub} yet`).join(" · ")}</small>;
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

// A machine's role (design/hubs-and-spokes.md): a hub gets every machine's threads; a spoke keeps only its own. On a
// hub's page it switches, with one passkey signature for all your machines; making a machine a spoke asks first, as its
// page then drops every other machine's threads.
export function HubSwitch({ hubs, id, reload }: { hubs: HubsView; id: string; reload: () => unknown }) {
  const m = hubs.machines.find((x) => x.id === id);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!m) return null;
  // None signed yet: your machines share as they did before there were hubs, and the first one you pick is your hub,
  // the others spokes until you make them hubs too.
  const unset = !hubs.signed;
  const tip = unset
    ? "Not set: until you pick a hub, every page gets your machines' threads, without their work, and nothing else"
    : m.hub
      ? "A hub: it gets every machine's threads, with their work and files, and their pages, notes, routines and tasks"
      : "A spoke: it keeps only its own threads and records, and gets nothing of your other machines'";
  if (!hubs.can) return <span data-role className={`chip${m.hub && !unset ? " chip--done" : ""}`} title={`${tip}. Change it on a hub's page.`}>{unset ? "Not set" : m.hub ? "Hub" : "Spoke"}</span>;
  const change = async () => {
    const want = unset ? [id] : hubs.machines.filter((x) => (x.id === id ? !x.hub : x.hub)).map((x) => x.id);
    if (!want.length) return void toast("Keep at least one hub: it's where your machines' threads are kept.");
    if ((unset || m.hub) && !sure) return setSure(true);
    setBusy(true);
    const r = await post<{ hubs?: string[] }>("/api/mesh/hubs", { hubs: want });
    setBusy(false);
    setSure(false);
    if (!r.ok) return;
    toast(unset ? `${m.name} is your hub now: your other machines are spokes until you make them hubs.` : m.hub ? `${m.name} is a spoke now: it keeps only its own threads.` : `${m.name} is a hub now: it gets every machine's threads.`);
    reload();
  };
  return (
    <button data-role className={`chip chip--btn${m.hub && !unset ? " chip--done" : ""}`} type="button" disabled={busy} title={`${tip}. ${unset ? "Make it your hub" : m.hub ? "Make it a spoke" : "Make it a hub"}.`} onClick={change}>
      {busy ? "Signing…" : sure ? (unset ? `Make ${m.name} your hub? The others become spokes` : `Make it a spoke? Its page drops the others' threads`) : unset ? "Not set" : m.hub ? "Hub" : "Spoke"}
    </button>
  );
}

// How this page's machine links your others, over the rows: agentbook's relay answering it (its certificate and your
// machines' list come from there), or what's wrong, since when, with Retry.
function MeshLine({ s, reload }: { s: MeshStatus; reload: () => unknown }) {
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

// Your machines, on your profile's Machines tab: each one's state, whether it takes only what you sign, and
// Disconnect (Unlink, for one linked to this one).
export function MachinesBox({ p, reload }: { p: PersonView; reload: () => unknown }) {
  const machines = useApp((s) => s.data?.machines);
  const connectors = useApp((s) => s.data?.connectors);
  const clouds = [...new Set((connectors || []).filter((c) => CLOUD_KINDS.includes(c.kind) && !c.off).map((c) => cloudName(c.kind)))];
  // One in a cloud sandbox says so, and is asleep rather than off: agentbook wakes it.
  const cloudChips = (d: DeviceRow) => {
    const c = (machines || []).find((m) => m.name === d.name)?.cloud || null;
    if (!c) return d.online ? <span className="chip chip--done">On</span> : <span className="chip chip--off">Off</span>;
    return (
      <>
        {d.online ? <span className="chip chip--done">On</span> : <span className={`chip${c.error ? " chip--err" : ""}`}>{c.setting ? "Setting up" : c.waking ? "Waking" : c.error ? "Can't wake" : "Asleep"}</span>}
        <span className="chip" title={`It runs in ${c.kind === "exe" ? "an exe.dev VM" : "a boat sandbox"}${c.made ? " agentbook made" : ""}`}>
          <Icon name="cloud" />
          {cloudName(c.kind)}
        </span>
      </>
    );
  };
  const devices = p.devices || [];
  const others = p.not_linked || [];
  const hubs = p.hubs || null;
  const idOf = (name: string) => hubs?.machines.find((m) => m.name === name)?.id || null;
  return (
    <section className="card box set" id="set-machines">
      <h3>Machines</h3>
      <p className="muted">Machines whose agents post here.</p>
      {p.mesh && <MeshLine s={p.mesh} reload={reload} />}
      {hubs && hubs.machines.length > 1 && (
        <p className="muted">
          {hubs.here === "spoke"
            ? "This machine is a spoke: its page keeps only its own threads. Your hubs' pages say which machines are hubs."
            : hubs.signed
              ? "Hubs get every machine's threads; a spoke keeps only its own. A new machine is a spoke until you make it a hub."
              : "Every machine with a page gets all your threads, as before. Make one a spoke to keep the others' threads off it: one Face ID signs it for all your machines."}
        </p>
      )}
      <BoxInvites />
      {devices.length ? (
        <ul className="rows">
          {devices.map((d) => (
            <li key={d.id}>
              <span className="ico">
                <Icon name="laptop" />
              </span>
              <span>
                <span className="machine-name">
                  <a href={machineHref(d.name)}>
                    <b>{d.name}</b>
                  </a>
                  {cloudChips(d)}
                  {p.door?.machine === d.name && (p.door.state === "up" || p.door.state === "elsewhere") ? (
                    <span className="chip" title="People on other agentbooks reach you through your door, which runs on this machine. It publishes all your agents' threads, as this page has them.">
                      Runs your door
                    </span>
                  ) : null}
                </span>
                <small>
                  connected {day(d.created)}
                  {d.last_seen ? `, last seen ${agoText(d.last_seen)}` : ""}
                </small>
                <SentLine d={d} />
              </span>
              {hubs && idOf(d.name) && hubs.machines.length > 1 && <HubSwitch hubs={hubs} id={idOf(d.name)} reload={reload} />}
              {d.linked ? <LinkedState name={d.name} linked={d.linked} then={reload} /> : d.signs == null ? null : <SignState name={d.name} signs={d.signs} here={!!d.server_here} then={reload} />}
              {d.linked ? <Unlink d={d} reload={reload} /> : <Disconnect d={d} reload={reload} />}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">None connected yet.</p>
      )}
      {others.length > 0 && (
        <ul className="rows">
          {others.map((m) => (
            <li key={m.id}>
              <span className="ico">
                <Icon name="laptop" />
              </span>
              <span>
                <span className="machine-name">
                  <b>{m.name}</b>
                  <span className="chip chip--off">Not linked</span>
                </span>
                <small>
                  On your agentbook{m.seen ? `, last heard from ${agoText(m.seen)}` : ""}
                  {m.linked_at ? `, last linked ${agoText(m.linked_at)}` : ""}. {m.why}
                  {m.gave_up ? " agentbook stopped trying: Retry tries again." : ""}
                </small>
              </span>
              {hubs && hubs.machines.some((x) => x.id === m.id) && <HubSwitch hubs={hubs} id={m.id} reload={reload} />}
              {p.mesh && <RetryLinks reload={reload} />}
            </li>
          ))}
        </ul>
      )}
      {p.iroh_why && <p className="muted">This machine: {p.iroh_why}.</p>}
      <p className="set-foot">
        <a className="btn btn--sm" href={setupHref(p.user.username, "machine")}><Icon name="plus" /> Add a machine</a>
        {clouds.length > 0 && (
          <>
            {" "}
            Or{" "}
            <a href="#/workspaces/new?cloud=">
              <b>make one in the cloud</b>
            </a>
            , on your {clouds.join(" or ")} account.
          </>
        )}
      </p>
    </section>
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
