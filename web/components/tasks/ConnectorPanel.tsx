// A connector of yours, on Connectors: how it's doing in a word on its row (stateOf), and its panel (ConnPanel.tsx), with
// the rows of its kind. A task one (GitHub, Linear): what it syncs, from where, and what ticking does. A Data one
// (Datadog): what its key can read, and the dashboards on it. A cloud one (boat, exe.dev, Fly.io): the machines it
// wakes and its images, and a new one of either. An MCP server's is McpPanel.tsx, whose rows a task one has too.
import { useState } from "react";
import { agentName, onGitHub, workspaces } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { agoText, listText, plural } from "../../lib/format.ts";
import { cloudOf } from "../../lib/images.ts";
import { machineHref, pageHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import type { MachineRow } from "../../lib/types.ts";
import { dayLimitOf, switchOf } from "../../../plugin/shared/apis.ts";
import { isPanel } from "../../../plugin/shared/dashboards.ts";
import { Icon } from "../Icon.tsx";
import { ImagesRow } from "../machines/ImagesList.tsx";
import { SetRow } from "../people/SetRows.tsx";
import type { RowState } from "../people/SetRows.tsx";
import { GhInstallsSummary, GhMissingAlerts, SigninPanel, ghInstallUrl } from "./GitHubApp.tsx";
import { ApiConnectorPanel } from "./ApiConnectorPanel.tsx";
import { ConnPanel } from "./ConnPanel.tsx";
import { AgentsPart, McpPanel } from "./McpPanel.tsx";
import { mcpState } from "./mcp.ts";
import { ListOf, categoryOf, dataOnly, effectiveIssueSync, keyCommand, kindOf, kindText, openForm, reloadConnectors, setConnUi, signin, useConnUi } from "./connectors.tsx";
import type { ConnCtx, ConnSeen } from "./connectors.tsx";

// What a boat key can't be seen to do, in what that stops (boat.ts's `lacks`: only what reads can be asked about).
const BOAT_STOPS: Record<string, string> = {
  "sandbox.read": "read your sandboxes",
  "snapshot.read": "make a machine from an image",
  "environment.read": "send secrets to a machine",
  "account.read": "show what's left in your wallet",
};
const lacksOf = (c: ConnSeen) => (c.lacks || []).filter((s) => BOAT_STOPS[s]);
const wokenBy = (c: ConnSeen, machines: MachineRow[] | undefined) => (machines || []).filter((m) => m.mine && m.cloud?.connector === c.id);

export function stateOf(c: ConnSeen, x: ConnCtx, machines: MachineRow[] | undefined): RowState {
  if (c.kind === "mcp") return mcpState(c.agents);
  const k = kindOf(x, c.kind);
  const tasks = !k?.apis?.length && !dataOnly(x, c.kind);
  if (c.off) return { text: "Off" };
  if (c.syncing) return { text: tasks ? "Syncing…" : "Checking…" };
  if (c.error) return { text: tasks ? "Can't sync" : "Can't connect", tone: "bad" };
  if (k?.apis?.length) {
    const use = x.usage?.find((u) => u.id === c.id);
    if ((use?.spent || 0) >= (use?.limit ?? dayLimitOf(c.settings))) return { text: "Day limit reached", tone: "sun" };
    const on = k.apis.filter((a) => switchOf(c.settings, a.id) !== "off").length;
    return { text: on ? `${plural(on, "API")} on` : "All APIs off" };
  }
  if (k?.machines) {
    if (lacksOf(c).length) return { text: "Key lacks access", tone: "sun" };
    const n = wokenBy(c, machines).length;
    return { text: n ? plural(n, "machine") : c.who ? "Connected" : "Not checked" };
  }
  if (!tasks) return { text: c.who ? "Connected" : "Not checked" };
  if (c.kind === "github" && c.via === "app" && x.installs?.missing?.length) return { text: "Needs access", tone: "sun" };
  if (c.synced) return { text: `Synced ${agoText(c.synced)}${c.runs_on ? ` on ${c.runs_on}` : ""}` };
  return { text: c.runs_on ? `Syncs on ${c.runs_on}` : "Not synced" };
}

export function ConnectorPanel({ c, x }: { c: ConnSeen; x: ConnCtx }) {
  const machines = useApp((s) => s.data?.machines);
  const state = stateOf(c, x, machines);
  const k = kindOf(x, c.kind);
  if (c.kind === "mcp") return <McpPanel c={c} />;
  if (k?.apis?.length) return <ApiConnectorPanel c={c} x={x} state={state} />;
  if (k?.machines) return <MachinesPanel c={c} x={x} state={state} />;
  if (dataOnly(x, c.kind)) return <DataPanel c={c} state={state} />;
  return <TasksPanel c={c} x={x} state={state} />;
}

// GitHub, Linear: issues and pull requests synced into Tasks.
function TasksPanel({ c, x, state }: { c: ConnSeen; x: ConnCtx; state: RowState }) {
  useApp((s) => s.data);
  const signinHere = useConnUi((s) => s.signin?.form === c.id);
  const [err, setErr] = useState("");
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
    const r = await post("/api/connectors", { id: c.id, workspace: null, agent: null }, { quiet: true });
    setErr(r.ok ? "" : r.data.error || "Couldn't save.");
    reloadConnectors();
  };
  const install = viaApp ? ghInstallUrl(x) : null;
  const again = (k?.signin || (github && x.app?.app)) && (c.via === "app" || c.error);
  // What comes in: for GitHub, issues (from its workspaces, or yours everywhere) and reviews, narrowed to its repos and
  // organizations when it names some.
  const parts = github ? [c.states?.includes("issues") || synced.length ? "Issues" : "", c.states?.includes("reviews") ? "PR reviews" : ""].filter(Boolean) : states;
  const what = !comesIn ? "Nothing" : `${parts.join(", ") || "All assigned"}${github && c.teams?.length ? ` in ${c.teams.join(", ")}` : ""}`;
  const who = c.who || (c.key_env ? `Key from ${c.key_env}` : k ? "" : `Unknown kind "${c.kind}"`);
  // Each row its form changes opens the form, as Edit does.
  const edit = k ? () => openForm(c.id) : undefined;
  return (
    <ConnPanel c={c} cat={categoryOf(x, c.kind)} state={state} sync="Sync now" editable={!!k} after={c.agents ? <AgentsPart c={c} /> : null}>
      {who || again ? (
        <SetRow
          name="Account"
          end={
            <>
              {who}
              {again && !signinHere ? (
                <button className="btn btn--sm" type="button" onClick={async () => setErr((await signin(c.kind, c.id, { id: c.id })) || "")}>
                  Sign in again
                </button>
              ) : null}
            </>
          }
        >
          {signinHere ? <SigninPanel /> : null}
        </SetRow>
      ) : null}
      {viaApp ? (
        <SetRow
          name="Repos"
          end={
            <>
              <span>
                <GhInstallsSummary x={x} />
              </span>
              {install ? (
                <a className="btn btn--sm" href={install} target="_blank" rel="noopener" aria-label="Add repos on GitHub">
                  Add
                </a>
              ) : null}
            </>
          }
        >
          <GhMissingAlerts x={x} />
        </SetRow>
      ) : null}
      <SetRow name="Into your Tasks" sub={c.count != null && !c.error && comesIn ? `${c.count} open` : null} end={what} open={edit} />
      {github ? ghWs.length ? <SetRow name="Workspaces" end={`${synced.length} of ${ghWs.length} on`} open={edit} /> : null : <SetRow name="Teams" end={c.teams?.length ? c.teams.join(", ") : kindText(c.kind).teamsEmpty} open={edit} />}
      {comesIn && dest ? (
        <SetRow
          name="Destination"
          end={
            <>
              {dest}
              <button className="btn btn--sm" type="button" aria-label="Clear destination" onClick={() => void anywhere()}>
                Clear
              </button>
            </>
          }
        />
      ) : null}
      {comesIn ? <SetRow name="Ticking a task" end={c.close ? "Closes the issue" : "Leaves the issue open"} open={edit} /> : null}
      {err ? (
        <li>
          <p className="auth-err" role="alert">
            {err}
          </p>
        </li>
      ) : null}
    </ConnPanel>
  );
}

