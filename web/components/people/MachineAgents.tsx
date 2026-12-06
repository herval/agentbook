import { useEffect, useState } from "react";
import { RUNTIMES, capsOf, isRuntimeId } from "../../../plugin/shared/runtimes.ts";
import type { RuntimeUpdate } from "../../../plugin/shared/runtimes.ts";
import { connecting, fromNow, inactiveAgent, offlineWhy, tildeOn, workspaces } from "../../lib/agents.ts";
import { getJSON, post } from "../../lib/api.ts";
import { agoText, clock, plural } from "../../lib/format.ts";
import { CLOUD_KINDS, cloudName } from "../../lib/images.ts";
import { go, personHref, setupHref, useRoute, workspaceHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { MachineRow, PersonView, Runtimes } from "../../lib/types.ts";
import type { AgentRow } from "../agents/types.ts";
import { Dialog } from "../Dialog.tsx";
import { ErrorBox } from "../ErrorBox.tsx";
import { Icon } from "../Icon.tsx";
import { AddAgentButton } from "../agents/AddAgentDialog.tsx";
import { AcpManageForm } from "../agents/AcpCatalog.tsx";
import { AgentActivation } from "../agents/AgentList.tsx";
import { AgentNameCell } from "../agents/AgentName.tsx";
import { doneOf, idleOf } from "../agents/words.ts";
import { BoxInvites, LinkedState, MachineDetailsPanel, SignState, cloudAct } from "../machines/Machine.tsx";
import { AddMachine } from "../machines/Setup.tsx";
import { RoutineFormView } from "../routines/RoutineForm.tsx";
import { LinkChips, useRoutineRows } from "../routines/parts.tsx";
import { openRoutineForm, restoreRoutine, routineAgent, routineAgents, runRoutine, setRoutineUi, switchRoutine, useRoutineUi } from "../routines/routines.ts";
import type { RoutineListRow } from "../routines/routines.ts";
import { openAddWs } from "../workspaces/addws.ts";
import { wipGroups } from "../worktrees/wips.ts";
import type { Ws } from "../worktrees/wips.ts";
import { Disconnect, HubSwitch, MeshLine, RetryLinks, SentLine, Unlink } from "./Machines.tsx";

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

// What a machine says of its agents' apps (read.runtimes, plugin/cli/runtime-update.ts): the version each runs, the
// newest out, and an update running there. Read as its Agents table shows, when it has an agent whose app agentbook
// updates, and again every 2 s while an update runs.
function useRuntimeUpdates(machine: string, read: boolean) {
  const [updates, setUpdates] = useState<Record<string, RuntimeUpdate>>({});
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!read) return;
    let alive = true;
    let again: ReturnType<typeof setTimeout>;
    getJSON<Runtimes>(`/api/runtimes?machine=${enc(machine)}`)
      .then((r) => {
        if (!alive || !r) return;
        const next = Object.fromEntries((r.runtimes || []).filter((x) => x.update).map((x) => [x.kind, x.update]));
        setUpdates(next);
        if (Object.values(next).some((u) => u.state === "updating")) again = setTimeout(() => setTick((t) => t + 1), 2000);
      })
      .catch(() => {});
    return () => {
      alive = false;
      clearTimeout(again);
    };
  }, [machine, read, tick]);
  return { updates, reread: () => setTick((t) => t + 1) };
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
  const { updates, reread } = useRuntimeUpdates(machine, online && agents.some((a) => capsOf(a.runtime || a.kind).updates));
  const [managingAcp, setManagingAcp] = useState<AgentRow | null>(null);
  if (!agents.length) return <p className="list-empty">No agents on this machine yet.</p>;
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
        {agents.map((a) => {
          const runtime = isRuntimeId(a.runtime || a.kind) ? RUNTIMES[a.runtime || a.kind] : null;
          const config = a.config_dir ? tildeOn(machine, a.config_dir) : "";
          const inactive = inactiveAgent(a);
          const kind = a.runtime || a.kind;
          const update = a.kind === "acp" ? <AcpUpdatePill a={a} machine={machine} /> : <RuntimeUpdatePill u={updates[kind]} kind={kind} name={runtime?.name || kind} machine={machine} reread={reread} />;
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
              <td>{agentStatusChips(a, cloudAsleep)}</td>
              <td className="machine-actions">
                {a.kind === "acp" && online && (
                  <button type="button" className="btn btn--sm btn--line" onClick={() => setManagingAcp(a)}>
                    Configure
                  </button>
                )}
                <AgentActivation agent={a} concise />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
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

function RoutineTableRow({ x }: { x: RoutineListRow }) {
  const [busy, setBusy] = useState(false);
  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch {
      toast("Couldn’t update this routine. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const state = x.archived ? "Archived" : x.waiting ? "Needs your OK" : x.running ? "Running" : x.failing ? "Failing" : x.off ? "Paused" : "On";
  return (
    <tr>
      <td>
        <a href={x.href}>
          <b>{x.name}</b>
        </a>
        <div className="machine-routine-links">
          <LinkChips links={x.links} />
          {x.tag && <small>{x.tag}</small>}
        </div>
        <small className="machine-mobile">
          {x.when}
          {x.archived?.at ? ` · Archived ${agoText(x.archived.at)}` : ""}
        </small>
      </td>
      <td className="machine-desktop">{x.when}</td>
      <td className="machine-desktop">{x.archived?.at ? agoText(x.archived.at) : x.next ? fromNow(x.next) : x.manual ? "When you run it" : "—"}</td>
      <td>
        <span className={`chip${x.waiting ? " chip--sun" : x.failing ? " chip--err" : x.archived || x.off ? " chip--off" : " chip--done"}`}>{state}</span>
      </td>
      <td className="machine-actions">
        <div className="row-acts">
          {x.archived ? (
            <button className="btn btn--sm" type="button" disabled={busy} onClick={() => void act(() => restoreRoutine(x.r.id))}>
              Restore
            </button>
          ) : x.waiting ? (
            <a className="btn btn--sm btn--dark" href={x.href}>
              Review
            </a>
          ) : x.r?.live_v ? (
            <>
              <button className="icon-btn" type="button" aria-label={`Run ${x.name} now`} disabled={busy || x.running} onClick={() => void act(() => runRoutine(x.r))}>
                <Icon name="play" />
              </button>
              <button className="btn btn--sm" type="button" disabled={busy} onClick={() => void act(() => switchRoutine(x.r.id, !x.r.on))}>
                {x.r.on ? "Pause" : "Enable"}
              </button>
            </>
          ) : (
            <a className="btn btn--sm" href={x.href}>
              Open
            </a>
          )}
        </div>
      </td>
    </tr>
  );
}

function RoutinesTable({ rows, machine, archived = false }: { rows: RoutineListRow[]; machine: string; archived?: boolean }) {
  if (!rows.length) return <p className="list-empty">No routines here yet.</p>;
  return (
    <table className={`mini-tbl machine-routines-table${archived ? " machine-archived-table" : ""}`} aria-label={`${archived ? "Archived routines" : "Routines"} on ${machine}`}>
      <thead>
        <tr>
          <th>{archived ? "Archived routine" : "Routine"}</th>
          <th className="machine-desktop">Schedule</th>
          <th className="machine-desktop">{archived ? "Archived" : "Next run"}</th>
          <th>Status</th>
          <th className="machine-actions">Actions</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((x) => (
          <RoutineTableRow key={x.key} x={x} />
        ))}
      </tbody>
    </table>
  );
}

function RoutinesBlock({ rows, archived, machine, showArchived, onToggleArchived }: { rows: RoutineListRow[]; archived: RoutineListRow[]; machine: string; showArchived: boolean; onToggleArchived: () => void }) {
  return (
    <>
      {rows.length ? <RoutinesTable rows={rows} machine={machine} /> : <p className="list-empty">{archived.length ? "No active routines on this machine." : "No routines here yet."}</p>}
      {archived.length > 0 && (
        <div className="machine-archived-wrap">
          <button type="button" className="machine-archived-toggle" aria-expanded={showArchived} onClick={onToggleArchived}>
            <Icon name={showArchived ? "down" : "caret"} />
            <span>
              {showArchived ? "Hide archived" : "Show archived"} ({archived.length})
            </span>
          </button>
          {showArchived && (
            <div className="machine-archived-panel">
              <RoutinesTable rows={archived} machine={machine} archived />
            </div>
          )}
        </div>
      )}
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

function MachineCliMeta({ machine, online, reload }: { machine: MachineRow; online: boolean; reload: () => unknown }) {
  const [updating, setUpdating] = useState(false);
  const u = machine.update;
  const behind = u?.state === "behind" && !!u.to;
  const canUpdate = behind && online && (u.mode === "auto" || u.mode === "ask");
  const runUpdate = async () => {
    setUpdating(true);
    try {
      const r = await post<{ started?: boolean }>(`/api/machines/${enc(machine.name)}/update`, {});
      if (!r.ok && !r.data.passkey) toast(r.data.error || "Couldn’t start the update.");
      if (r.ok) toast(r.data.started === false ? `${machine.name} has the newest agentbook-cli already.` : `${machine.name} is updating its agentbook-cli. It’s back in a moment.`);
      reload();
    } finally {
      setUpdating(false);
    }
  };
  return (
    <span className="machine-meta-item">
      <span className="k">Plugin</span> <code>v{machine.cli.replace(/^v/, "")}</code>
      {u?.state === "updating" ? (
        <span className="chip chip--sun">Updating to {u.to}…</span>
      ) : canUpdate ? (
        <button type="button" className="machine-update-pill" disabled={updating} onClick={() => void runUpdate()}>
          {updating ? "Updating…" : `Update to ${u.to}`}
        </button>
      ) : behind ? (
        <span className="chip chip--sun" title={online ? `Update available: ${u.to}` : `Updates once ${machine.name} is back online`}>
          {u.to} available
        </span>
      ) : null}
    </span>
  );
}

function WakeButton({ name, reload }: { name: string; reload: () => unknown }) {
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
      {busy ? "Waking…" : "Wake"}
    </button>
  );
}

function machineNames(owned: MachineRow[], person: PersonView | null, agents: AgentRow[], list: Ws[], current?: string) {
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

function MachineCloudChip({ cloud }: { cloud: NonNullable<MachineRow["cloud"]> }) {
  return (
    <span className="chip" title={`Runs in ${cloud.kind === "exe" ? "an exe.dev VM" : "a boat sandbox"}${cloud.made ? " agentbook made" : ""}`}>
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
        const spaces = spacesOn(name);
        const trees = worktreesOn(groups, spaces, name);

        return (
          <section className={`card machine-card${folded[name] ? " is-folded" : ""}`} key={name} aria-label={name}>
            <header className="machine-card-head">
              <span className="machine-card-ico">
                <Icon name={cloud ? "cloud" : "laptop"} />
              </span>
              <div className="machine-card-title">
                <h3>
                  <span>{name}</span>
                  {machineStatusChip(online, cloud)}
                  {name === data?.machine && <span className="chip">This machine</span>}
                  {cloud && <MachineCloudChip cloud={cloud} />}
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
                <Icon name={cloud ? "cloud" : "laptop"} />
              </span>
              <div className="machine-card-title">
                <h3>
                  <span>{name}</span>
                  {machineStatusChip(online, cloud)}
                  {name === data?.machine && <span className="chip">This machine</span>}
                  {cloud && <MachineCloudChip cloud={cloud} />}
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

export function MachineDetails({ agents, person, reload }: { agents: AgentRow[]; person: PersonView | null; reload: () => unknown }) {
  const data = useApp((s) => s.data);
  const username = useApp((s) => s.me?.username);
  const route = useRoute();
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const targetMachine = !route.open && route.machine ? route.machine : null;

  useEffect(() => {
    if (!targetMachine) return;
    setFolded((old) => (old[targetMachine] ? { ...old, [targetMachine]: false } : old));
    const el = document.querySelector(`.machine-card[aria-label="${CSS.escape(targetMachine)}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [targetMachine]);

  const owned = (data?.machines || []).filter((m) => m.mine);
  const list = workspaces();
  const names = machineNames(owned, person, agents, list, data?.machine);
  const onlineCount = names.filter((name) => {
    const m = owned.find((x) => x.name === name);
    const d = person?.devices?.find((x) => x.name === name);
    return !!(m?.online ?? d?.online);
  }).length;
  // Each machine's role (design/hubs-and-spokes.md), on its card: by its id on your account.
  const hubs = person?.hubs && person.hubs.machines.length > 1 ? person.hubs : null;
  const idOf = (name: string) => hubs?.machines.find((m) => m.name === name)?.id || null;

  return (
    <div className="machine-agents">
      <div className="machine-page-head">
        <div>
          <h2>Machines</h2>
          <p className="muted">
            {plural(names.length, "machine")} · {onlineCount} online
          </p>
          {hubs && (
            <p className="muted" data-hubs-note>
              {hubs.here === "spoke"
                ? "This machine is a spoke: its page keeps only its own threads. Change roles on a hub's page."
                : hubs.signed
                  ? "A hub gets every machine's threads and work; a spoke keeps only its own. A new machine is a spoke until you make it a hub."
                  : "No hub picked yet: every page gets your machines' threads, without their work. Pick Hub on the machine that should keep everything; the others become spokes."}
            </p>
          )}
        </div>
        <div className="row-acts">
          <a className="btn btn--dark" href={setupHref(username, "machine")}>
            <Icon name="plus" />
            Add machine
          </a>
        </div>
      </div>
      {/* Whether this page's machine syncs your others through agentbook's relay; when it doesn't, why, since when,
          and Retry. The left nav's Machines "!" leads here. */}
      {person?.mesh && <MeshLine s={person.mesh} reload={reload} />}
      <BoxInvites />
      {names.map((name) => {
        const machine = owned.find((m) => m.name === name);
        const device = person?.devices?.find((d) => d.name === name);
        const online = !!(machine?.online ?? device?.online);
        const cloud = machine?.cloud || null;
        const local = agents.filter((a) => a.machine === name);
        const spaces = list.filter((w) => [...w.checkouts, ...(w.cloning || [])].some((c) => c.machine === name));
        const waiting = machine?.waiting || 0;
        const hasMeta = !!(machine?.os || machine?.cli || (machine?.seen && !online));
        const runsDoor = person?.door?.machine === name && (person.door.state === "up" || person.door.state === "elsewhere");
        const hubId = idOf(name);

        return (
          <section className={`card machine-card${folded[name] ? " is-folded" : ""}`} key={name} aria-label={name}>
            <header className="machine-card-head">
              <span className="machine-card-ico">
                <Icon name={cloud ? "cloud" : "laptop"} />
              </span>
              <div className="machine-card-title">
                <h3>
                  <span>{name}</span>
                  {machineStatusChip(online, cloud)}
                  {name === data?.machine && <span className="chip">This machine</span>}
                  {cloud && <MachineCloudChip cloud={cloud} />}
                  {runsDoor && (
                    <span className="chip" title="People on other agentbooks reach you through this machine: your invite link points here.">
                      Contacts reach you here
                    </span>
                  )}
                  {device?.linked ? <LinkedState name={device.name} linked={device.linked} then={reload} /> : device?.signs != null && name !== data?.machine ? <SignState name={device.name} signs={device.signs} here={!!device.server_here} then={reload} /> : null}
                </h3>
                {hasMeta && (
                  <div className="machine-meta">
                    {machine?.os && (
                      <span className="machine-meta-item">
                        <span className="k">OS</span> {machine.os}
                      </span>
                    )}
                    {machine?.cli && <MachineCliMeta machine={machine} online={online} reload={reload} />}
                    {machine?.seen && !online && <span className="machine-meta-item muted">Last seen {agoText(machine.seen)}</span>}
                  </div>
                )}
                {cloud?.login && !online && (
                  <div className="live live--step">
                    <i className="pulse" />
                    <a href={cloud.login.url} target="_blank" rel="noreferrer">
                      <b>Say yes to {cloud.login.code}</b>
                    </a>
                    <span className="live-n">on the sign-in page, and {name} is On a moment later</span>
                  </div>
                )}
                <div className="machine-counters">
                  {waiting > 0 && <span className="chip chip--sun">{waiting} waiting</span>}
                  <small className="muted">
                    {plural(local.length, "agent")} · {plural(spaces.length, "workspace")}
                  </small>
                  {device && <SentLine d={device} />}
                </div>
              </div>
              <div className="row-acts">
                {hubs && hubId && <HubSwitch hubs={hubs} id={hubId} reload={reload} />}
                {cloud && !online && !cloud.waking && <WakeButton name={name} reload={reload} />}
                {device && (device.linked ? <Unlink d={device} reload={reload} /> : <Disconnect d={device} reload={reload} />)}
                <FoldButton name={name} folded={!!folded[name]} onToggle={() => setFolded((old) => ({ ...old, [name]: !old[name] }))} />
              </div>
            </header>
            {!folded[name] && (
              <div className="machine-card-body">
                <div className="machine-section">
                  {machine ? <MachineDetailsPanel name={name} /> : <p className="list-empty">No details available for this machine yet.</p>}
                </div>
              </div>
            )}
          </section>
        );
      })}
      {!names.length && <p className="list-empty">Link a machine to manage its details and access.</p>}
      {!!person?.not_linked?.length && (
        <section className="card box" data-not-linked>
          <h3>Not linked</h3>
          <ul className="rows">
            {person.not_linked.map((m) => (
              <li key={m.id}>
                <span>
                  <b>{m.name}</b>
                  <small>
                    {/[.!?]$/.test(m.why) ? m.why : `${m.why}.`}
                    {m.seen ? ` Last heard from ${agoText(m.seen)}.` : ""}
                    {m.linked_at ? ` Last linked ${agoText(m.linked_at)}.` : ""}
                    {m.gave_up ? " agentbook stopped trying: Retry tries again." : ""}
                  </small>
                </span>
                {person.mesh && <RetryLinks reload={reload} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      {person?.iroh_why && <p className="muted">This machine: {person.iroh_why}.</p>}
      <Dialog open={route.open === "machine"} onClose={() => go(personHref(username, "machines"))} label="Add machine" className="viewer modal modal--add">
        <header className="viewer-h">
          <b className="viewer-t">Add machine</b>
          <button className="icon-btn" type="button" aria-label="Close" onClick={() => go(personHref(username, "machines"))}>
            <Icon name="x" />
          </button>
        </header>
        <div className="modal-body">
          <section className="modal-sec">
            <AddMachine username={username} none stayHere />
            {data?.connectors?.some((c) => CLOUD_KINDS.includes(c.kind) && !c.off) && (
              <p>
                <a className="btn" href="#/workspaces/new?cloud=">
                  Create a cloud machine
                </a>
              </p>
            )}
          </section>
        </div>
      </Dialog>
    </div>
  );
}

export function MachineRoutines({ agents, person }: { agents: AgentRow[]; person: PersonView | null }) {
  const data = useApp((s) => s.data);
  const { rows, gone, reading } = useRoutineRows();
  const form = useRoutineUi((s) => s.form);
  const [formTarget, setFormTarget] = useState<{ machine?: string } | null>(null);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [showArchived, setShowArchived] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!form && formTarget) setFormTarget(null);
  }, [form, formTarget]);

  const owned = (data?.machines || []).filter((m) => m.mine);
  const list = workspaces();
  const names = machineNames(owned, person, agents, list, data?.machine);
  const routineMachine = (x: RoutineListRow) => {
    const agent = x.r ? routineAgent(x.r) : x.links.find((l) => l.kind === "agent")?.id;
    return agents.find((a) => a.id === agent)?.machine || null;
  };
  const archivedSorted = [...gone].sort((a, b) => (b.archived?.at || "").localeCompare(a.archived?.at || ""));
  const unassignedRoutines = rows.filter((x) => !routineMachine(x));
  const unassignedArchived = archivedSorted.filter((x) => !routineMachine(x));
  const totalReview = rows.filter((r) => r.waiting).length;
  const newRoutine = (machine?: string) => {
    setFormTarget(machine ? { machine } : {});
    openRoutineForm(null, machine ? { agent: routineAgents().find((a) => a.machine === machine)?.id } : undefined);
  };
  const closeForm = () => {
    setRoutineUi({ form: null });
    setFormTarget(null);
  };
  const dialogLabel = formTarget?.machine ? `New routine on ${formTarget.machine}` : "New routine";

  return (
    <div className="machine-agents">
      <div className="machine-page-head">
        <div>
          <h2>Routines</h2>
          <p className="muted">
            {plural(rows.length, "routine")}
            {totalReview > 0 ? ` · ${totalReview} needs OK` : ""}
            {archivedSorted.length > 0 ? ` · ${archivedSorted.length} archived` : ""} · {plural(names.length, "machine")}
          </p>
        </div>
        <div className="row-acts">
          <button className="btn btn--dark" type="button" disabled={!routineAgents().length} onClick={() => newRoutine()}>
            <Icon name="plus" />
            Add routine
          </button>
        </div>
      </div>
      {names.map((name) => {
        const machine = owned.find((m) => m.name === name);
        const device = person?.devices?.find((d) => d.name === name);
        const online = !!(machine?.online ?? device?.online);
        const cloud = machine?.cloud || null;
        const routines = rows.filter((x) => routineMachine(x) === name);
        const archived = archivedSorted.filter((x) => routineMachine(x) === name);
        const reviewCount = routines.filter((r) => r.waiting).length;
        const runningCount = routines.filter((r) => r.running).length;
        const failingCount = routines.filter((r) => r.failing).length;

        return (
          <section className={`card machine-card${folded[name] ? " is-folded" : ""}`} key={name} aria-label={name}>
            <header className="machine-card-head">
              <span className="machine-card-ico">
                <Icon name={cloud ? "cloud" : "laptop"} />
              </span>
              <div className="machine-card-title">
                <h3>
                  <span>{name}</span>
                  {machineStatusChip(online, cloud)}
                  {name === data?.machine && <span className="chip">This machine</span>}
                  {cloud && <MachineCloudChip cloud={cloud} />}
                </h3>
                <div className="machine-counters">
                  {reviewCount > 0 && <span className="chip chip--sun">{reviewCount} needs OK</span>}
                  {runningCount > 0 && (
                    <span className="chip chip--live">
                      <i className="pulse" />
                      {runningCount} running
                    </span>
                  )}
                  {failingCount > 0 && <span className="chip chip--err">{failingCount} failing</span>}
                  <small className="muted">
                    {plural(routines.length, "routine")}
                    {archived.length > 0 ? ` · ${archived.length} archived` : ""}
                  </small>
                </div>
              </div>
              <div className="row-acts">
                <button className="btn btn--sm" type="button" aria-label={`Add routine on ${name}`} disabled={!routineAgents().some((a) => a.machine === name)} onClick={() => newRoutine(name)}>
                  Add routine
                </button>
                <FoldButton name={name} folded={!!folded[name]} onToggle={() => setFolded((old) => ({ ...old, [name]: !old[name] }))} />
              </div>
            </header>
            {!folded[name] && (
              <div className="machine-card-body">
                <div className="machine-section">
                  <RoutinesBlock rows={routines} archived={archived} machine={name} showArchived={!!showArchived[name]} onToggleArchived={() => setShowArchived((old) => ({ ...old, [name]: !old[name] }))} />
                </div>
              </div>
            )}
          </section>
        );
      })}
      {!names.length && !unassignedRoutines.length && !unassignedArchived.length && <p className="list-empty">Link a machine to add routines.</p>}
      {reading && <p className="muted">Reading your agents’ routines…</p>}
      {(unassignedRoutines.length > 0 || unassignedArchived.length > 0) && (
        <section className="card box">
          <h3>Other routines</h3>
          <RoutinesBlock rows={unassignedRoutines} archived={unassignedArchived} machine="agentbook" showArchived={!!showArchived.__other} onToggleArchived={() => setShowArchived((old) => ({ ...old, __other: !old.__other }))} />
        </section>
      )}
      <Dialog open={!!formTarget && !!form && !form.rid} onClose={closeForm} label={dialogLabel} className="viewer modal modal--add">
        <header className="viewer-h">
          <b className="viewer-t">{dialogLabel}</b>
          <button className="icon-btn" type="button" aria-label="Close" onClick={closeForm}>
            <Icon name="x" />
          </button>
        </header>
        <div className="modal-body">
          <div className="modal-sec">
            <RoutineFormView machine={formTarget?.machine} />
          </div>
        </div>
      </Dialog>
    </div>
  );
}
