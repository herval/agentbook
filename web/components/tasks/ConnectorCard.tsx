// A connector of yours, on Connectors: one full-width card (ConnCard.tsx), with the facts of its kind. A task one
// (GitHub, Linear): what it syncs, from where, for whom, and what ticking does. A Data one (Datadog): what its key can
// read, and the dashboards on it. A cloud one (boat, exe.dev, Fly.io): the machines it wakes, and a new one on it.
import { useState } from "react";
import type { ReactNode } from "react";
import { agentName, onGitHub, workspaces } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { agoText, listText, plural } from "../../lib/format.ts";
import { cloudOf } from "../../lib/images.ts";
import { machineHref, pageHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { PageRow } from "../../lib/types.ts";
import type { Widget } from "../../../plugin/shared/types.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { MODAL_FORM } from "../ModalForm.tsx";
import { ImagesList } from "../machines/ImagesList.tsx";
import { NewMachine } from "../machines/NewMachine.tsx";
import { GhInstallsSummary, GhMissingAlerts, SigninPanel, ghInstallUrl } from "./GitHubApp.tsx";
import { ApiConnectorCard } from "./ApiConnectorCard.tsx";
import { ConnCard, Fact } from "./ConnCard.tsx";
import type { MenuRow, Tone } from "./ConnCard.tsx";
import { ListOf, categoryOf, dataOnly, effectiveIssueSync, keyCommand, kindOf, kindText, openForm, reloadConnectors, signin, useConnUi } from "./connectors.tsx";
import type { ConnCtx, ConnSeen } from "./connectors.tsx";

const isDash = (p: PageRow | null | undefined) => p?.kind === "dashboard";
const DASH_PANELS = ["metric", "chart", "table", "list", "html"];
const isPanelOf = (w: Widget | null | undefined) => DASH_PANELS.includes(w?.type) && !!w.query;

export function ConnectorCard({ c, x }: { c: ConnSeen; x: ConnCtx }) {
  const k = kindOf(x, c.kind);
  if (k?.apis?.length) return <ApiConnectorCard c={c} x={x} />;
  if (k?.machines) return <MachinesConnectorCard c={c} x={x} />;
  if (dataOnly(x, c.kind)) return <DataConnectorCard c={c} />;
  return <TaskConnectorCard c={c} x={x} />;
}

// A task connector's card (GitHub, Linear): issues and pull requests synced into Tasks.
function TaskConnectorCard({ c, x }: { c: ConnSeen; x: ConnCtx }) {
  useApp((s) => s.data);
  const signinHere = useConnUi((s) => s.signin?.form === c.id);
  const editing = useConnUi((s) => s.edit === c.id);
  const k = kindOf(x, c.kind);
  const github = c.kind === "github";
  const viaApp = github && c.via === "app";
  const states = (c.states?.length ? c.states : k?.optional ? [] : k?.default_states || []).map((s) => k?.states?.[s] || s);
  const ghWs = github ? workspaces().filter((w) => onGitHub(w)) : [];
  const synced = ghWs.filter((w) => effectiveIssueSync(w, c) !== "off");
  const comesIn = states.length > 0 || synced.length > 0 || !github;
  const ws = c.workspace && workspaces().find((w) => w.id === c.workspace || w.name === c.workspace);
  // Where its tasks go and who they're for, on one that was set up with either: no form asks for them now.
  const dest = [ws?.name || c.workspace, c.agent ? agentName(c.agent) : ""].filter(Boolean).join(" · ");
  const anywhere = async () => {
    const r = await post("/api/connectors", { id: c.id, workspace: null, agent: null });
    if (!r.ok) toast(r.data.error || "That didn't save. Try again.");
    reloadConnectors();
  };
  const install = viaApp ? ghInstallUrl(x) : null;

  const tone: Tone = c.off ? "idle" : c.error ? "err" : c.syncing ? "warn" : c.synced ? "ok" : "idle";
  const status = c.off ? "Off" : c.syncing ? "Syncing…" : c.error ? "Can't sync" : c.synced ? `Synced ${agoText(c.synced)}${c.runs_on ? ` on ${c.runs_on}` : ""}` : c.runs_on ? `Syncs on ${c.runs_on}` : "Not synced";
  const sub = c.who ? (
    viaApp ? (
      <>
        {c.who} · GitHub App: <GhInstallsSummary x={x} />
      </>
    ) : (
      c.who
    )
  ) : c.key_env ? (
    `Key from ${c.key_env}`
  ) : k ? (
    ""
  ) : (
    `Unknown kind "${c.kind}"`
  );
  // What comes in: for GitHub, issues (from its workspaces, or yours everywhere) and reviews, narrowed to its repos and
  // organizations when it names some.
  const parts = github ? [c.states?.includes("issues") || synced.length ? "Issues" : "", c.states?.includes("reviews") ? "PR reviews" : ""].filter(Boolean) : states;
  const what = !comesIn ? "Off" : `${parts.join(", ") || "All assigned"}${github && c.teams?.length ? ` in ${c.teams.join(", ")}` : ""}`;

  const menu: MenuRow[] = [];
  if (install) menu.push({ label: "Add repos on GitHub", href: install });
  if ((k?.signin || (github && x.app?.app)) && (c.via === "app" || c.error)) menu.push({ label: "Sign in again", run: async () => void ((why) => why && toast(why))(await signin(c.kind, c.id, { id: c.id })) });

  return (
    <ConnCard
      c={c}
      cat={categoryOf(x, c.kind)}
      sub={sub}
      tone={tone}
      status={status}
      sync="Sync now"
      editable={!!k}
      menu={menu}
      after={
        <>
          {viaApp ? <GhMissingAlerts x={x} /> : null}
          {signinHere && !editing ? (
            <div className="cl-in">
              <SigninPanel />
            </div>
          ) : null}
        </>
      }
    >
      <Fact k="Syncing to Tasks">
        {c.count != null && !c.error && comesIn ? (
          <>
            <b>{c.count} open</b> ·{" "}
          </>
        ) : null}
        {what}
      </Fact>
      {github ? (
        ghWs.length ? (
          <Fact k="Workspaces">
            <button className="link-btn" type="button" onClick={() => openForm(c.id)}>
              {synced.length} of {ghWs.length} on
            </button>
          </Fact>
        ) : null
      ) : (
        <Fact k="Teams">{c.teams?.length ? c.teams.join(", ") : kindText(c.kind).teamsEmpty}</Fact>
      )}
      {comesIn ? (
        <>
          {dest ? (
            <Fact k="Destination">
              {dest} ·{" "}
              <button className="link-btn" type="button" onClick={() => void anywhere()}>
                Clear
              </button>
            </Fact>
          ) : null}
          <Fact k="On tick">{c.close ? `Closes issue in ${k?.name || c.kind}` : "Leaves issue open"}</Fact>
        </>
      ) : (
        <Fact k="Pull requests" wide>
          Reads your workspaces' pull requests as you
        </Fact>
      )}
    </ConnCard>
  );
}

// Parse Datadog's `who` string ("Name, in Org. The application key ... is scoped to reading (...).") into compact fields.
function parseDataWho(who: string | null | undefined): { account: string; scope: string; perms: string; warning: string | null } {
  if (!who) return { account: "", scope: "Read-only", perms: "", warning: null };
  const dot = who.indexOf(". ");
  const account = dot > 0 ? who.slice(0, dot) : who;
  const rest = dot > 0 ? who.slice(dot + 2) : "";
  const scoped = rest.match(/application key "([^"]+)" is scoped to reading \(([^)]+)\)/);
  if (scoped) return { account, scope: `Read-only · ${scoped[1]}`, perms: scoped[2], warning: null };
  const unscoped = rest.match(/application key "([^"]+)" has no scopes/);
  if (unscoped) return { account, scope: `Unscoped · ${unscoped[1]}`, perms: "agentbook only reads", warning: `Application key "${unscoped[1]}" has no scopes; a read-only key is safer.` };
  if (rest) return { account, scope: "Read-only", perms: "", warning: rest };
  return { account, scope: "Read-only", perms: "", warning: null };
}

