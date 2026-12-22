import { useEffect, useState } from "react";
import { RUNTIMES, capsOf, isRuntimeId } from "../../../plugin/shared/runtimes.ts";
import type { RuntimeUpdate } from "../../../plugin/shared/runtimes.ts";
import { connecting, fromNow, inactiveAgent, offlineWhy, tildeOn, workspaces } from "../../lib/agents.ts";
import { getJSON, post } from "../../lib/api.ts";
import { agoText, baseId, clock, plural } from "../../lib/format.ts";
import { cloudName, cloudOf } from "../../lib/images.ts";
import { useRoute, workspaceHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { MachineRow, PersonView, RuntimeRow, Runtimes } from "../../lib/types.ts";
import type { AgentRow } from "../agents/types.ts";
import { Dialog } from "../Dialog.tsx";
import { ErrorBox } from "../ErrorBox.tsx";
import { Icon } from "../Icon.tsx";
import { MODAL_FORM } from "../ModalForm.tsx";
import { AddAgentButton } from "../agents/AddAgentDialog.tsx";
import { AcpManageForm } from "../agents/AcpCatalog.tsx";
import { AgentActivation } from "../agents/AgentList.tsx";
import { AgentNameCell } from "../agents/AgentName.tsx";
import { doneOf, idleOf } from "../agents/words.ts";
import { cloudAct } from "../machines/Machine.tsx";
import { RuntimeChannel } from "../machines/RuntimeChannel.tsx";
import { openAddWs } from "../workspaces/addws.ts";
import { wipGroups } from "../worktrees/wips.ts";
import type { Ws } from "../worktrees/wips.ts";

const enc = encodeURIComponent;

function agentStatusChips(a: AgentRow, cloudAsleep = false) {
  const inactive = inactiveAgent(a);
  const working = a.working || 0;
  const needs = a.needs || 0;
  const idle = idleOf(a);
  const done = doneOf(a);
  return (
    <div className="machine-status-chips">
      {inactive && (
        <span className="chip chip--off" title="New threads are blocked. Existing threads continue.">
          Inactive
        </span>
      )}
      {a.link?.state === "off" ? (
        <span className="chip chip--sun">Needs setup</span>
      ) : a.offline ? (
        <>
          <span className={`chip${connecting(a) ? "" : " chip--off"}`} title={offlineWhy(a)}>
            {connecting(a) ? "Connecting" : cloudAsleep ? "Asleep" : `Offline${a.link?.since ? ` since ${clock(a.link.since)}` : ""}`}
          </span>
          {idle > 0 && <span className="chip">{idle} idle</span>}
          {done > 0 && <span className="chip chip--done">{done} done</span>}
        </>
      ) : (
        <>
          {working > 0 && (
            <span className="chip chip--live">
              <i className="pulse" />
              {working} running
            </span>
          )}
          {needs > 0 && <span className="chip chip--sun">{needs} needs you</span>}
          {idle > 0 && <span className="chip">{idle} idle</span>}
          {done > 0 && <span className="chip chip--done">{done} done</span>}
          {!working && !needs && !idle && !done && !inactive && <span className="chip chip--off">Nothing running</span>}
        </>
      )}
    </div>
  );
}

// Only fresh reports from this machine can offer Remove. An offline cache or an
// older CLI without the explicit flag still shows the normal agent controls.
function useMachineRuntimes(machine: string, read: boolean, gateways: string) {
  const [rows, setRows] = useState<Record<string, RuntimeRow>>({});
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!read) {
      setRows({});
      return;
    }
    let alive = true;
    let again: ReturnType<typeof setTimeout>;
    const refresh = () => setTick((t) => t + 1);
    window.addEventListener("focus", refresh);
    getJSON<Runtimes>(`/api/runtimes?machine=${enc(machine)}`)
      .then((r) => {
        if (!alive) return;
        const next = !r || r.offline || r.machine !== machine ? [] : r.runtimes || [];
        setRows(Object.fromEntries(next.map((x) => [x.kind, x])));
        if (next.some((x) => x.update?.state === "updating" || x.install?.state === "installing" || ["installing", "removing"].includes(x.channel?.state))) again = setTimeout(refresh, 2000);
      })
      .catch(() => { if (alive) setRows({}); });
    return () => {
      alive = false;
      window.removeEventListener("focus", refresh);
      clearTimeout(again);
    };
  }, [machine, read, tick, gateways]);
  return { rows, reread: () => setTick((t) => t + 1) };
}

