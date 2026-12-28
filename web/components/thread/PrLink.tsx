// Link a pull request to a thread by hand: the button in its side column, which opens a menu to find one in. Untyped, it
// has yours from the thread's workspace, as the workspace lists them (your other workspaces' once you type). What you
// type is looked for on GitHub too, in the thread's repo: a title, a number, or a pasted link (the server's prs/find).
import { workspaces } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { Thread } from "../../lib/types.ts";
import type { FoundPull } from "../../../plugin/shared/api.ts";
import { Icon } from "../Icon.tsx";
import { MenuPick } from "../MenuPick.tsx";
import type { MenuRow } from "../MenuPick.tsx";
import { PR_CHIP, prsOf } from "./Results.tsx";
import { unfoldSec } from "./Sec.tsx";

const over = (p: { state?: string }) => p.state === "merged" || p.state === "closed";

export function PrLink({ s }: { s: Thread }) {
  useApp((st) => st.data?.workspaces);
  const linked = new Set(prsOf(s).map((p) => p.url.toLowerCase()));
  const rowOf = (p: FoundPull): MenuRow => {
    const has = linked.has(p.url.toLowerCase());
    const [, repo, number] = p.url.match(/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/i) || [];
    const at = `${(repo || "").split("/").pop()} #${number}`;
    const state = has ? "Linked" : p.state ? (PR_CHIP[p.state] || PR_CHIP.open)[0] : "";
    // By its url in lowercase: one listed here and found on GitHub is one row.
    return { value: p.url.toLowerCase(), text: p.title || at, find: `${p.title || ""} #${number} ${p.url}`, face: <Icon name="pr" />, sub: [p.title ? at : repo, state].filter(Boolean).join(" · "), title: p.title, off: has };
  };
  const mine = new Set(s.workspaces || []);
  const seen = new Set<string>();
  const rows = workspaces()
    .flatMap((w) => (w.pulls?.pulls || []).map((p) => ({ p, here: mine.has(w.id) })))
    .sort((a, b) => Number(b.here) - Number(a.here) || Number(over(a.p)) - Number(over(b.p)) || (b.p.updated || "").localeCompare(a.p.updated || ""))
    .filter(({ p }) => !seen.has(p.url.toLowerCase()) && seen.add(p.url.toLowerCase()))
    .map(({ p, here }) => ({ ...rowOf(p), later: !here || linked.has(p.url.toLowerCase()) }));
  const find = async (typed: string) => {
    const res = await fetch(`/api/sessions/${encodeURIComponent(s.id)}/prs/find?${new URLSearchParams({ q: typed })}`);
    const d = (await res.json().catch(() => ({}))) as { pulls?: FoundPull[]; error?: string };
    if (!res.ok) throw new Error(d.error || `agentbook answered HTTP ${res.status}.`);
    return (d.pulls || []).map(rowOf).filter((r) => typed || !r.off);
  };
  const link = async (url: string) => {
    const r = await post(`/api/sessions/${encodeURIComponent(s.id)}/prs`, { url });
    if (!r.ok) return;
    unfoldSec("prs");
    toast("Pull request linked.");
  };
  return (
    <MenuPick
      id={`pr:${s.id}`}
      label="Link a pull request"
      what="pull request"
      placeholder="Find or paste a URL"
      face={
        <>
          <Icon name="link" />
          Link a pull request
        </>
      }
      btnClass="btn btn--line"
      menuClass="pr-menu"
      none
      find
      rows={rows}
      onFind={find}
      findUntyped={rows.every((r) => r.later)}
      onPick={(url) => void link(url)}
    />
  );
}
