// Which agents are on a page, a doc or a group, under its people (Sharing.tsx): each with its machine and, on a page or a
// doc, what it may do there, × to take it off, and Add agent, a menu of yours (design/agents-on-things.md). Naming one
// with @ there puts it on too. Yours are yours to change; its owner takes anyone's off. Someone else's shows by name only
// when it's public.
import { useState } from "react";
import type { ReactNode } from "react";
import type { AgentOnRow } from "../../../plugin/shared/api.ts";
import type { Role } from "../../../plugin/shared/roles.ts";
import { ROLE_WORDS } from "../../../plugin/shared/roles.ts";
import { inactiveAgent, many, sortAgents, threadName } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { plural } from "../../lib/format.ts";
import { agentHref, noteHref, personHref } from "../../lib/route.ts";
import { allRows, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import { Avatar } from "../Avatar.tsx";
import { noteById } from "../notes/store.ts";
import { Icon } from "../Icon.tsx";
import { MenuPick } from "../MenuPick.tsx";
import { RolePick } from "./Sharing.tsx";

type Kind = "page" | "note" | "group";
const NONE: AgentOnRow[] = [];

export interface AgentsOnProps {
  kind: Kind;
  id: string;
  // Where its agents are sent to, for one on another agentbook.
  at?: string;
  name: string;
  // Whether it's yours, and the most an agent of yours may do there (null: none of yours goes on it, as you aren't on it).
  mine: boolean;
  most: Role | null;
  agents: AgentOnRow[] | undefined;
  closed?: boolean;
  // Told once one is on it or off it, for a screen that keeps its own copy.
  onChange?: () => void;
  small?: boolean;
}

// Another thing's starts afresh: nothing changed yet.
export const AgentsOn = (p: AgentsOnProps) => <AgentsOnOf key={`${p.kind}:${p.id}`} {...p} />;

function AgentsOnOf({ kind, id, at = `/api/${kind}s/${encodeURIComponent(id)}`, name, mine, most, agents, closed = false, onChange, small = false }: AgentsOnProps) {
  const all = useApp((s) => s.data?.agents);
  // What the server last answered here, until the thing's own copy comes again.
  const [now, setNow] = useState<{ of: AgentOnRow[] | undefined; rows: AgentOnRow[] } | null>(null);
  const on = (now && now.of === agents ? now.rows : agents) || NONE;
  const size = small ? "av--sm" : "";
  const adds = !!most && !closed;
  const send = async (body: { agent: string; role?: Role; remove?: boolean }) => {
    const r = await post<{ agents?: AgentOnRow[] }>(`${at}/agents`, body);
    if (r.ok && r.data.agents) {
      setNow({ of: agents, rows: r.data.agents });
      onChange?.();
    }
    return r.ok;
  };
  const takeOff = async (a: AgentOnRow) => {
    const left = kind === "group" ? allRows().filter((s) => s.agent === a.id && s.group === id && s.mine !== false).length : 0;
    if (!(await send({ agent: a.id, remove: true }))) return;
    const undo = { label: "Undo", run: () => void send({ agent: a.id, ...(a.role ? { role: a.role } : {}) }) };
    toast(`${a.name || "Agent"} removed from ${name}${left ? `, with ${plural(left, "thread")}` : ""}.`, a.mine && !left ? undo : undefined);
  };
  const setRole = async (a: AgentOnRow, role: Role) => {
    if (await send({ agent: a.id, role })) toast(`${a.name}: ${ROLE_WORDS[role].toLowerCase()} on ${name}.`, { label: "Undo", run: () => void send({ agent: a.id, role: a.role }) });
  };
  const free = sortAgents((all || []).filter((a) => a.mine !== false && !inactiveAgent(a) && !on.some((x) => x.id === a.id && !x.from)));
  if (!on.length && !(adds && free.length)) return null;
  const where = (a: AgentOnRow): ReactNode => {
    if (a.from) return <a href={noteHref(a.from)}>{noteById(a.from)?.title || "Untitled"}</a>;
    if (!a.mine) return a.name && a.owner ? <a href={personHref(a.owner)}>@{a.owner}</a> : null;
    const threads = kind === "group" ? allRows().filter((s) => s.agent === a.id && s.group === id).map((s) => threadName(s)) : [];
    return [many() ? a.machine : "", threads.length ? threads.join(", ") : ""].filter(Boolean).join(" · ") || null;
  };
  const acts = !closed && on.some((a) => (a.mine || mine) && !a.from);
  return (
    <section className={`sharing${small ? " sharing--sm" : ""}`} aria-label="Agents">
      <h3 className="sharing-h">
        Agents {on.length ? <span className="muted">{on.length}</span> : null}
      </h3>
      {on.map((a) => {
        const says = where(a);
        const can = !closed && !a.from && (a.mine || mine);
        return (
          <div className="ctb" key={a.id}>
            <Avatar agent={a.name ? a.id : null} size={size} />
            <div>
              {a.name ? (
                <a href={agentHref(a.id)}>
                  <b>{a.name}</b>
                </a>
              ) : (
                <b>An agent of @{a.owner}</b>
              )}
              {says ? <p className="muted">{says}</p> : null}
            </div>
            {!a.role || kind === "group" ? null : can && a.name && most && most !== "view" ? (
              <RolePick kind={kind} agent={a.name} role={a.role} most={most} onPick={(role) => void setRole(a, role)} />
            ) : (
              <span className="role">{ROLE_WORDS[a.role]}</span>
            )}
            {can ? (
              <button className="icon-btn" type="button" aria-label={`Remove ${a.name || "agent"}`} title={`Remove ${a.name || "agent"}`} onClick={() => void takeOff(a)}>
                <Icon name="x" />
              </button>
            ) : acts ? (
              <span className="icon-gap" />
            ) : null}
          </div>
        );
      })}
      {adds && free.length ? (
        <div className="ctb ctb--new">
          <MenuPick
            id={`agents-on:${kind}:${id}`}
            label="Add agent"
            what="agent"
            none
            btnClass="ctb-add"
            face={
              <>
                <span className={`av ${size}`}>
                  <Icon name="plus" />
                </span>
                Add agent
              </>
            }
            rows={free.map((a) => ({ value: a.id, text: a.name, note: many() ? a.machine : "", find: `${a.name} ${a.machine || ""}`, face: <Avatar agent={a.id} size="av--xs" /> }))}
            onPick={(agent) => void send({ agent })}
          />
        </div>
      ) : null}
    </section>
  );
}