// Parse Datadog's `who` string ("Name, in Org. The application key ... is scoped to reading (...).") into compact fields.
function parseDataWho(who: string | null | undefined): { account: string; scope: string; perms: string; warning: string | null } {
  if (!who) return { account: "", scope: "Read-only", perms: "", warning: null };
  const dot = who.indexOf(". ");
  const account = dot > 0 ? who.slice(0, dot) : who;
  const rest = dot > 0 ? who.slice(dot + 2) : "";
  const scoped = rest.match(/application key "([^"]+)" is scoped to reading \(([^)]+)\)/);
  if (scoped) return { account, scope: `${scoped[1]}, read-only`, perms: scoped[2], warning: null };
  const unscoped = rest.match(/application key "([^"]+)" has no scopes/);
  if (unscoped) return { account, scope: unscoped[1], perms: "", warning: `Application key "${unscoped[1]}" can also write. A read-only key is safer.` };
  if (rest) return { account, scope: "Read-only", perms: "", warning: rest };
  return { account, scope: "Read-only", perms: "", warning: null };
}

// Datadog: a key that answers dashboards.
function DataPanel({ c, state }: { c: ConnSeen; state: RowState }) {
  const pages = useApp((s) => s.data?.pages);
  const uses = (pages || []).filter((p) => (p.widgets || []).some((w) => isPanel(w) && (w.query.source === c.id || w.query.source === c.kind)));
  const info = parseDataWho(c.who);
  return (
    <ConnPanel c={c} cat="data" state={state} sync="Check key">
      {info.account ? <SetRow name="Account" end={info.account} /> : null}
      {c.settings?.site ? <SetRow name="Site" end={c.settings.site} /> : null}
      <SetRow name="Application key" end={info.scope}>
        {info.warning ? (
          <div className="cn-alert">
            <Icon name="alert" />
            <span>{info.warning}</span>
          </div>
        ) : null}
      </SetRow>
      {info.perms ? <SetRow name="Reads" end={info.perms.replace(/_/g, " ")} /> : null}
      {c.calls ? <SetRow name="Queries" end={`${c.calls} in the last hour`} /> : null}
      <SetRow
        name="Dashboards"
        end={
          uses.length ? (
            <span>
              {uses.map((p, i) => (
                <span key={p.id}>
                  {i ? ", " : ""}
                  <a href={pageHref(p)}>{p.title}</a>
                </span>
              ))}
            </span>
          ) : (
            <>
              None yet
              <a className="btn btn--sm" href="#/dashboards">
                Ask an agent for one
              </a>
            </>
          )
        }
      />
    </ConnPanel>
  );
}

