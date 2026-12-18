// Under a comment's box, or a group's message: the agents of yours in it that aren't on the page, doc or group yet, each
// with the role it gets there once it's sent: a Viewer's, unless you pick another. One that's on it already keeps its own.
import { useEffect, useState } from "react";
import type { RefObject } from "react";
import { create } from "zustand";
import type { AgentOnRow } from "../../../plugin/shared/api.ts";
import { AGENT_MENTION } from "../../../plugin/shared/mentions.ts";
import { ROLES_ON } from "../../../plugin/shared/roles.ts";
import type { Role } from "../../../plugin/shared/roles.ts";
import { agentNamed } from "../../lib/mentions.tsx";
import { noteBoxValue } from "../notes/editor.tsx";
import { RolePick } from "./RolePick.tsx";
import { agentIs } from "./Sharing.tsx";

// The thing it's written on: the agents on it, and the most one of yours may do there.
export interface WrittenOn {
  kind: "page" | "note" | "group";
  agents?: AgentOnRow[];
  most?: Role | null;
}
// What was picked, by box, then by agent: what its request says (`roles`).
const usePicked = create<Record<string, Record<string, Role>>>(() => ({}));
export const rolesPicked = (box: string): { roles?: Record<string, Role> } => {
  const roles = usePicked.getState()[box];
  return roles ? { roles } : {};
};
export const forgetRoles = (box: string) => usePicked.setState(({ [box]: _, ...rest }) => rest, true);

// The agents a comment names, or goes to; as ids, in order.
export const namedIn = (text: string, to?: { agent?: string; thread?: string } | null): string => [...new Set([...[...text.matchAll(AGENT_MENTION)].map((m) => m[2]), ...(to?.agent ? [to.agent] : [])])].join(" ");
// A comment box's own, as it's typed in and as a name is put in it from the @ list.
export function useNamedIn(box: RefObject<HTMLElement | null>): string {
  const [named, setNamed] = useState("");
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => {
      const { text, to } = noteBoxValue(el);
      setNamed(namedIn(text, to));
    };
    const seen = new MutationObserver(look);
    seen.observe(el, { childList: true, subtree: true, characterData: true });
    look();
    return () => seen.disconnect();
  }, [box]);
  return named;
}

export function MentionRoles({ box, named, on }: { box: string; named: string; on: WrittenOn }) {
  const picked = usePicked((s) => s[box]);
  if (!named || !on.most) return null;
  const has = new Set((on.agents || []).map((a) => a.id));
  const fresh = named.split(" ").flatMap((id) => {
    const a = agentNamed(id);
    return a && a.mine !== false && !has.has(a.id) ? [a] : [];
  });
  if (!fresh.length) return null;
  return (
    <div className="role-adds">
      {fresh.map((a) => {
        const who = agentIs(a);
        return (
          <span key={a.id} data-adds={a.id}>
            Adds {who.face("av--xs")} <b>{who.name}</b> as <RolePick who={who} roles={ROLES_ON[on.kind]} most={on.most || "view"} on={picked?.[a.id] || "view"} onGive={(r) => usePicked.setState((s) => ({ [box]: { ...s[box], [a.id]: r } }))} />
          </span>
        );
      })}
    </div>
  );
}
