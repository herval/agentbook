// Your profile's Machines tab: a card per machine, two to a row. Each says whether it's on and whether it's a hub;
// how many agents, workspaces and threads it has, each opening that tab at it; what needs you there (a yellow row)
// and what's under way (a grey one); and one line of facts. What it lets this page do, what it did, what waits for it
// and its sandbox open in a sheet (machines/MachineSheet.tsx), as ?machine=<name>&open=<tab>.
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { RUNTIMES, isRuntimeId } from "../../../plugin/shared/runtimes.ts";
import { inactiveAgent, tildeOn, workspaces } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { agoText, plural } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { cloudName, cloudOf } from "../../lib/images.ts";
import { go, personHref, setupHref, useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { DeviceRow, HubsView, MachineRow, PersonView } from "../../lib/types.ts";
import type { AgentRow } from "../agents/types.ts";
import { Icon } from "../Icon.tsx";
import { Menu } from "../Menu.tsx";
import { Act, BoxInvites, SignState, cloudAct } from "../machines/Machine.tsx";
import type { MachineFull } from "../machines/Machine.tsx";
import { MachineSheet, TakeBack, hasPeople, isSheetTab } from "../machines/MachineSheet.tsx";
import type { SheetTab } from "../machines/MachineSheet.tsx";
import { AddMachineDialog } from "../machines/AddMachineDialog.tsx";
import { UnlinkMachine } from "../machines/UnlinkMachine.tsx";
import { kindWords, osWords } from "../machines/words.ts";
import { WakeButton, machineNames } from "./MachineAgents.tsx";
import { Disconnect, HubSwitch, MeshLine, RemoveMachine, RetryLinks, Unlink } from "./Machines.tsx";

const enc = encodeURIComponent;
const num = (n: number) => n.toLocaleString("en-US");
// A date on a card: "Oct 13", with its year only when it isn't this one.
const shortDay = (iso: string) => {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
};

// Changes one machine has that a hub of yours lacks yet (its `sent`), on the hub's card; on the machine's own when
// the hub isn't one of these cards.
type Lag = { other: string; n: number };

export function MachineDetails({ agents, person, reload }: { agents: AgentRow[]; person: PersonView | null; reload: () => unknown }) {
  const data = useApp((s) => s.data);
  const username = useApp((s) => s.me?.username);
  const route = useRoute();
  const owned = (data?.machines || []).filter((m) => m.mine);
  const list = workspaces();
  const names = machineNames(owned, person, agents, list, data?.machine);
  const targetMachine = !route.open && route.machine ? route.machine : null;
  const sheetOf = isSheetTab(route.open) ? route.machine : null;

  useEffect(() => {
    if (!targetMachine) return;
    document.querySelector(`.machine-card[aria-label="${CSS.escape(targetMachine)}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [targetMachine, names.length]);

  const deviceOf = (name: string) => person?.devices?.find((d) => d.name === name);
  const onlineOf = (name: string) => !!(owned.find((m) => m.name === name)?.online ?? deviceOf(name)?.online);
  const onlineCount = names.filter(onlineOf).length;
  // Each machine's role (design/hubs-and-spokes.md), on its card: by its id on your account.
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
  const close = () => go(`${personHref(username, "machines")}?machine=${enc(sheetOf || "")}`);

  return (
    <div className="machine-agents mc-tab">
      <div className="machine-page-head">
        <div>
          <h2>Machines</h2>
          <p className="muted">
            {plural(names.length, "machine")}, {onlineCount} online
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
      {names.length > 0 && (
        <div className="mc-grid">
          {names.map((name) => (
            <MachineCard
              key={name}
              name={name}
              machine={owned.find((m) => m.name === name) || null}
              device={deviceOf(name) || null}
              here={name === data?.machine}
              local={agents.filter((a) => a.machine === name)}
              spaces={list.filter((w) => [...w.checkouts, ...(w.cloning || [])].some((c) => c.machine === name)).length}
              connection={person?.connection?.machine === name && (person.connection.state === "up" || person.connection.state === "elsewhere")}
              hubs={hubs}
              hubId={idOf(name)}
              lacks={lacks.get(name) || []}
              strays={strays.get(name) || []}
              onlineOf={onlineOf}
              sheet={sheetOf === name ? (route.open as SheetTab) : null}
              closeSheet={close}
              reload={reload}
            />
          ))}
        </div>
      )}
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
                {person.mesh && (
                  <div className="row-acts">
                    <RetryLinks reload={reload} />
                    <RemoveMachine m={m} reload={reload} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {person?.iroh_why && <p className="muted">This machine: {person.iroh_why}.</p>}
      <AddMachineDialog open={route.open === "machine"} username={username} onClose={() => go(personHref(username, "machines"))} />
    </div>
  );
}

// A row on a card: yellow (`sun`) for what needs you, grey for what's under way.
type Row = { key: string; sun?: boolean; icon: Parameters<typeof Icon>[0]["name"]; title: ReactNode; small?: ReactNode; act?: ReactNode };

function MachineCard({ name, machine, device, here, local, spaces, connection, hubs, hubId, lacks, strays, onlineOf, sheet, closeSheet, reload }: {
  name: string;
  machine: MachineRow | null;
  device: DeviceRow | null;
  here: boolean;
  local: AgentRow[];
  spaces: number;
  connection: boolean;
  hubs: HubsView | null;
  hubId: string | null;
  lacks: Lag[];
  strays: Lag[];
  onlineOf: (name: string) => boolean;
  sheet: SheetTab | null;
  closeSheet: () => void;
  reload: () => unknown;
}) {
  const username = useApp((s) => s.me?.username);
  const online = !!(machine?.online ?? device?.online);
  // What its card and sheet show beyond the chrome's row: its threads, its runtimes, its gate and log, what waits.
  const L = useLoad<MachineFull>(machine ? `/api/machines/${enc(name)}` : null, machine?.online ?? null);
  const m = L.data;
  const again = () => {
    reload();
    void L.reload();
  };
  const cloud = machine?.cloud || null;
  // Whose VM it is, when it's a cloud provider's: the sandbox known here, or what the machine says.
  const where = cloud || machine?.runs_on || null;
  const [leaving, setLeaving] = useState(false);
  const seen = machine?.seen || device?.last_seen;
  const linked = device?.linked;
  const u = m?.update || machine?.update;
  const mine = `${personHref(username, "machines")}?machine=${enc(name)}`;
  const open = (t: SheetTab) => go(`${mine}&open=${t}`);

  const state = online ? "Online" : cloud ? (cloud.setting ? "Setting up" : cloud.waking ? "Waking" : cloud.error ? "Can't wake" : "Asleep") : seen ? `Offline, last seen ${agoText(seen)}` : "Offline";
  const head = (
    <>
      <span className="mc-ico">
        <Icon name={where ? "cloud" : "laptop"} />
      </span>
      <div className="mc-name">
        <b>{name}</b>
        <div className="mc-state">
          <i className={`mc-dot${online ? "" : cloud?.error ? " mc-dot--bad" : " mc-dot--off"}`} />
          {state}
          {here && (
            <>
              <span className="sep">·</span>This machine
            </>
          )}
          {where && (
            <>
              <span className="sep">·</span>
              <span data-cloud={where.kind} title={`Runs in ${cloudOf(where.kind).one}${cloud?.made ? " agentbook made" : ""}`}>
                {cloudName(where.kind)}
              </span>
            </>
          )}
        </div>
      </div>
    </>
  );

  const rows: Row[] = [];
  // What needs you.
  if (cloud?.login && !online)
    rows.push({
      key: "login",
      sun: true,
      icon: "key",
      title: (
        <a href={cloud.login.url} target="_blank" rel="noreferrer">
          Say yes to {cloud.login.code}
        </a>
      ),
      small: `on the sign-in page, and ${name} is on a moment later`,
    });
  if (cloud && !online && !cloud.waking && cloud.error) rows.push({ key: "wake", sun: true, icon: "alert", title: "Couldn't wake it", small: cloud.error, act: <WakeButton name={name} reload={again} label="Try again" /> });
  if (u?.state === "failed")
    rows.push({
      key: "update",
      sun: true,
      icon: "alert",
      title: `Couldn't update agentbook-cli to ${u.to}`,
      small: u.error || "It didn't say why.",
      act: (u.mode === "auto" || u.mode === "ask") && online ? <UpdateCli name={name} reload={again} label="Try again" /> : null,
    });
  const broken = Object.entries(m?.drivers || {}).filter(([id, h]) => h.enabled !== false && h.error && local.some((a) => !inactiveAgent(a) && (a.runtime || a.kind) === id));
  if (broken.length) {
    const hit = local.filter((a) => !inactiveAgent(a) && broken.some(([id]) => (a.runtime || a.kind) === id));
    rows.push({
      key: "drivers",
      sun: true,
      icon: "alert",
      title: hit.length === 1 ? `${hit[0].name} can't start a thread` : `${hit.length} agents can't start a thread`,
      // "Claude Agent refused the key: …" says whose already; "Codex isn't installed here" too.
      small: broken
        .map(([id, h]) => {
          const who = isRuntimeId(id) ? RUNTIMES[id].name : id;
          const e = String(h.error).replace(/\.$/, "");
          return e.toLowerCase().startsWith(who.toLowerCase()) ? e : `${who}: ${e}`;
        })
        .join(" · "),
      act: (
        <a className="btn btn--sm btn--line" href={`${personHref(username, "agents")}?machine=${enc(name)}`}>
          Fix in Agents
        </a>
      ),
    });
  }
  if (device && !linked && device.signs === false && !device.server_here && !here)
    rows.push({ key: "sign", sun: true, icon: "key", title: "It takes nothing that can run something yet", small: "Not until it keeps your passkeys.", act: <SignState name={name} signs={false} here={false} then={again} /> });
  if (linked?.iroh && !linked.path && linked.why) rows.push({ key: "iroh", sun: true, icon: "alert", title: "Not connected to this machine", small: `${linked.why}${linked.linked_at ? ` They last linked ${agoText(linked.linked_at)}.` : ""}` });
  else if (linked?.why) rows.push({ key: "why", icon: "alert", title: "It sends this machine only", small: linked.why });
  if (linked && !linked.takes && linked.url)
    rows.push({
      key: "vouch",
      sun: true,
      icon: "key",
      title: `This machine doesn't take what you sign on ${name}'s page`,
      small: "It took your passkeys there as they linked; they were all taken off since.",
      act: (
        <Act className="btn btn--sm btn--line" run={async () => ((await post(`/api/mesh/${enc(name)}/vouch`, {})).ok && toast(`This machine takes what you sign on ${name}'s page now.`), again())}>
          Sign once
        </Act>
      ),
    });
  if (m?.gate?.waiting) rows.push({ key: "ok", sun: true, icon: "clock", title: `${plural(m.gate.waiting, "command")} wait for an OK on ${name}`, small: "agentbook-cli asks there first for these." });
  // What's under way.
  const waiting = m?.waiting || [];
  for (const c of waiting.slice(0, waiting.length > 2 ? 1 : 2))
    rows.push({ key: `w-${c.cid}`, icon: "clock", title: `${kindWords(c.kind)} waits for it`, small: `sent ${agoText(c.at)}${online ? "" : ", for once it's back"}`, act: <TakeBack name={name} cid={c.cid} reload={again} /> });
  if (waiting.length > 2)
    rows.push({
      key: "w-more",
      icon: "clock",
      title: `and ${waiting.length - 1} more wait for it`,
      act: (
        <button type="button" className="btn btn--sm btn--line" onClick={() => open("waiting")}>
          See them
        </button>
      ),
    });
  else if (!m && machine?.waiting) rows.push({ key: "w-n", icon: "clock", title: `${plural(machine.waiting, "command")} wait for it` });
  for (const l of lacks)
    rows.push({
      key: `lag-${l.other}`,
      icon: "sync",
      title: `${num(l.n)} ${l.n === 1 ? "change" : "changes"} from ${l.other} ${l.n === 1 ? "isn't" : "aren't"} here yet`,
      small: !online ? "They go over once it's back." : !onlineOf(l.other) ? `They come over once ${l.other} is back.` : "They're on their way.",
    });
  for (const l of strays) rows.push({ key: `stray-${l.other}`, icon: "sync", title: `${num(l.n)} ${l.n === 1 ? "change" : "changes"} not on ${l.other} yet` });
  if (u?.state === "updating") rows.push({ key: "updating", icon: "sync", title: `Updating agentbook-cli to ${u.to}` });
  else if (u?.state === "behind" && u.to)
    rows.push({
      key: "behind",
      icon: "sync",
      title: `agentbook-cli ${u.to} is out`,
      small: u.mode === "auto" ? "It updates itself once no agent is mid-turn." : u.mode === "ask" ? "It updates when you say." : u.mode === "off" ? "Updates are off on it: agentbook-cli update auto there turns them on." : `It isn't updated from here: ${u.why || "it didn't say why"}.`,
      act: (u.mode === "auto" || u.mode === "ask") && online ? <UpdateCli name={name} reload={again} label={u.mode === "auto" ? "Update now" : "Update"} /> : null,
    });
  if (cloud && !online && cloud.waking) rows.push({ key: "waking", icon: "sync", title: "Waking it", small: cloud.error || undefined });
  else if (cloud && !online && !cloud.error && !cloud.login) rows.push({ key: "asleep", icon: "cloud", title: "Asleep", small: "agentbook wakes it when you send it something.", act: <WakeButton name={name} reload={again} /> });

  // One line of facts.
  const facts: ReactNode[] = [];
  if (machine?.os) facts.push(<span title={machine.os}>{osWords(machine.os)}</span>);
  if (machine?.cli)
    facts.push(
      <span>
        agentbook-cli <code>{machine.cli.replace(/^v/, "")}</code>
        {u?.mode === "auto" ? ", updates itself" : u?.mode === "ask" ? ", updates when you say" : u?.mode === "off" ? ", updates off" : u?.mode === "none" ? <span title={u.why || undefined}>, not updated from here</span> : null}
      </span>,
    );
  const clones = m?.clone_dir || machine?.clone_dir;
  if (clones)
    facts.push(
      <span>
        clones into <code>{tildeOn(name, clones)}</code>
      </span>,
    );
  if (connection) facts.push(<span title="People on other agentbooks reach you through this machine: your invite link points here.">contacts reach you here</span>);
  // Your primary (server/primary.ts): who fills in while the one you picked is away, and one that stands in unpicked.
  const pv = hubs?.primary;
  const hubName = (mid: string | null) => hubs?.machines.find((x) => x.id === mid)?.name || "another hub";
  if (pv && hubId) {
    if (pv.acting === hubId && pv.chosen !== hubId) facts.push(<span title="Connects your contacts, syncs your connectors and reads your pull requests until your primary is back.">acting as your primary while {hubName(pv.chosen)} is away</span>);
    else if (pv.chosen === hubId && pv.acting && pv.acting !== hubId) facts.push(<span title="It takes them back once it has been back for two minutes.">away: {hubName(pv.acting)} acts as your primary</span>);
    else if (pv.chosen === hubId && !pv.picked) facts.push(<span title="Your list of hubs names no primary yet, so this one stands in. Press Primary to keep it.">primary, picked for you</span>);
  }
  if (linked?.url && !here)
    facts.push(
      <span>
        its own page at{" "}
        <a href={linked.url} target="_blank" rel="noreferrer">
          {linked.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}
        </a>
      </span>,
    );
  else if (device?.server_here && !here) facts.push(<span title="It runs its own agentbook page, and takes what that page sends without your passkey">runs its own page</span>);
  else if (linked && !linked.url) facts.push(<span title={`${name} has no page of its own: it takes what you sign on this page, and takes your passkeys here as you first steer it`}>no page of its own</span>);
  if (linked?.url && !linked.signs) facts.push(<span title={`${name} takes what you sign on this page once it has your passkeys here, which it takes by itself as they link or as you first steer it from here`}>not yet taking what you sign here</span>);
  if (device?.signs && !linked) facts.push(<span title="It takes a start, a message or an Allow only when your passkey signs it">takes only what you sign</span>);
  if (linked)
    facts.push(
      <span>
        linked{linked.linked_at ? ` ${shortDay(linked.linked_at)}` : ""}
        {linked.iroh ? <span title={linked.path === "relay" ? "The two machines can't reach each other directly, so what they say goes through the iroh relay, which can't read it" : "They talk over iroh, encrypted between the two machines"}>, over iroh{linked.path === "direct" ? ", direct" : linked.path ? ", relayed" : ""}</span> : null}
      </span>,
    );
  else if (m?.since) facts.push(<span>logged in {shortDay(m.since)}</span>);

  const audit = m?.audit || [];
  const refused = audit.filter((l) => l.outcome === "refused").length;
  const wake = cloud && !online && !cloud.waking && !cloud.error;
  const more = device || wake;
  // One whose VM you could delete as it goes: not this page's own machine, your seat on someone else's, or one whose VM
  // is gone already.
  const vm = !!m && !!where && !here && !cloud?.shared && !cloud?.gone;

  return (
    <section className="card machine-card mc-card" aria-label={name}>
      <div className="mc-top">
        {head}
        {hubs && hubId && <HubSwitch hubs={hubs} id={hubId} reload={again} />}
      </div>
      <div className="mc-stats">
        <a className="mc-stat" href={`${personHref(username, "agents")}?machine=${enc(name)}`}>
          <b>{num(local.length)}</b>
          <span>{local.length === 1 ? "agent" : "agents"}</span>
        </a>
        <a className="mc-stat" href={`${personHref(username, "workspaces")}?machine=${enc(name)}`}>
          <b>{num(spaces)}</b>
          <span>{spaces === 1 ? "workspace" : "workspaces"}</span>
        </a>
        <div className="mc-stat" title={`Threads ${name}'s own agents ran. A hub keeps your other machines' threads too, but they count on the machine that ran them.`}>
          <b>{m ? num(m.posts || 0) : "–"}</b>
          <span>{m?.posts === 1 ? "thread it ran" : "threads it ran"}</span>
        </div>
      </div>
      {rows.length > 0 && (
        <ul className="mc-rows">
          {rows.map((r) => (
            <li key={r.key} className={`mc-row${r.sun ? " mc-row--sun" : ""}`}>
              <Icon name={r.icon} />
              <span>
                <b>{r.title}</b>
                {r.small && <small>{r.small}</small>}
              </span>
              {r.act}
            </li>
          ))}
        </ul>
      )}
      {facts.length > 0 && (
        <div className="mc-facts">
          {facts.map((f, i) => (
            <span key={i}>{f}</span>
          ))}
        </div>
      )}
      {(m || more) && (
        <div className="mc-foot">
          {m && (
            <>
              <button type="button" className="mc-link" onClick={() => open("access")}>
                <Icon name="lock" />
                Access
              </button>
              <button type="button" className="mc-link" onClick={() => open("activity")}>
                <Icon name="history" />
                Activity <span className="n">{audit.length}</span>
                {refused > 0 && <span className="n bad">{refused} refused</span>}
              </button>
              {(cloud || hasPeople(m)) && (
                <button type="button" className="mc-link" onClick={() => open(cloud ? "sandbox" : "people")}>
                  <Icon name={cloud ? "cloud" : "group"} />
                  {cloud ? cloudOf(cloud.kind).tab : m.cloud?.shared ? "Your seat" : "People"}
                </button>
              )}
            </>
          )}
          {more && (
            <Menu className="cn-more mc-more-menu" menuClass="fb-menu cn-more-menu" label={`More for ${name}`} title="More" button={<Icon name="dots" />}>
              {(close) => (
                <>
                  {wake && (
                    <button
                      type="button"
                      className="fb-row"
                      onClick={async () => {
                        close();
                        await cloudAct("wake", name);
                        again();
                      }}
                    >
                      <Icon name="sync" />
                      Wake it now
                    </button>
                  )}
                  {device && vm ? (
                    <button
                      type="button"
                      className="fb-row fb-row--warn"
                      onClick={() => {
                        close();
                        setLeaving(true);
                      }}
                    >
                      {device.linked ? "Unlink" : "Disconnect"}
                    </button>
                  ) : device ? (
                    device.linked ? <Unlink d={device} reload={again} className="fb-row fb-row--warn" /> : <Disconnect d={device} reload={again} className="fb-row fb-row--warn" />
                  ) : null}
                </>
              )}
            </Menu>
          )}
        </div>
      )}
      {device && vm && <UnlinkMachine open={leaving} d={device} m={m} cloud={cloud} runsOn={machine?.runs_on} reload={again} onClose={() => setLeaving(false)} />}
      {m && (
        <MachineSheet
          m={m}
          tab={sheet}
          head={head}
          onTab={(t) => go(`${mine}&open=${t}`)}
          onClose={closeSheet}
          reload={again}
        />
      )}
    </section>
  );
}

function UpdateCli({ name, reload, label }: { name: string; reload: () => unknown; label: string }) {
  return (
    <Act
      className="btn btn--sm btn--line"
      run={async () => {
        const r = await post<{ started?: boolean }>(`/api/machines/${enc(name)}/update`, {});
        if (!r.ok && !r.data.passkey) toast(r.data.error || "Couldn't start the update.");
        if (r.ok) toast(r.data.started === false ? `${name} has the newest agentbook-cli already.` : `${name} is updating agentbook-cli. It's back in a moment.`);
        reload();
      }}
    >
      {label}
    </Act>
  );
}