// boat, exe.dev, Fly.io: a key that makes machines, and wakes them.
function MachinesPanel({ c, x, state }: { c: ConnSeen; x: ConnCtx; state: RowState }) {
  const machines = useApp((s) => s.data?.machines);
  const cloud = cloudOf(c.kind);
  const wakes = wokenBy(c, machines);
  const mine = (machines || []).filter((m) => m.mine && !m.here);
  const st = c.settings || {};
  const lacks = lacksOf(c);
  const personal = !st.org || String(st.org).toLowerCase() === "personal";
  const size = !st.size || st.size === "default" ? "Default" : st.size;
  // exe.dev has none: every VM there is the same, and stays on.
  const defaults = c.kind === "boat" ? `${size} size, stops after ${st.idle || "15"} min idle or ${st.busy || "8"} h` : c.kind === "sprites" ? `${size} size, stops after ${st.idle || "15"} min idle` : "";
  const links = (list: { name: string }[]) => (
    <span>
      {list.map((m, i) => (
        <span key={m.name}>
          {i ? ", " : ""}
          <a href={machineHref(m.name)}>{m.name}</a>
        </span>
      ))}
    </span>
  );
  return (
    <ConnPanel
      c={c}
      cat="cloud"
      state={state}
      sync="Check key"
      acts={
        c.off ? null : (
          <button className="btn btn--dark" type="button" onClick={() => setConnUi({ making: "machine" })}>
            New machine
          </button>
        )
      }
    >
      {lacks.length ? (
        <li>
          <div className="cn-alert cn-alert--block">
            <Icon name="alert" />
            <span>
              The key lacks <ListOf items={lacks.map((s) => <code key={s}>{s}</code>)} />, so agentbook can't {listText(lacks.map((s) => BOAT_STOPS[s]))}. Make a full key with <code>{keyCommand(kindOf(x, "boat")) || ""}</code> and paste the key under Edit.
            </span>
          </div>
        </li>
      ) : null}
      {c.who && c.who !== cloud.name ? <SetRow name="Account" end={c.who} /> : null}
      {cloud.wallet ? <SetRow name="Wallet" end={personal ? "Personal" : st.org} /> : null}
      <SetRow name="Machines" end={wakes.length ? links(wakes) : "None yet"} />
      {/* One made elsewhere is linked to the cloud on its own page. */}
      {!wakes.length && mine.length ? <SetRow name="Link a machine" end={links(mine.slice(0, 3))} /> : null}
      {defaults ? <SetRow name="New machines" end={defaults} /> : null}
      {c.kind === "sprites" ? <SetRow name="Month limit" end={`$${st.limit || "25"}`} /> : null}
      {c.off || !cloud.images ? null : <ImagesRow connector={c.id} />}
    </ConnPanel>
  );
}