// Beside an agent's version: its app's update, once a newer version is out, as the machine's own runs (its plugin's,
// MachineCliMeta). The machine runs the app's own update command; what that printed shows on a failed one's hover.
function RuntimeUpdatePill({ u, kind, name, machine, reread }: { u?: RuntimeUpdate; kind: string; name: string; machine: string; reread: () => void }) {
  const [busy, setBusy] = useState(false);
  if (!u || (!u.outdated && u.state !== "updating")) return null;
  if (u.state === "updating") return <span className="chip chip--sun">Updating to {u.latest}…</span>;
  const failed = u.state === "failed";
  const run = async () => {
    if (u.wait) return toast(u.wait);
    setBusy(true);
    try {
      const r = await post(`/api/runtimes/update?machine=${enc(machine)}`, { kind });
      if (r.ok) toast(`Updating ${name} on ${machine} to ${u.latest}. Threads already running keep their version.`);
      else if (!r.data?.passkey) toast(r.data?.error || "Couldn’t start the update.");
      reread();
    } finally {
      setBusy(false);
    }
  };
  if (failed)
    return (
      <ErrorBox
        className="err-box--compact"
        title={`Couldn't update ${name} to ${u.latest}`}
        text={u.error || "The update failed."}
        actions={
          <button type="button" className="btn btn--sm btn--dark" disabled={busy} title={u.output ? u.output.slice(-1500) : undefined} onClick={() => void run()}>
            <Icon name="sync" />
            {busy ? "Updating…" : `Retry update to ${u.latest}`}
          </button>
        }
      />
    );
  return (
    <button type="button" className="machine-update-pill" disabled={busy} title={`${name} ${u.latest} is out: ${machine} runs ${name}'s own update for it`} onClick={() => void run()}>
      {busy ? "Updating…" : `Update to ${u.latest}`}
    </button>
  );
}

