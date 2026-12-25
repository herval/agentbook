// An MCP server's panel on Connectors: whose account, what your agents may do there (its Reads and its Changes, each Off,
// On or Ask first, with the tools set apart from theirs under them), in which workspaces and on which machines, and its
// log. Its tools, workspaces, machines and log are each a step of the same modal (McpPart). Linear's and GitHub's panels
// have these rows too, under Agents: their agents use the company's own server, with the connector's key.
import { Fragment, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ago, plural } from "../../lib/format.ts";
import { threadHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import type { McpSeen, McpToolSeen } from "../../lib/types.ts";
import { SWITCHES } from "../../../plugin/shared/apis.ts";
import { knownMcp } from "../../../plugin/shared/mcp-servers.ts";
import type { McpCall, McpSwitch } from "../../../plugin/shared/mcp-servers.ts";
import { ModalHead } from "../ModalForm.tsx";
import type { ModalStep } from "../ModalForm.tsx";
import { SetRow, SetRows, SetSwitch, StateText } from "../people/SetRows.tsx";
import { SWITCH_LABEL, SwitchSeg } from "./ApiConnectorPanel.tsx";
import { ConnPanel } from "./ConnPanel.tsx";
import { ConnectorBrand, brandOf, openPart } from "./connectors.tsx";
import type { ConnSeen, McpPart as Part } from "./connectors.tsx";
import { connect, lookAgain, setGroup, setMachine, setTool, setWorkspace, useMcp, useMcpLog, wrongWith } from "./mcp.ts";

// When it last changed anywhere, as the page's state says.
const useStamp = (id: string) => useApp((s) => s.data?.connectors?.find((c) => c.id === id)?.mcp);

// The box over a list that looks in it, with the cursor there as it opens (not with a finger: the keyboard would cover
// the list), unless `focus` is off.
export function Finder({ name, label, value, focus = true, onChange }: { name: string; label: string; value: string; focus?: boolean; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focus || matchMedia("(pointer: coarse)").matches) return;
    const id = requestAnimationFrame(() => ref.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <label className="field mcp-find">
      <input ref={ref} type="search" name={name} value={value} placeholder={label} aria-label={label} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

// The tools set apart from their group, by what they're set to: "On: create_draft, label_thread".
function Apart({ tools }: { tools: McpToolSeen[] }) {
  const lines = (["on", "ask", "off"] as McpSwitch[]).map((to) => ({ to, names: tools.filter((t) => t.apart && t.switch === to).map((t) => t.name) })).filter((l) => l.names.length);
  return lines.map((l, i) => (
    <Fragment key={l.to}>
      {i ? <br /> : null}
      {SWITCH_LABEL[l.to]}:{" "}
      {l.names.slice(0, 3).map((n, k) => (
        <Fragment key={n}>
          {k ? ", " : ""}
          <code>{n}</code>
        </Fragment>
      ))}
      {l.names.length > 3 ? ` and ${l.names.length - 3} more` : ""}
    </Fragment>
  ));
}

// Which of some are on, in as few words: "All", "All but clinic-records", "4 of 6".
const mostOf = (list: { name: string; on: boolean }[]) => {
  const off = list.filter((x) => !x.on);
  return !off.length ? "All" : off.length === 1 && list.length > 1 ? `All but ${off[0].name}` : off.length === list.length ? "None" : `${list.length - off.length} of ${list.length}`;
};
const named = (list: { name: string; on: boolean }[]) => {
  const on = list.filter((x) => x.on);
  return !on.length ? "None" : on.length <= 3 ? on.map((x) => x.name).join(", ") : `${on.length} of ${list.length}`;
};

const loading = (
  <li>
    <p className="set-none">Loading…</p>
  </li>
);
function Rows({ id, s }: { id: string; s: McpSeen | undefined }) {
  const today = useMcpLog(id).log?.today;
  if (!s) return loading;
  const group = (which: "reads" | "changes", name: string) => {
    const tools = s.tools.filter((t) => t.reads === (which === "reads"));
    return <SetRow wide name={name} note={tools.some((t) => t.apart) ? <Apart tools={tools} /> : null} end={<SwitchSeg value={s[which]} label={name} onChange={(to) => void setGroup(s.id, which, to)} />} />;
  };
  // A program with one tool, which reads and changes alike (Browser MCP): that tool's switch, and no groups.
  const only = knownMcp(s.server)?.local && s.tools.length === 1 ? s.tools[0] : null;
  return (
    <>
      {only ? (
        <SetRow wide name={only.title || only.name} end={<SwitchSeg value={only.switch} label={only.title || only.name} onChange={(to) => void setTool(s.id, only.name, to)} />} />
      ) : (
        <>
          {group("reads", "Reads")}
          {group("changes", "Changes")}
          <SetRow name="Tools" end={s.listed ? s.tools.length : s.error || s.signed_out ? "" : "Loading…"} open={() => openPart("tools")} />
        </>
      )}
      {s.workspaces.length ? <SetRow name="Workspaces" end={mostOf(s.workspaces)} open={() => openPart("workspaces")} /> : null}
      <SetRow name="Machines" end={named(s.machines)} open={() => openPart("machines")} />
      <SetRow name="Log" end={today == null ? "" : today ? `${plural(today, "call")} today` : "No calls today"} open={() => openPart("log")} />
    </>
  );
}

// What's wrong with it, and the button that puts it right: nothing on one that's fine.
function Wrong({ s }: { s: McpSeen }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const state = wrongWith(s);
  if (!state) return null;
  const signin = s.signed_out || s.lacks;
  const run = async () => {
    setBusy(true);
    if (signin) {
      const r = await connect({ id: s.id });
      setErr(r.error || "");
    } else await lookAgain(s.id);
    setBusy(false);
  };
  return (
    <SetRow
      name="Status"
      end={
        <>
          <StateText state={state} />
          <button className="btn btn--sm" type="button" disabled={busy} onClick={() => void run()}>
            {signin ? "Sign in" : "Try again"}
          </button>
        </>
      }
    >
      {err || s.error ? <p className="auth-err">{err || s.error}</p> : null}
    </SetRow>
  );
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
export function McpPanel({ c }: { c: ConnSeen }) {
  const s = useMcp(c.id, useStamp(c.id));
  const account = s ? s.account : c.agents?.account;
  const local = knownMcp(c.agents?.server)?.local;
  return (
    <ConnPanel c={c} cat="tools">
      {s ? <Wrong s={s} /> : null}
      {local ? (
        <SetRow
          name={local.needs}
          end={
            <a href={local.get} target="_blank" rel="noopener">
              Get
            </a>
          }
        />
      ) : null}
      {account ? <SetRow name="Account" end={account} /> : null}
      {s && !s.server ? <SetRow name="Address" end={hostOf(s.url)} /> : null}
      <Rows id={c.id} s={s} />
    </ConnPanel>
  );
}

// Under a task connector's own rows (ConnectorPanel.tsx): what agents may do with its company's server.
export function AgentsPart({ c }: { c: ConnSeen }) {
  const s = useMcp(c.id, useStamp(c.id));
  return (
    <>
      <h3 className="conn-panel-h">Agents</h3>
      {s?.error ? <p className="auth-err">{s.error}</p> : null}
      <SetRows>
        <Rows id={c.id} s={s} />
      </SetRows>
    </>
  );
}

/* ---------- its parts ---------- */

const TITLES: Record<Part, string> = { tools: "Tools", workspaces: "Workspaces", machines: "Machines", log: "Log" };
export const partTitle = (c: Pick<ConnSeen, "name">, part: Part) => (part === "tools" ? `${c.name} tools` : TITLES[part]);
export function McpPart({ c, part, ...step }: ModalStep & { c: ConnSeen; part: Part }) {
  const s = useMcp(c.id, useStamp(c.id));
  let body: ReactNode = <p className="set-none">Loading…</p>;
  if (s && part === "tools") body = <Tools s={s} />;
  else if (s && part === "log") body = <Log id={s.id} />;
  else if (s)
    body = (
      <SetRows>
        {part === "workspaces"
          ? s.workspaces.map((w) => <SetSwitch key={w.id} name={w.name} on={w.on} change={(on) => void setWorkspace(s.id, w.id, on)} />)
          : s.machines.map((m) => <SetSwitch key={m.id} name={m.name} on={m.on} change={(on) => void setMachine(s.id, m.id, on)} />)}
      </SetRows>
    );
  return (
    <>
      <ModalHead mark={<ConnectorBrand kind={brandOf(c)} cat="tools" size="sm" />} title={partTitle(c, part)} {...step} />
      <div className="modal-body conn-panel">{body}</div>
    </>
  );
}

// Every tool it has, its Reads over its Changes, each with a switch of its own: bold when that's set apart from its
// group's. A name opens what the server says the tool does.
function Tools({ s }: { s: McpSeen }) {
  const [find, setFind] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const q = find.trim().toLowerCase();
  const found = s.tools.filter((t) => t.name.toLowerCase().includes(q) || !!t.title?.toLowerCase().includes(q));
  const part = (reads: boolean, title: string) => {
    const list = found.filter((t) => t.reads === reads);
    return list.length ? (
      <>
        <h3 className="conn-panel-h">{title}</h3>
        <ul className="set-rows mcp-tools">
          {list.map((t) => (
            <li key={t.name}>
              <div className="set-line">
                <span className="set-what">
                  <span className="set-name mono">
                    {t.does ? (
                      <button type="button" aria-expanded={open === t.name} onClick={() => setOpen(open === t.name ? null : t.name)}>
                        {t.name}
                      </button>
                    ) : (
                      t.name
                    )}
                  </span>
                  {t.changed ? <span className="chip chip--sun">Changed</span> : null}
                  {open === t.name ? <small className="mcp-does">{t.does}</small> : null}
                </span>
                <span className="set-end">
                  <select className={`mcp-pick${t.apart ? " is-set" : ""}`} aria-label={t.name} value={t.switch} onChange={(e) => void setTool(s.id, t.name, e.target.value as McpSwitch)}>
                    {SWITCHES.map((v) => (
                      <option key={v} value={v}>
                        {SWITCH_LABEL[v]}
                      </option>
                    ))}
                  </select>
                </span>
              </div>
            </li>
          ))}
        </ul>
      </>
    ) : null;
  };
  if (!s.tools.length) return <p className="set-none">{s.signed_out ? "Signed out." : s.error || (s.listed ? "No tools." : "Loading…")}</p>;
  return (
    <>
      <Finder name="find" label="Find a tool" value={find} onChange={setFind} />
      {part(true, "Reads")}
      {part(false, "Changes")}
      {found.length ? null : <p className="set-none">No tool named “{find.trim()}”.</p>}
    </>
  );
}

// How each call ended, in a word or two: how long the server took, or why there's no answer.
const HOW: Record<Exclude<McpCall["how"], "ok" | "timeout">, string> = { signed_out: "Signed out", off: "Off", denied: "Denied", waiting: "Needs you", unanswered: "Not answered", running: "Running", failed: "Failed", error: "Failed" };
const took = (ms: number) => `${(Math.max(ms, 100) / 1000).toFixed(ms < 9950 ? 1 : 0)} s`;
const FINE = new Set<McpCall["how"]>(["ok", "denied", "waiting", "unanswered", "running"]);
export const howSays = (r: Pick<McpCall, "how" | "ms">): string => (r.how === "ok" ? took(r.ms) : r.how === "timeout" ? `No answer in ${Math.round(r.ms / 1000)} s` : HOW[r.how]);
function Log({ id }: { id: string }) {
  const { log, error } = useMcpLog(id);
  if (!log) return error ? <p className="auth-err">{error}</p> : <p className="set-none">Loading…</p>;
  if (!log.calls.length) return <p className="set-none">No calls yet.</p>;
  return (
    <ul className="set-rows mcp-log">
      {log.calls.map((r) => (
        <li key={r.id}>
          <div className="set-line">
            <span className="set-what">
              <span className="set-name mono">{r.tool}</span>
              {r.post && r.thread ? (
                <small>
                  <a href={threadHref(r.post)}>{r.thread}</a>
                </small>
              ) : null}
            </span>
            <span className="set-end">
              <span className={FINE.has(r.how) ? undefined : "cn-api-bad"}>{howSays(r)}</span>
              <time dateTime={r.at}>{ago(r.at)}</time>
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}