function DataConnectorCard({ c }: { c: ConnSeen }) {
  const pages = useApp((s) => s.data?.pages);
  const uses = (pages || []).filter((p) => isDash(p) && (p.widgets || []).some((w) => isPanelOf(w) && (w.query.source === c.id || w.query.source === c.kind)));
  const info = parseDataWho(c.who);
  const tone: Tone = c.off ? "idle" : c.error ? "err" : c.syncing ? "warn" : c.who ? "ok" : "idle";
  const status = c.off ? "Off" : c.syncing ? "Checking…" : c.error ? "Can't reach" : c.calls ? `${c.calls}/hr` : c.who ? "Connected" : "Not checked";
  return (
    <ConnCard
      c={c}
      cat="data"
      sub={[c.settings?.site, info.account].filter(Boolean).join(" · ")}
      tone={tone}
      status={status}
      sync="Check keys"
      after={
        info.warning ? (
          <div className="cn-alerts cl-in">
            <div className="cn-alert">
              <Icon name="alert" />
              <span>{info.warning}</span>
            </div>
          </div>
        ) : null
      }
    >
      <Fact k="Key scope">{info.scope}</Fact>
      <Fact k="Permissions">{info.perms || "Server-side read-only"}</Fact>
      <Fact k={`Dashboards${uses.length ? ` (${uses.length})` : ""}`} wide>
        {uses.length ? (
          uses.map((p, i) => (
            <span key={p.id}>
              {i ? ", " : ""}
              <a href={pageHref(p)}>{p.title}</a>
            </span>
          ))
        ) : (
          <>
            None yet · <a href="#/dashboards">Ask an agent for one</a>
          </>
        )}
      </Fact>
    </ConnCard>
  );
}

