// Your profile's Machines tab: a row per machine, with whether it's on, its role and the cloud it runs in, or, in yellow,
// what waits for you there. Pressing one opens its panel (machines/MachinePanel.tsx), at ?machine=<name>, and what's
// done from there is a step of the same modal (&open=<step>). Under them, the ones this page isn't linked with.
import type { ReactNode } from "react";
import { isLocalhost } from "../../../plugin/shared/hosts.ts";
import { RUNTIMES, isRuntimeId } from "../../../plugin/shared/runtimes.ts";
import { inactiveAgent, tildeOn, workspaces } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { agoText, plural } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { cloudName } from "../../lib/images.ts";
import { untilText } from "../../lib/passkeys.ts";
import { go, machineHref, personHref, setupHref, useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { DeviceRow, HubsView, MachineRow, PersonView } from "../../lib/types.ts";
import type { AgentRow } from "../agents/types.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { MODAL_FORM } from "../ModalForm.tsx";
import { Act, BoxInvites, SignButton, cloudAct } from "../machines/Machine.tsx";
import type { MachineFull } from "../machines/Machine.tsx";
import { MachinePanel, isStep } from "../machines/MachinePanel.tsx";
import type { Need, Step } from "../machines/MachinePanel.tsx";
import { AddMachineDialog } from "../machines/AddMachineDialog.tsx";
import { Opt } from "../machines/Opt.tsx";
import { machinesBehind } from "../machines/UpdateBanner.tsx";
import { updateCli, updateSays } from "../machines/cli-update.tsx";
import { osWords } from "../machines/words.ts";
import { machineNames } from "./MachineAgents.tsx";
import { RemoveMachine, RetryLinks, ROLE, RolePick, pickRole, roleOf } from "./Machines.tsx";
import { SetCard, SetNeeds, SetRow, SetRows, StateText } from "./SetRows.tsx";
import type { RowState } from "./SetRows.tsx";

const enc = encodeURIComponent;
const num = (n: number) => n.toLocaleString("en-US");
const ended = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
// A date in a row: "Oct 13", with its year only when it isn't this one.
const shortDay = (iso: string) => {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
};

// Changes one machine has that a hub of yours lacks yet (its `sent`), on the hub; on the machine's own when the hub
// isn't one of these.
type Lag = { other: string; n: number };

export function MachineDetails({ agents, person, reload }: { agents: AgentRow[]; person: PersonView | null; reload: () => unknown }) {
  const data = useApp((s) => s.data);
  const username = useApp((s) => s.me?.username);
  const route = useRoute();
  const owned = (data?.machines || []).filter((m) => m.mine);
  const list = workspaces();
  const names = machineNames(owned, person, agents, list, data?.machine);

  const deviceOf = (name: string) => person?.devices?.find((d) => d.name === name);
  const onlineOf = (name: string) => !!(owned.find((m) => m.name === name)?.online ?? deviceOf(name)?.online);
  // Each machine's role (design/hubs-and-spokes.md), by its id on your account.
  const hubs = person?.hubs && person.hubs.machines.length > 1 ? person.hubs : null;
  const idOf = (name: string) => hubs?.machines.find((m) => m.name === name)?.id || null;
  const lacks = new Map<string, Lag[]>();
  const strays = new Map<string, Lag[]>();
  for (const d of person?.devices || [])
    for (const [hub, x] of Object.entries(d.sent || {}))
      if (x.behind > 0) {
        const [map, key, other] = names.includes(hub) ? [lacks, hub, d.name] : [strays, d.name, hub];
        map.set(key, [...(map.get(key) || []), { other, n: x.behind }]);
      }
  // Why this page's machine doesn't sync your others. The left nav's Machines "!" leads here.
  const mesh = person?.mesh;
  const trouble = mesh?.trouble;
  const unlinked = person?.not_linked || [];

  return (
    <div className="machine-agents mc-tab">
      <SetCard
        id="machines"
        title="Machines"
        acts={
          <a className="set-act" href={setupHref(username, "machine")}>
            <Icon name="plus" />
            Add
          </a>
        }
      >
        {trouble || (hubs && !hubs.signed && hubs.can) ? (
          <SetNeeds>
            {trouble ? <SetRow name="Not syncing" note={`${ended(trouble)}${mesh?.relay?.since ? ` Since ${agoText(mesh.relay.since)}.` : ""}`} end={<RetryLinks reload={reload} />} /> : null}
            {hubs && !hubs.signed && hubs.can ? (
              <SetRow
                name="No hub yet"
                note="Each machine has the only copy of the work done there."
                end={<Opt className="cloud-opt" face="Pick a hub" label="Pick a hub" value="" options={[{ value: "", text: "Pick a hub" }, ...hubs.machines.map((m) => ({ value: m.id, text: m.name }))]} onChange={async (id) => id && (await pickRole(hubs, id, "hub")) && reload()} />}
              />
            ) : null}
          </SetNeeds>
        ) : null}
        <SetRows>
          <BoxInvites />
          {names.map((name) => (
            <Machine
              key={name}
              name={name}
              machine={owned.find((m) => m.name === name) || null}
              device={deviceOf(name) || null}
              current={data?.machine || null}
              local={agents.filter((a) => a.machine === name)}
              spaces={list.filter((w) => [...w.checkouts, ...(w.cloning || [])].some((c) => c.machine === name)).length}
              connection={person?.connection?.machine === name && (person.connection.state === "up" || person.connection.state === "elsewhere")}
              hubs={hubs}
              hubId={idOf(name)}
              lacks={lacks.get(name) || []}
              strays={strays.get(name) || []}
              onlineOf={onlineOf}
              open={route.machine === name}
              step={isStep(route.open) ? route.open : null}
              reload={reload}
            />
          ))}
        </SetRows>
        {!names.length ? <p className="set-none">No machines yet.</p> : null}
      </SetCard>
      {unlinked.length ? (
        <SetCard id="not-linked" title="Not linked" acts={mesh && !trouble ? <RetryLinks quiet reload={reload} /> : null}>
          <SetRows>
            {unlinked.map((m) => (
              <SetRow
                key={m.id}
                name={m.name}
                sub={m.seen ? `Seen ${agoText(m.seen)}` : null}
                note={`${ended(m.why)}${m.linked_at ? ` Last linked ${agoText(m.linked_at)}.` : ""}`}
                end={mesh ? <RemoveMachine m={m} reload={reload} /> : null}
              />
            ))}
          </SetRows>
        </SetCard>
      ) : null}
      <AddMachineDialog open={route.open === "machine"} onClose={() => go(personHref(username, "machines"))} />
    </div>
  );
}

function Machine({ name, machine, device, current, local, spaces, connection, hubs, hubId, lacks, strays, onlineOf, open, step, reload }: {
  name: string;
  machine: MachineRow | null;
  device: DeviceRow | null;
  // This page's own machine.
  current: string | null;
  local: AgentRow[];
  spaces: number;
  connection: boolean;
  hubs: HubsView | null;
  hubId: string | null;
  lacks: Lag[];
  strays: Lag[];
  onlineOf: (name: string) => boolean;
  open: boolean;
  step: Step | null;
  reload: () => unknown;
}) {
  const username = useApp((s) => s.me?.username);
  const here = name === current;
  const online = !!(machine?.online ?? device?.online);
  // What it says beyond the chrome's row: its threads, its runtimes, its gate and log, what waits.
  const L = useLoad<MachineFull>(machine ? `/api/machines/${enc(name)}` : null, machine?.online ?? null);
  const m = L.data;
  const again = () => {
    reload();
    void L.reload();
  };
  const cloud = machine?.cloud || null;
  // Whose VM it is, when it's a cloud provider's: the sandbox known here, or what the machine says.
  const where = cloud || machine?.runs_on || null;
  const seen = machine?.seen || device?.last_seen;
  const linked = device?.linked;
  const u = machine?.update;
  const tab = personHref(username, "machines");
  const close = () => go(tab);

  const wake = (label = "Wake") => (
    <Act className={label === "Wake" ? "btn btn--sm" : "btn btn--sm btn--sun"} run={async () => (await cloudAct("wake", name), again())}>
      {label}
    </Act>
  );
  const behind = machine ? machinesBehind([machine]).length > 0 : false;
  const update = (label: string) => (
    <Act className={behind ? "btn btn--sm btn--sun" : "btn btn--sm"} run={async () => (await updateCli(name), again())}>
      {label}
    </Act>
  );
  const cli = machine ? updateSays(machine, update) : null;

  // ---------- what waits for you ----------
  const needs: Need[] = [];
  if (cloud?.login && !online)
    needs.push({
      key: "login",
      short: `Say yes to ${cloud.login.code}`,
      name: `Say yes to ${cloud.login.code}`,
      act: (
        <a className="btn btn--sm btn--sun" href={cloud.login.url} target="_blank" rel="noreferrer">
          Sign in
        </a>
      ),
    });
  if (cloud?.setup_error && !online && !cloud.setting && !cloud.login)
    needs.push({
      key: "setup",
      short: "Setup failed",
      tone: "bad",
      name: "Setup failed",
      note: cloud.setup_error,
      act: (
        <Act className="btn btn--sm btn--sun" run={async () => (await post(`/api/machines/${enc(name)}/cloud/setup`, {}), again())}>
          Try again
        </Act>
      ),
    });
  if (cloud && !online && !cloud.waking && cloud.error) needs.push({ key: "wake", short: "Can't wake", tone: "bad", name: `Couldn't wake ${name}`, note: cloud.error, act: wake("Try again") });
  if (cli?.failed && online) needs.push({ key: "update", short: "Update failed", name: `Couldn't update to ${cli.to}`, note: cli.failed, act: cli.can ? update("Try again") : null });
  const broken = Object.entries(m?.drivers || {}).filter(([id, h]) => h.enabled !== false && h.error && local.some((a) => !inactiveAgent(a) && (a.runtime || a.kind) === id));
  if (broken.length) {
    const hit = local.filter((a) => !inactiveAgent(a) && broken.some(([id]) => (a.runtime || a.kind) === id));
    const which = hit.length === 1 ? hit[0].name : plural(hit.length, "agent");
    needs.push({
      key: "drivers",
      short: `${which} can't start`,
      name: `${which} can't start threads`,
      // "Claude Agent refused the key: …" says whose already; "Codex isn't installed here" too.
      note: broken
        .map(([id, h]) => {
          const who = isRuntimeId(id) ? RUNTIMES[id].name : id;
          const e = String(h.error).replace(/\.$/, "");
          return e.toLowerCase().startsWith(who.toLowerCase()) ? e : `${who}: ${e}`;
        })
        .join(" · "),
      act: (
        <a className="btn btn--sm btn--sun" href={`${personHref(username, "agents")}?machine=${enc(name)}`}>
          Fix
        </a>
      ),
    });
  }
  if (device && !linked && device.signs === false && !device.server_here && !here) needs.push({ key: "sign", short: "Not signed", name: "Not signed", note: `${name} runs nothing from this page until you sign.`, act: <SignButton name={name} then={again} /> });
  const lost = linked?.iroh && !linked.path && linked.why ? `${ended(linked.why)}${linked.linked_at ? ` Last linked ${agoText(linked.linked_at)}.` : ""}` : null;
  if (lost && online) needs.push({ key: "iroh", short: "Not connected", name: `Not connected to ${current || "this machine"}`, note: lost });
  if (linked && !linked.takes && linked.url)
    needs.push({
      key: "vouch",
      short: "Not signed",
      name: `Nothing signed on ${name}'s page runs here`,
      note: "Your passkeys from there were removed.",
      act: (
        <Act className="btn btn--sm btn--sun" run={async () => ((await post(`/api/mesh/${enc(name)}/vouch`, {})).ok && toast(`What you sign on ${name}'s page runs here now.`), again())}>
          Sign
        </Act>
      ),
    });
  if (m?.gate?.waiting)
    needs.push({
      key: "ok",
      short: `${m.gate.waiting} to approve`,
      name: `${plural(m.gate.waiting, "command")} to approve on ${name}`,
      note: (
        <>
          Run <code>agentbook-cli approve</code> there.
        </>
      ),
    });

  // ---------- its row ----------
  const asleep = !!cloud && !online && !cloud.setting && !cloud.waking;
  const off = cloud ? (cloud.setting ? "Setting up" : cloud.waking ? "Waking" : "Asleep") : seen ? `Offline, seen ${agoText(seen)}` : "Offline";
  const state: RowState = needs.length
    ? { text: needs[0].short, tone: needs[0].tone || "sun" }
    : behind
      ? { text: "Update ready", tone: "sun" }
      : { text: !online ? off : u?.state === "updating" ? "Updating" : "Online" };
  const role = roleOf(hubs, hubId);
  const waits = m ? m.waiting?.length || 0 : machine?.waiting || 0;
  const subs: ReactNode[] = [];
  if (here) subs.push("This machine");
  if (where) subs.push(<span data-cloud={where.kind}>{cloudName(where.kind)}</span>);
  if (role) subs.push(ROLE[role]);
  if (waits) subs.push(`${waits} waiting`);

  // ---------- its panel ----------
  const sleep = online ? cloud?.sleep : null;
  // When boat stops a cloud machine that's on (cloud.ts, "sleeping"): soon once it's idle, late while it's busy. A Sprite
  // that holds itself awake says when it lets go, and only once it's idle (plugin/cli/hold.ts).
  const on = sleep?.until ? (sleep.busy ? `Busy, on until ${untilText(sleep.until)} at most` : `Idle, sleeps at ${untilText(sleep.until)}`) : sleep?.busy ? "Busy" : cloud?.updating ? `Updating to v${cloud.updating}` : "Online";
  // Your primary (server/primary.ts): who fills in while the one you picked is away, and one that stands in unpicked.
  const pv = hubs?.primary;
  const hubName = (mid: string | null) => hubs?.machines.find((x) => x.id === mid)?.name || "another hub";
const signsAt = hubs?.machines.find((x) => x.hub && x.id === pv?.chosen) || hubs?.machines.find((x) => x.hub);
  const roleNote = !hubs
    ? null
    : !hubs.can
      ? `Change roles on ${signsAt?.name || "a hub"}'s page.`
      : pv && pv.acting === hubId && pv.chosen !== hubId
        ? `Primary while ${hubName(pv.chosen)} is away.`
        : pv && pv.chosen === hubId && pv.acting && pv.acting !== hubId
          ? `${hubName(pv.acting)} is primary while ${name} is away.`
          : null;
  const lag = (l: Lag, text: string) => <SetRow key={`${text}${l.other}`} name="Not synced yet" end={`${num(l.n)} ${l.n === 1 ? "change" : "changes"} ${text} ${l.other}`} note={online && onlineOf(l.other) ? null : `Syncs once ${online ? l.other : name} is on.`} />;
  const at = (t: string) => `${personHref(username, t)}?machine=${enc(name)}`;
  const path = linked?.iroh && linked.path ? (linked.path === "direct" ? "direct" : "relayed") : "";
  const linkedAs = [linked?.linked_at ? shortDay(linked.linked_at) : "", path].filter(Boolean).join(", ");
  const clones = m?.clone_dir || machine?.clone_dir;
  const rows = (
    <>
      <SetRow name="Status" end={<>{online ? on : off}{asleep && !cloud?.error && !cloud?.login ? wake() : null}</>} note={!online && cloud?.waking && cloud.error ? cloud.error : !online ? lost : sleep?.error ? `Couldn't set when the sandbox stops. ${sleep.error}` : null} />
      {hubs && hubId ? <SetRow wide name="Role" end={<RolePick hubs={hubs} id={hubId} reload={again} />} note={roleNote} /> : null}
      {lacks.map((l) => lag(l, "from"))}
      {strays.map((l) => lag(l, "for"))}
      {linked?.why && !linked.iroh ? <SetRow name={`${current || "This machine"} sends nothing to ${name}`} note={linked.why} /> : null}
      <SetRow name="Agents" end={num(local.length)} href={at("agents")} />
      <SetRow name="Workspaces" end={num(spaces)} href={at("workspaces")} />
      {m ? <SetRow name="Threads run" end={num(m.posts || 0)} /> : null}
    </>
  );
  const facts = (
    <>
      {machine?.os ? <SetRow name="System" end={osWords(machine.os)} /> : null}
      {cli && (online || machine?.cli) ? <SetRow name="agentbook-cli" sub={cli.version} end={online ? cli.end : null} note={online ? cli.note : null} /> : null}
      {clones ? <SetRow name="Clones into" end={<code>{tildeOn(name, clones)}</code>} /> : null}
      {connection ? <SetRow name="Contacts connection" end="Here" /> : null}
      {linked?.url && !here && !isLocalhost(linked.url) ? (
        <SetRow
          name="Page"
          end={
            <a href={linked.url} target="_blank" rel="noreferrer">
              {linked.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}
            </a>
          }
        />
      ) : null}
      {linkedAs ? <SetRow name="Linked" end={linkedAs} /> : !linked && m?.since ? <SetRow name="Logged in" end={shortDay(m.since)} /> : null}
    </>
  );
  // One whose VM you could delete as it goes: not this page's own machine, your seat on someone else's, or one whose VM
  // is gone already.
  const vm = !!m && !!where && !here && !cloud?.shared && !cloud?.gone;

  return (
    <SetRow
      icon={<Icon name={where ? "cloud" : "laptop"} />}
      name={name}
      sub={subs.length ? subs.map((s, i) => [i ? " · " : "", s]).flat().map((s, i) => <span key={i}>{s}</span>) : null}
      end={<StateText state={state} />}
      open={() => go(machineHref(name))}
    >
      <Dialog open={open} onClose={close} label={name} className={MODAL_FORM}>
        <MachinePanel
          name={name}
          m={m}
          needs={needs}
          rows={rows}
          facts={facts}
          device={device}
          cloud={cloud}
          runsOn={machine?.runs_on}
          vm={vm}
          step={step}
          to={(s) => go(`${tab}?machine=${enc(name)}${s ? `&open=${s}` : ""}`)}
          onClose={close}
          reload={again}
          gone={() => {
            close();
            again();
          }}
        />
      </Dialog>
    </SetRow>
  );
}
