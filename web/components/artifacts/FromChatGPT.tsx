// Import from ChatGPT, on Artifacts: the pages and sites there are, to pick from, read by your machines with Codex on
// them as they're signed in to ChatGPT (server/api/chatgpt.ts). A page comes in as a doc and a site that's only files as
// an app, right here; a site that has to be built goes to an agent on the machine its code is on (`ask`). Slides come in
// as the PowerPoint file ChatGPT exports, which is picked here.
import { useEffect, useMemo, useState } from "react";
import { gptPageOf } from "../../../plugin/shared/chatgpt.ts";
import type { GptItem, GptList } from "../../../plugin/shared/chatgpt.ts";
import { plainWords } from "../../lib/artifacts.ts";
import { post } from "../../lib/api.ts";
import { agoText, listText, plural } from "../../lib/format.ts";
import { noteHref, pageHref, setupHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { pickArtifact } from "../pages/artifact.tsx";
import { MODAL_FORM, ModalHead } from "../ModalForm.tsx";

type Item = GptItem & { machine: string };
// How one that was picked stands: being read, here (with what didn't come), or why not.
type Went = { going?: true; file?: true; href?: string; docs?: number; notes?: string[]; error?: string };

export function FromChatGPT({ open, onClose, ask }: { open: boolean; onClose: () => void; ask: (text: string, machine: string) => void }) {
  return (
    <Dialog open={open} onClose={onClose} className={MODAL_FORM} label="Import from ChatGPT">
      <Picker onClose={onClose} ask={ask} />
    </Dialog>
  );
}

// The kinds there are that don't come yet, one of each.
const OTHERS: Record<string, string> = { Sheets: "sheet", Whiteboards: "whiteboard" };
const KIND = { page: ["Page", "note"], site: ["Site", "code"], slides: ["Slides", "slides"] } as const;
// Your machines that run Codex.
const withCodex = (data: ReturnType<typeof useApp.getState>["data"]): { name: string; off: boolean }[] => {
  const out = new Map<string, boolean>();
  for (const a of data?.agents || []) if (a.mine !== false && a.runtime === "codex" && !a.machine_gone) out.set(a.machine || data!.machine || "", !!a.machine_off);
  return [...out].filter(([name]) => name).map(([name, off]) => ({ name, off }));
};

function Picker({ onClose, ask }: { onClose: () => void; ask: (text: string, machine: string) => void }) {
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me?.username || "");
  const machines = withCodex(data);
  const on = machines.filter((m) => !m.off).map((m) => m.name);
  const [lists, setLists] = useState<Record<string, GptList | null>>({});
  const [went, setWent] = useState<Record<string, Went>>({});
  const [q, setQ] = useState("");
  const read = (names: string[]) => {
    for (const name of names) {
      setLists((s) => ({ ...s, [name]: null }));
      void post<GptList>("/api/chatgpt", { machine: name }, { quiet: true }).then((r) => setLists((s) => ({ ...s, [name]: r.ok ? r.data : { why: r.data.error || `${name} didn't answer.`, items: [] } })));
    }
  };
  useEffect(() => read(on), [on.join()]);

  // One that several machines have, once: from the one its code is on.
  const items = useMemo(() => {
    const by = new Map<string, Item>();
    for (const [machine, l] of Object.entries(lists)) for (const i of l?.items || []) {
      const had = by.get(i.id);
      if (!had || (i.ready && !had.ready) || (i.folder && !had.folder)) by.set(i.id, { ...i, machine });
    }
    return [...by.values()].sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || "")));
  }, [lists]);
  const reading = on.some((m) => lists[m] === null || !(m in lists));
  const wrong = Object.entries(lists).filter(([, l]) => l?.why);
  const others = Object.entries(lists).flatMap(([, l]) => Object.entries(l?.others || {}));
  // A page by its link, which may be one that's shared with you and isn't in the list.
  const linked = gptPageOf(q);
  const words = plainWords(q);
  const shown = linked ? items.filter((i) => i.id === linked) : items.filter((i) => plainWords(`${i.title} ${i.space || ""}`).includes(words));
  const rows: Item[] = linked && !shown.length && on.length ? [{ id: linked, kind: "page", title: "The page at that link", url: `https://chatgpt.com/space/${linked}`, updated: null, machine: on[0] }] : shown;

  const bring = async (i: Item) => {
    // Slides: where to get the file, then the file.
    if (i.kind === "slides" && !went[i.id]?.file) return setWent((s) => ({ ...s, [i.id]: { file: true } }));
    if (i.kind === "slides")
      return pickArtifact(
        async ({ files, notes }) => {
          setWent((s) => ({ ...s, [i.id]: { going: true } }));
          const r = await post<{ id: string }>("/api/pages/artifact", { files, title: i.title, from: i.url }, { quiet: true });
          setWent((s) => ({ ...s, [i.id]: r.ok ? { href: pageHref({ id: r.data.id }), notes } : { file: true, error: r.data.error || `${location.host} didn't answer.` } }));
        },
        false,
        ".pptx",
      );
    setWent((s) => ({ ...s, [i.id]: { going: true } }));
    const r = await post<{ href?: string; docs?: number; notes?: string[] }>("/api/chatgpt/import", { machine: i.machine, [i.kind]: i.id }, { quiet: true });
    setWent((s) => ({ ...s, [i.id]: r.ok ? { href: r.data.href, docs: r.data.docs, notes: r.data.notes || [] } : { error: r.data.error || `${i.machine} didn't answer.` } }));
  };
  // One that was brought in before, by where it came from.
  const had = (i: Item): string | null => {
    const n = i.url && (data?.notes || []).find((x) => x.from === i.url && !x.archived);
    const p = i.url && (data?.pages || []).find((x) => x.from === i.url && !x.archived);
    return n ? noteHref(n.id) : p ? pageHref(p) : null;
  };

  return (
    <>
      <ModalHead title="Import from ChatGPT" onClose={onClose} />
      <div className="gpt">
        {!machines.length ? (
          <p className="gpt-none">
            No machine of yours has Codex signed in with ChatGPT. <a href={setupHref(me, "codex")} onClick={onClose}>Add Codex</a>
          </p>
        ) : !on.length ? (
          <p className="gpt-none">{listText(machines.map((m) => m.name))} {machines.length === 1 ? "is" : "are"} off.</p>
        ) : (
          <>
            <label className="at-find gpt-find">
              <Icon name="search" />
              <input type="search" placeholder="Search, or paste a link" aria-label="Search, or paste a link" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            <ul className="gpt-list" aria-busy={reading}>
              {rows.map((i) => (
                <Row key={i.id} i={i} went={went[i.id]} had={had(i)} bring={() => void bring(i)} ask={ask} onClose={onClose} many={on.length > 1} />
              ))}
            </ul>
            {reading ? (
              <p className="gpt-none" role="status">
                Reading your ChatGPT…
              </p>
            ) : !rows.length && (items.length || !wrong.length) ? (
              <p className="gpt-none">{items.length ? `No match for “${q.trim()}”.` : "Nothing in your ChatGPT yet."}</p>
            ) : null}
            {wrong.map(([name, l]) => (
              <p key={name} className="gpt-none">
                {l!.why}{" "}
                <button className="link-btn" type="button" onClick={() => read([name])}>
                  Try again
                </button>
              </p>
            ))}
            {others.length && !q ? <p className="gpt-none">{listText(others.map(([k, n]) => plural(n, OTHERS[k] || "other file")))}: no import yet.</p> : null}
          </>
        )}
      </div>
    </>
  );
}