// What a boat key can't be seen to do, in what that stops (boat.ts's `lacks`: only what reads can be asked about).
const BOAT_STOPS: Record<string, string> = {
  "sandbox.read": "read your sandboxes",
  "snapshot.read": "make a machine from an image",
  "environment.read": "give a machine its secrets",
  "account.read": "show what's left in your wallet",
};

function BoatLacks({ c, command }: { c: ConnSeen; command: string }) {
  const lacks = (c.lacks || []).filter((s) => BOAT_STOPS[s]);
  if (!lacks.length) return null;
  return (
    <div className="cn-alerts cl-in">
      <div className="cn-alert cn-alert--block">
        <Icon name="alert" />
        <span>
          Key lacks <ListOf items={lacks.map((s) => <code key={s}>{s}</code>)} />, so agentbook can't {listText(lacks.map((s) => BOAT_STOPS[s]))}. Create a full key with <code>{command}</code> and paste it under Edit.
        </span>
      </div>
    </div>
  );
}

function MachinesConnectorCard({ c, x }: { c: ConnSeen; x: ConnCtx }) {
  const machines = useApp((s) => s.data?.machines);
  const [making, setMaking] = useState(false);
  const cloud = cloudOf(c.kind);
  const where = cloud.name;
  const wakes = (machines || []).filter((m) => m.mine && m.cloud?.connector === c.id);
  const mine = (machines || []).filter((m) => m.mine && !m.here);
  const st = c.settings || {};
  const wallet = !st.org || String(st.org).toLowerCase() === "personal" ? "personal wallet" : `${st.org}'s wallet`;
  const tone: Tone = c.off ? "idle" : c.error ? "err" : c.syncing ? "warn" : c.who ? "ok" : "idle";
  const status = c.off ? "Off" : c.syncing ? "Checking…" : c.error ? "Can't reach" : wakes.length ? plural(wakes.length, "machine") : c.who ? "Connected" : "Not checked";
  // exe.dev has none: every VM there is the same, and stays on.
  const defaults = c.kind === "boat" ? `${st.size || "default"} · ${st.idle || "15"}m idle / ${st.busy || "8"}h max` : c.kind === "sprites" ? `${st.size || "default"} · ${st.idle || "15"}m idle · up to $${st.limit || "25"} a month` : "";
  const commas = (list: { name: string }[]): ReactNode =>
    list.map((m, i) => (
      <span key={m.name}>
        {i ? ", " : ""}
        <a href={machineHref(m.name)}>{m.name}</a>
      </span>
    ));
  return (
    <ConnCard
      c={c}
      cat="cloud"
      // Only boat has a wallet to name.
      sub={[c.who && c.who !== where ? c.who : "", cloud.wallet ? wallet : ""].filter(Boolean).join(" · ")}
      tone={tone}
      status={status}
      sync="Check key"
      make={
        c.off ? null : (
          <button className="btn btn--dark" type="button" aria-label={`New machine on ${c.name}`} onClick={() => setMaking(true)}>
            <Icon name="plus" />
            New machine
          </button>
        )
      }
      after={
        <>
          {c.kind !== "boat" ? null : <BoatLacks c={c} command={keyCommand(kindOf(x, "boat")) || ""} />}
          <Dialog open={making} onClose={() => setMaking(false)} label={`New machine on ${where}`} className={MODAL_FORM}>
            <NewMachine kind={c.kind} connector={c.id} onClose={() => setMaking(false)} />
          </Dialog>
        </>
      }
    >
      <Fact k="Wakes machines" wide={!defaults}>
        {wakes.length ? commas(wakes) : "None yet"}
        {!wakes.length && mine.length ? <> · link {commas(mine.slice(0, 3))}</> : null}
      </Fact>
      {defaults ? <Fact k="Defaults">{defaults}</Fact> : null}
      {c.off || !cloud.images ? null : <ImagesList connector={c.id} />}
    </ConnCard>
  );
}
