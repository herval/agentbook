// A page's Share button: who's on it, the people and the agents, each with their role (people/Sharing.tsx).
import { threadCalled } from "../../lib/agents.ts";
import { artifactsHref } from "../../lib/artifacts.ts";
import { post } from "../../lib/api.ts";
import { isOwner, mayOn } from "../../lib/may.ts";
import { pageHref, replaceHash } from "../../lib/route.ts";
import { allRows, threadRow, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import { roleOf } from "../../../plugin/shared/roles.ts";
import { usePending } from "../people/AskedElsewhere.tsx";
import { PublicShare } from "../people/PublicShare.tsx";
import { Share } from "../people/Share.tsx";
import { Sharing } from "../people/Sharing.tsx";
import { pageThreadIds } from "./pages.ts";
import type { PageRec } from "./pages.ts";
import { getPageUi, usePageDetail } from "./state.ts";

// Open from the start at #/pages/:id/contributors, where a link to who's on it goes.
export function PageShare({ p }: { p: PageRec }) {
  const me = useApp((s) => s.me?.username);
  const start = useApp((s) => s.route.name === "page" && s.route.id === p.id && s.route.tab === "contributors");
  const detail = usePageDetail(p);
  const pending = usePending("page", p.id);
  // Your threads on it, which an Editor sees: the ones put on it by hand too.
  const threads = () =>
    [...new Set([...pageThreadIds(p, getPageUi().detail), ...allRows().filter((s) => s.page === p.id).map((s) => s.id)])]
      .map((id) => threadRow(id))
      .filter((s) => s && s.mine !== false && !s.archived)
      .map(threadCalled);
  const leave = async () => {
    if (!(await post(`/api/pages/${encodeURIComponent(p.id)}/leave`, {})).ok) return;
    toast(`You left "${p.title}".`);
    location.hash = artifactsHref();
  };
  return (
    <Share people={[...(p.mine ? [] : [p.owner || "?"]), ...(p.contributors || []).map((c) => c.user)].filter((u) => u !== me)} pending={pending.map((x) => x.user)} agents={(detail?.agents || []).map((a) => a.id)} everyone={!!p.site && !p.site.off} can={isOwner(p)} start={start} onShut={() => start && replaceHash(pageHref(p))}>
      {(close) => (
        <Sharing
          kind="page"
          id={p.id}
          may={mayOn(p)}
          owner={p.mine ? me : p.owner}
          people={(p.contributors || []).map((c) => ({ user: c.user, role: roleOf(c) }))}
          agents={detail?.agents}
          most={p.mine ? "own" : detail?.agents_most || null}
          rolesAway={p.kind === "artifact" ? ["view"] : undefined}
          opens={() => ({ threads: threads() })}
          leave={() => void leave()}
          foot={p.mine ? <PublicShare kind="page" id={p.id} version={p.version} /> : null}
          small
          onClose={close}
        />
      )}
    </Share>
  );
}
