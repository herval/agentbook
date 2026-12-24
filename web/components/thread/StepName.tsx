// What a step names, by name, wherever its steps show (a card's, its page's, its live line): the file it read or
// changed (its name, its folder after it, quieter; a click opens it), the page it read or went to (its title, its
// host after it; a click opens it), the MCP server it called (its mark and name, the tool after it), and the picture it
// saw, small, at the row's end (a click opens the viewer).
import type { Step } from "../../lib/types.ts";
import { openPeek, openShot } from "../../lib/viewer.ts";
import { knownNamed, mcpNamed } from "../../../plugin/shared/mcp-servers.ts";
import { useApp } from "../../lib/store.ts";
import { Icon } from "../Icon.tsx";
import { BrandIcon } from "../tasks/connectors.tsx";
import { hostOf, namedOf } from "./step-names.ts";
import { useLinkSeen } from "./link-seen.ts";

// A page the page can't be asked to read (one on the agent's own machine or network).
const ownHost = (h: string) => h === location.host || /^(localhost|127\.|\[::1\]|0\.0\.0\.0|10\.|192\.168\.|[^.]+\.local$|[^.:]+(:\d+)?$)/.test(h);

// A page's title the server read (unfurl.ts), for a page on the public internet its result didn't name.
function usePageTitle(thread: string | undefined, st: Step): string | null {
  const ask = !!thread && !!st.url && !st.page && !st.error && !ownHost(hostOf(st.url)); // not one it couldn't read either
  const seen = useLinkSeen(thread || "", st.url || "", ask);
  return ask ? seen?.title || null : null;
}

// An MCP server's mark, by its name: one you named yourself ("Work mail") has the mark of the server your connector is for.
function ServerMark({ name }: { name: string }) {
  const kind = useApp((s) => {
    const list = (s.data?.connectors || []).filter((c) => c.mcp).map((c) => ({ id: c.id, name: c.name, server: c.kind === "mcp" ? c.server || null : c.kind }));
    return mcpNamed(list, name)?.server ?? knownNamed(name)?.id ?? null;
  });
  return <BrandIcon kind={kind} />;
}

// Its words: the verb, then the file or page by name (a link or a button, unless `plain`: inside a button already),
// then its folder or host. A step that names nothing says its title.
export function StepWords({ thread, st, all, plain = false }: { thread?: string; st: Step; all?: Step[]; plain?: boolean }) {
  const title = usePageTitle(thread, st);
  const n = namedOf(st, title);
  if (!n) return <>{st.title}</>;
  const icon = n.page ? <Icon name="globe" /> : null;
  let name;
  if (n.server)
    name = (
      <span className="sp-name mcp-sp">
        <ServerMark name={n.name} />
        {n.name}
      </span>
    );
  else if (plain || !thread) name = <span className="sp-name">{icon}{n.name}</span>;
  else if (n.page)
    name = (
      <a className="sp-name" href={st.url} target="_blank" rel="noopener" title={st.url}>
        {icon}
        {n.name}
      </a>
    );
  else
    name = (
      <button className="sp-name" type="button" title={`Open ${st.path}`} onClick={() => (st.images && all ? openShot(thread, `${st.id}/0`, all) : void openPeek(thread, st.path))}>
        {n.name}
      </button>
    );
  return (
    <>
      {n.verb ? `${n.verb} ` : ""}
      {name}
      {n.dir && (
        <>
          {" "}
          <span className="sp-dir">{n.dir}</span>
        </>
      )}
    </>
  );
}

// The picture it saw, small; with more than one, how many. A click opens the viewer, whose arrows go through the
// rest of its thread's.
export function StepThumb({ thread, st, all }: { thread?: string; st: Step; all: Step[] }) {
  if (!thread || !st.images) return null;
  const id = `${st.id}/0`;
  return (
    <button className="sp-thumb" type="button" data-shot={id} title={st.images > 1 ? `See its ${st.images} images` : "See it"} onClick={() => openShot(thread, id, all)}>
      <img src={`/api/sessions/${encodeURIComponent(thread)}/images/${encodeURIComponent(st.id)}/0`} alt="" loading="lazy" decoding="async" />
      {st.images > 1 && <span className="sp-n">{st.images}</span>}
    </button>
  );
}