function Row({ i, went, had, bring, ask, onClose, many }: { i: Item; went?: Went; had: string | null; bring: () => void; ask: (text: string, machine: string) => void; onClose: () => void; many: boolean }) {
  const site = i.kind === "site";
  const href = went?.href || had;
  const agent = site && !i.ready && !!i.folder;
  const where = [KIND[i.kind][0], i.space, i.updated ? `Edited ${agoText(i.updated)}` : "", many && i.folder ? i.machine : ""].filter(Boolean).join(" · ");
  return (
    <li className="gpt-row" data-gpt={i.id}>
      <span className="gpt-ico">{i.emoji || <Icon name={KIND[i.kind][1]} />}</span>
      <span className="gpt-t">
        {i.url ? (
          <a href={i.url} target="_blank" rel="noopener noreferrer" title="Open in ChatGPT">
            {i.title}
          </a>
        ) : (
          <b>{i.title}</b>
        )}
        <span className="fb-n">
          {where}
          {had && !went ? (
            <>
              {" · "}
              <button className="link-btn" type="button" onClick={bring}>
                Import again
              </button>
            </>
          ) : null}
        </span>
        {site && !i.folder ? <span className="fb-n">No code on your machines</span> : null}
        {went?.file ? (
          <span className="fb-n">
            <a href={i.url || "https://chatgpt.com"} target="_blank" rel="noopener noreferrer">
              Download the deck as PowerPoint
            </a>{" "}
            in ChatGPT, then choose the file.
          </span>
        ) : null}
        {went?.error ? <span className="gpt-err">{went.error}</span> : null}
        {went?.href && (went.docs || 1) > 1 ? <span className="fb-n">With {plural(went.docs! - 1, "page")} inside</span> : null}
        {went?.notes?.length ? (
          <ul className="gpt-notes">
            {went.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        ) : null}
      </span>
      {went?.going ? (
        <span className="gpt-go" role="status">
          Importing…
        </span>
      ) : href ? (
        <a className="btn btn--line btn--sm" href={href} onClick={onClose}>
          Open
        </a>
      ) : agent ? (
        <button className="btn btn--line btn--sm" type="button" title={`An agent on ${i.machine} builds the site`} onClick={() => ask(`My ChatGPT site “${i.title}”${i.url ? ` (${i.url})` : ""}. Its code is in ${i.folder} on ${i.machine}.`, i.machine)}>
          Ask an agent
        </button>
      ) : site && !i.folder ? null : (
        <button className="btn btn--dark btn--sm" type="button" onClick={bring}>
          {went?.file ? "Choose file" : went?.error ? "Try again" : "Import"}
        </button>
      )}
    </li>
  );
}
