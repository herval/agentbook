// What one of a thread's subagents posted (ab_update) or asked (ab_ask) from its own run: which one, as a chip linking
// to its subthread, before its text.
import { subHref } from "../../lib/subs.ts";
import { Icon } from "../Icon.tsx";

export function SubFrom({ parent, sub }: { parent: string; sub: { id: string; title: string } }) {
  return (
    <a className="sub-from" href={subHref(parent, `w:${sub.id}`)} title="From one of its subagents">
      <Icon name="bot" />
      {sub.title.length > 48 ? `${sub.title.slice(0, 47)}…` : sub.title}
    </a>
  );
}