function AcpUpdatePill({ a, machine }: { a: AgentRow; machine: string }) {
  const [busy, setBusy] = useState(false);
  const info = a.acp;
  if (!info || (!info.outdated && info.state !== "updating")) return null;
  if (info.state === "updating") return <span className="chip chip--sun">Updating to {info.latest}…</span>;
  const run = async () => {
    setBusy(true);
    try {
      const r = await post(`/api/acp/update?machine=${enc(machine)}`, { agent: a.id });
      if (r.ok) toast(`Updated ${a.name} on ${machine} to ${info.latest}.`);
      else if (!r.data?.passkey) toast(r.data?.error || "Couldn't update this ACP agent.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="machine-update-pill" disabled={busy} onClick={() => void run()}>
      {busy ? "Updating…" : `Update to ${info.latest}`}
    </button>
  );
}

function AgentsTable({ agents, machine, cloudAsleep = false, online = false }: { agents: AgentRow[]; machine: string; cloudAsleep?: boolean; online?: boolean }) {
  // Read again as an app's gateway comes or goes (Hermes's, with agentbook's channel).
  const gateways = agents.map((a) => a.gateway).join();
  const { rows, reread } = useMachineRuntimes(machine, online && agents.some((a) => capsOf(a.kind).installs), gateways);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const removable = (a: AgentRow) => online && a.mine !== false && !a.working && !a.gone && rows[a.kind]?.uninstalled === true;
  const selected = agents.find((a) => a.id === removing && removable(a));
  async function remove(a: AgentRow) {
    setBusy(true);
    try {
      const r = await post(`/api/agents/${enc(a.id)}/remove`);
      if (r.ok) toast(r.data.queued ? `Waiting for ${machine}.` : `${a.name} removed from ${machine}.`);
    } catch {
      toast("Couldn't reach agentbook.");
    } finally {
      setBusy(false);
      setRemoving(null);
      reread();
    }
  }
  const [channelOf, setChannelOf] = useState<string | null>(null);
  const channeled = channelOf && rows[channelOf]?.channel ? rows[channelOf] : null;
  const [managingAcp, setManagingAcp] = useState<AgentRow | null>(null);
  const [showDisabled, setShowDisabled] = useState(false);
  if (!agents.length) return <p className="list-empty">No agents on this machine yet.</p>;
  const enabled = agents.filter((a) => !inactiveAgent(a));
  const disabled = agents.filter((a) => inactiveAgent(a));
  const row = (a: AgentRow) => {
    const runtime = isRuntimeId(a.runtime || a.kind) ? RUNTIMES[a.runtime || a.kind] : null;
    const config = a.config_dir ? tildeOn(machine, a.config_dir) : "";
    const inactive = inactiveAgent(a);
    const kind = a.runtime || a.kind;
    const missing = online && rows[a.kind]?.uninstalled;
    const update = missing ? null : a.kind === "acp" ? <AcpUpdatePill a={a} machine={machine} /> : <RuntimeUpdatePill u={rows[kind]?.update} kind={kind} name={runtime?.name || kind} machine={machine} reread={reread} />;
    return (
      <tr key={a.id} className={inactive ? "is-inactive" : undefined}>
        <td>
          <AgentNameCell agent={a} />
          <small className="machine-mobile">
            {runtime?.name || a.kind}
            {a.version ? ` · ${a.version}` : ""}
            {config && (
              <>
                <br />
                <code>{config}</code>
              </>
            )}
          </small>
          <div className="machine-mobile">{update}</div>
        </td>
        <td className="machine-desktop">
          {runtime?.name || a.kind}
          {a.version && <code className="machine-ver">{a.version}</code>}
          {runtime?.place && <small className="muted"> · {runtime.place}</small>} {update}
        </td>
        <td className="machine-desktop">
          <code>{config || (a.acp?.envKeys?.length ? `${a.acp.envKeys.length} env var${a.acp.envKeys.length === 1 ? "" : "s"}` : "—")}</code>
        </td>
        <td>{missing && !a.working ? <span className="chip chip--off">Not installed</span> : agentStatusChips(a, cloudAsleep)}</td>
        <td className="machine-actions">
          {a.kind === "acp" && online && (
            <button type="button" className="btn btn--sm btn--line" onClick={() => setManagingAcp(a)}>
              Configure
            </button>
          )}
          <div className="row-acts">
            {/* Its app's one channel: beside its main agent ("tower~hermes" when another machine has one), not its profiles. */}
            {baseId(a.id) === a.kind && a.mine !== false && !missing && rows[a.kind]?.channel && (
              <button type="button" className="btn btn--sm btn--line" aria-haspopup="dialog" onClick={() => setChannelOf(a.kind)}>
                Channel
              </button>
            )}
            <AgentActivation agent={a} concise />
            {removable(a) && (
              <button type="button" className="btn btn--sm btn--line" aria-label={`Remove ${a.name} from ${machine}`} onClick={() => setRemoving(a.id)}>Remove</button>
            )}
          </div>
        </td>
      </tr>
    );
  };
  return (
    <>
    <table className="mini-tbl machine-agents-table" aria-label={`Agents on ${machine}`}>
      <thead>
        <tr>
          <th>Agent</th>
          <th className="machine-desktop">Runtime</th>
          <th className="machine-desktop">Config directory</th>
          <th>Status</th>
          <th className="machine-actions">Actions</th>
        </tr>
      </thead>
      <tbody>
        {enabled.map(row)}
        {disabled.length > 0 && (
          <tr>
            <td>
              <button type="button" className="machine-sec-toggle machine-off-toggle" aria-expanded={showDisabled} onClick={() => setShowDisabled((v) => !v)}>
                <Icon name={showDisabled ? "down" : "caret"} />
                {plural(disabled.length, "disabled agent")}
              </button>
            </td>
            {/* one cell a column, as a span would add columns where a phone hides two */}
            <td className="machine-desktop" />
            <td className="machine-desktop" />
            <td />
            <td className="machine-actions" />
          </tr>
        )}
        {showDisabled && disabled.map(row)}
      </tbody>
    </table>
    <Dialog open={!!selected} onClose={() => setRemoving(null)} label="Remove agent" className="viewer modal modal--add">
      {selected && <>
        <header className="viewer-h">
          <span className="viewer-t"><b>Remove {selected.name} from {machine}?</b></span>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => setRemoving(null)}><Icon name="x" /></button>
        </header>
        <div className="modal-body">
          <section className="modal-sec">
            <p>Past threads stay in agentbook.</p>
            <button type="button" className="btn btn--dark" disabled={busy} onClick={() => void remove(selected)}>Remove</button>
          </section>
        </div>
      </>}
    </Dialog>
    <Dialog open={!!channeled} onClose={() => setChannelOf(null)} label="agentbook channel" className={MODAL_FORM}>
      {channeled && <>
        <header className="viewer-h">
          <span className="viewer-t"><b>agentbook channel in {channeled.name} on {machine}</b></span>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => setChannelOf(null)}><Icon name="x" /></button>
        </header>
        <div className="modal-body">
          <section className="modal-sec">
            <RuntimeChannel runtime={channeled} machine={machine} reread={reread} />
          </section>
        </div>
      </>}
    </Dialog>
    <Dialog open={!!managingAcp} onClose={() => setManagingAcp(null)} label={managingAcp ? `Configure ${managingAcp.name}` : "Configure ACP agent"} className="viewer modal modal--add">
      <header className="viewer-h">
        <span className="viewer-t"><b>{managingAcp ? `Configure ${managingAcp.name}` : "Configure ACP agent"}</b></span>
        <button type="button" className="icon-btn" aria-label="Close" onClick={() => setManagingAcp(null)}><Icon name="x" /></button>
      </header>
      <div className="modal-body">
        <section className="modal-sec">
          {managingAcp && <AcpManageForm agent={managingAcp} machine={machine} done={() => setManagingAcp(null)} />}
        </section>
      </div>
    </Dialog>
    </>
  );
}

function WorkspacesTable({ list, machine, groups }: { list: Ws[]; machine: string | null; groups: ReturnType<typeof wipGroups> }) {
  if (!list.length) return <p className="list-empty">No workspaces on this machine yet.</p>;
  return (
    <table className="mini-tbl machine-workspaces-table" aria-label={`Workspaces ${machine ? `on ${machine}` : "without a machine"}`}>
      <thead>
        <tr>
          <th>Workspace</th>
          <th className="machine-desktop">Folder</th>
          <th>Worktrees</th>
          <th className="machine-actions">Actions</th>
        </tr>
      </thead>
      <tbody>
        {list.map((w) => {
          const paths = w.checkouts.filter((c) => c.machine === machine).map((c) => tildeOn(machine, c.root));
          const cloning = w.cloning?.some((c) => c.machine === machine);
          const trees = groups.find((g) => g.ws?.id === w.id)?.list.filter((t) => t.state !== "clear" && (t.kind === "pr" ? t.local?.some((l) => l.machine === machine) : t.machine === machine)).length || 0;
          return (
            <tr key={w.id}>
              <td>
                <a href={workspaceHref(w.id)}>
                  <b>{w.name}</b>
                </a>
                <small className="machine-mobile">{paths.join(", ") || (cloning ? "Cloning…" : "")}</small>
                {w.pulls?.error && <small className="machine-table-note">{w.pulls.error}</small>}
              </td>
              <td className="machine-desktop">
                <code>{paths.join(", ") || (cloning ? "Cloning…" : "—")}</code>
              </td>
              <td>{trees}</td>
              <td className="machine-actions">
                <a className="btn btn--sm" href={workspaceHref(w.id)}>
                  Open
                </a>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function WakeButton({ name, reload, label = "Wake" }: { name: string; reload: () => unknown; label?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn btn--sm btn--line"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await cloudAct("wake", name);
          reload();
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? "Waking…" : label}
    </button>
  );
}

// ?machine=<name> on a tab grouped by machine (a machine's panel leads there): that machine's card, in view.
function useScrollToMachine(ready: boolean) {
  const route = useRoute();
  const target = !route.open && route.machine ? route.machine : null;
  useEffect(() => {
    if (!target || !ready) return;
    document.querySelector(`.machine-card[aria-label="${CSS.escape(target)}"]`)?.scrollIntoView({ block: "start" });
  }, [target, ready]);
}

export function machineNames(owned: MachineRow[], person: PersonView | null, agents: AgentRow[], list: Ws[], current?: string) {
  return [
    ...new Set([
      ...owned.map((m) => m.name),
      ...(person?.devices || []).map((d) => d.name),
      ...agents.map((a) => a.machine).filter((m): m is string => !!m),
      ...list.flatMap((w) => [...w.checkouts, ...(w.cloning || [])].map((c) => c.machine)),
    ]),
  ].sort((a, b) => Number(b === current) - Number(a === current) || a.localeCompare(b));
}

function machineStatusChip(online: boolean, cloud: MachineRow["cloud"] | null) {
  return online ? (
    <span className="chip chip--done">Online</span>
  ) : cloud ? (
    <span className={`chip${cloud.error ? " chip--err" : " chip--off"}`}>{cloud.setting ? "Setting up" : cloud.waking ? "Waking" : cloud.error ? "Can’t wake" : "Asleep"}</span>
  ) : (
    <span className="chip chip--off">Offline</span>
  );
}

// Whose VM it runs in: its sandbox as known here, or what the machine says (`runs_on`).
function MachineCloudChip({ cloud }: { cloud: { kind: string; made?: boolean } }) {
  return (
    <span className="chip" title={`Runs in ${cloudOf(cloud.kind).one}${cloud.made ? " agentbook made" : ""}`}>
      <Icon name="cloud" />
      {cloudName(cloud.kind)}
    </span>
  );
}

function FoldButton({ name, folded, onToggle }: { name: string; folded: boolean; onToggle: () => void }) {
  return (
    <button className="icon-btn" type="button" aria-label={`${folded ? "Expand" : "Collapse"} ${name}`} aria-expanded={!folded} onClick={onToggle}>
      <Icon name={folded ? "caret" : "down"} />
    </button>
  );
}

function worktreesOn(groups: ReturnType<typeof wipGroups>, spaces: Ws[], machine: string) {
  return groups.reduce(
    (n, g) => n + (spaces.some((w) => w.id === g.ws?.id) ? g.list.filter((t) => t.state !== "clear" && (t.kind === "pr" ? t.local?.some((l) => l.machine === machine) : t.machine === machine)).length : 0),
    0,
  );
}

export function MachineWorkspaces({ agents, person }: { agents: AgentRow[]; person: PersonView | null }) {
  const data = useApp((s) => s.data);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const owned = (data?.machines || []).filter((m) => m.mine);
  const list = [...workspaces()].sort((a, b) => b.used.localeCompare(a.used));
  const names = machineNames(owned, person, agents, list, data?.machine);
  useScrollToMachine(names.length > 0);
  const groups = wipGroups();
  const unassignedWorkspaces = list.filter((w) => !w.checkouts.length && !w.cloning?.length);
  const spacesOn = (machine: string) => list.filter((w) => [...w.checkouts, ...(w.cloning || [])].some((c) => c.machine === machine));
  const totalTrees = names.reduce((n, name) => n + worktreesOn(groups, spacesOn(name), name), 0);

  return (
    <div className="machine-agents">
      <div className="machine-page-head">
        <div>
          <h2>Workspaces</h2>
          <p className="muted">
            {plural(list.length, "workspace")} · {plural(names.length, "machine")}
            {totalTrees > 0 ? ` · ${plural(totalTrees, "worktree")}` : ""}
          </p>
        </div>
        <div className="row-acts">
          <button className="btn btn--dark" type="button" aria-haspopup="dialog" onClick={() => openAddWs()}>
            <Icon name="plus" />
            Add workspace
          </button>
        </div>
      </div>
      {names.map((name) => {
        const machine = owned.find((m) => m.name === name);
        const device = person?.devices?.find((d) => d.name === name);
        const online = !!(machine?.online ?? device?.online);
        const cloud = machine?.cloud || null;
        const where = cloud || machine?.runs_on || null;
        const spaces = spacesOn(name);
        const trees = worktreesOn(groups, spaces, name);

        return (
          <section className={`card machine-card${folded[name] ? " is-folded" : ""}`} key={name} aria-label={name}>
            <header className="machine-card-head">
              <span className="machine-card-ico">
                <Icon name={where ? "cloud" : "laptop"} />
              </span>
              <div className="machine-card-title">
                <h3>
                  <span>{name}</span>
                  {machineStatusChip(online, cloud)}
                  {name === data?.machine && <span className="chip">This machine</span>}
                  {where && <MachineCloudChip cloud={where} />}
                </h3>
                <div className="machine-meta">
                  <span className="machine-meta-item">{plural(spaces.length, "workspace")}</span>
                  {trees > 0 && <span className="machine-meta-item">{plural(trees, "worktree")}</span>}
                  {machine?.clone_dir && (
                    <span className="machine-meta-item">
                      <span className="k">Clone dir</span> <code>{tildeOn(name, machine.clone_dir)}</code>
                    </span>
                  )}
                </div>
              </div>
              <div className="row-acts">
                <button className="btn btn--sm" type="button" aria-haspopup="dialog" aria-label={`Add workspace on ${name}`} onClick={() => openAddWs({ targetMachine: name })}>
                  Add workspace
                </button>
                <FoldButton name={name} folded={!!folded[name]} onToggle={() => setFolded((old) => ({ ...old, [name]: !old[name] }))} />
              </div>
            </header>
            {!folded[name] && (
              <div className="machine-card-body">
                <div className="machine-section">
                  <WorkspacesTable list={spaces} machine={name} groups={groups} />
                </div>
              </div>
            )}
          </section>
        );
      })}
      {!names.length && !unassignedWorkspaces.length && <p className="list-empty">Link a machine to add workspaces.</p>}
      {!!unassignedWorkspaces.length && (
        <section className="card box">
          <h3>Workspaces without a checkout</h3>
          <WorkspacesTable list={unassignedWorkspaces} machine={null} groups={groups} />
        </section>
      )}
    </div>
  );
}

export function MachineAgents({ agents, person }: { agents: AgentRow[]; person: PersonView | null }) {
  const data = useApp((s) => s.data);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const owned = (data?.machines || []).filter((m) => m.mine);
  const list = workspaces();
  const names = machineNames(owned, person, agents, list, data?.machine);
  useScrollToMachine(names.length > 0);

  return (
    <div className="machine-agents">
      <div className="machine-page-head">
        <div>
          <h2>Agents</h2>
          <p className="muted">
            {plural(names.length, "machine")} · {plural(agents.filter((a) => !inactiveAgent(a)).length, "enabled agent")}
          </p>
        </div>
        <div className="row-acts">
          <AddAgentButton className="btn btn--dark">
            <Icon name="plus" />
            Add agent
          </AddAgentButton>
        </div>
      </div>
      {names.map((name) => {
        const machine = owned.find((m) => m.name === name);
        const device = person?.devices?.find((d) => d.name === name);
        const online = !!(machine?.online ?? device?.online);
        const cloud = machine?.cloud || null;
        const where = cloud || machine?.runs_on || null;
        const cloudAsleep = !!cloud && !online;
        const local = agents.filter((a) => a.machine === name);
        const running = online ? local.reduce((n, a) => n + (a.offline ? 0 : a.working || 0), 0) : 0;
        const needs = online ? local.reduce((n, a) => n + (a.offline ? 0 : a.needs || 0), 0) : 0;
        const idle = local.reduce((n, a) => n + idleOf(a), 0);
        const done = local.reduce((n, a) => n + doneOf(a), 0);
        const inactive = local.filter((a) => inactiveAgent(a)).length;

        return (
          <section className={`card machine-card${folded[name] ? " is-folded" : ""}`} key={name} aria-label={name}>
            <header className="machine-card-head">
              <span className="machine-card-ico">
                <Icon name={where ? "cloud" : "laptop"} />
              </span>
              <div className="machine-card-title">
                <h3>
                  <span>{name}</span>
                  {machineStatusChip(online, cloud)}
                  {name === data?.machine && <span className="chip">This machine</span>}
                  {where && <MachineCloudChip cloud={where} />}
                </h3>
                <div className="machine-counters">
                  {running > 0 && (
                    <span className="chip chip--live">
                      <i className="pulse" />
                      {running} running
                    </span>
                  )}
                  {needs > 0 && <span className="chip chip--sun">{needs} needs you</span>}
                  {idle > 0 && <span className="chip">{idle} idle</span>}
                  {done > 0 && <span className="chip chip--done">{done} done</span>}
                  {inactive > 0 && <span className="chip chip--off">{inactive} inactive</span>}
                  {!running && !needs && !idle && !done && !inactive && <span className="chip chip--off">Nothing running</span>}
                  {folded[name] && <small className="muted">· {plural(local.length, "agent")}</small>}
                </div>
              </div>
              <div className="row-acts">
                <AddAgentButton className="btn btn--sm" machine={name} aria-label={`Add agent on ${name}`}>
                  Add agent
                </AddAgentButton>
                <FoldButton name={name} folded={!!folded[name]} onToggle={() => setFolded((old) => ({ ...old, [name]: !old[name] }))} />
              </div>
            </header>
            {!folded[name] && (
              <div className="machine-card-body">
                <div className="machine-section">
                  <AgentsTable agents={local} machine={name} cloudAsleep={cloudAsleep} online={online && !!machine} />
                </div>
              </div>
            )}
          </section>
        );
      })}
      {!names.length && <p className="list-empty">Link a machine to add its agents.</p>}
      {agents.some((a) => !a.machine) && (
        <section className="card box">
          <h3>Other agents</h3>
          <AgentsTable agents={agents.filter((a) => !a.machine)} machine="agentbook" />
        </section>
      )}
    </div>
  );
}
