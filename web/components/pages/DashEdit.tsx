// A dashboard while it's edited by hand: the editor of @open-relics/react over a copy of its widgets (dash-files.ts),
// which goes as one version when it's saved (grid.tsx's saveEdit). What an agent writes meanwhile stays, except on the
// widgets that were changed here. A panel shows what it does on the page: agentbook draws that, inside the editor.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Host } from "@open-relics/react";
import type { PanelWays, RelicEditorProps } from "@open-relics/react/editor";
import type * as Editors from "../../edit/main.tsx";
import { loadEditors } from "../../lib/editors.ts";
import { openWeb } from "../../lib/links.ts";
import { localPic, mdUrl, pagePics } from "../../lib/markdown.ts";
import { useApp } from "../../lib/store.ts";
import { effectiveTheme, onThemeChange } from "../../lib/theme.ts";
import type { PageEdit, PageRow } from "../../lib/types.ts";
import type { Widget } from "../../../plugin/shared/types.ts";
import { PAGE_WIDGETS } from "../../../plugin/shared/pages.ts";
import { Formula } from "../../relic/Formula.tsx";
import { PageTasks } from "../tasks/Lists.tsx";
import { Mermaid } from "../visual/Mermaid.tsx";
import { NotByHand, widgetsOf } from "./dash-files.ts";
import { PanelDraft } from "./dash.tsx";
import { DraftFrame, narrowed, RewritesLine, tellFrames } from "./grid.tsx";
import { pageById } from "./pages.ts";
import type { PageRec } from "./pages.ts";
import { changeEdit, useEdit } from "./state.ts";
import { WFilter, WidgetBody } from "./widgets.tsx";

type Panel = Parameters<NonNullable<PanelWays["draw"]>>[0];
type Params = NonNullable<Host["params"]>;
// The filters as they're picked in the editor: each has one value, or none.
const filtersIn = (params: Params): Record<string, string> => Object.fromEntries(Object.entries(params).filter((x): x is [string, string] => typeof x[1] === "string" && x[1] !== ""));

const asks = (panel: Panel) => !!(panel.query || panel.dataset);

// What a panel shows, as its card on the page does (grid.tsx's WidgetCard, dash.tsx's DashCard).
function Body({ pid, panel, params }: { pid: string; panel: Panel; params: Params }) {
  const p = useApp((s) => pageById(pid, s.data));
  const e = useEdit(p);
  if (!p || !e) return null;
  const was = e.widgets.find((w) => w.id === panel.id);
  const w = { ...was, id: panel.id, type: panel.type, title: panel.title || "", data: panel.data || {} } as Widget;
  if (asks(panel)) return was?.query ? <PanelDraft p={p} w={{ ...was, ...w, shape: panel.shape as Widget["shape"], thresholds: panel.thresholds as Widget["thresholds"] }} /> : null;
  if (w.type === "tasks") return <PageTasks p={p as unknown as PageRow} />;
  if (w.type === "html") return <DraftFrame p={p} was={e.original.find((x) => x.id === w.id)} id={w.id} title={w.title} data={w.data} />;
  if (w.type === "filter")
    return (
      <>
        <header className="wg-h">
          <h3>{w.title}</h3>
        </header>
        <WFilter w={w} filters={filtersIn(params)} onPick={(value) => changeEdit((e) => ({ params: { ...e.params, [w.id]: value ?? "" } }))} />
      </>
    );
  const { data, empty } = narrowed({ ...p, widgets: e.widgets }, w, filtersIn(params));
  return empty != null ? <p className="muted">{empty}</p> : <WidgetBody w={{ ...w, data }} pics={pagePics(p)} />;
}
function Kept({ pid, id }: { pid: string; id: string }) {
  const p = useApp((s) => pageById(pid, s.data));
  return p ? <RewritesLine p={p} id={id} /> : null;
}

// How its panels are other than in any app that has this editor. The same object for a page: what it draws is drawn
// again with each other one.
const waysOf = (pid: string): PanelWays => ({
  draw: (panel, params) => <Body pid={pid} panel={panel} params={params} />,
  under: (panel) => <Kept pid={pid} id={panel.id} />,
  look: (panel) => `card wg wg--${panel.type}${asks(panel) ? " pn" : ""}`,
  // Tasks are the person's own, on their list, with their boxes: ticked and written there.
  theirs: ["tasks"],
  without: ["name", "limits", "boxes", "begins", "time"],
  // One of its own, never one that was there: comments and versions go by it.
  id: (like) => `${like.replace(/-[a-z0-9]{8}$/, "").slice(0, 40)}-${Date.now().toString(36)}`,
  most: PAGE_WIDGETS,
});

export function DashEdit({ p, e }: { p: PageRec; e: PageEdit }) {
  const [editors, setEditors] = useState<typeof Editors | null>(null);
  const [failed, setFailed] = useState(0);
  const [tries, setTries] = useState(0);
  const theme = useSyncExternalStore(onThemeChange, effectiveTheme);
  const me = useApp((s) => s.me?.username);
  useEffect(() => {
    let on = true;
    loadEditors("dashboard").then((m) => on && setEditors(m), () => on && setFailed(tries + 1));
    return () => void (on = false);
  }, [tries]);
  // The live blocks hear what the others say by now.
  useEffect(() => tellFrames());
  const pid = p.id;
  const { original } = e;
  const ways = useMemo(() => waysOf(pid), [pid]);
  const host = useMemo<Host>(() => {
    // A picture that's on the page, as agentbook has it (Markdown.tsx). One that was just typed shows once it's saved.
    const text = JSON.stringify(original);
    const pic = (url: string) => (text.includes(url) ? `${pagePics({ id: pid })}?url=${encodeURIComponent(url)}` : undefined);
    return {
      params: e.params,
      onParamsChange: (params) => change(original, () => ({ params })),
      breaks: true,
      pictureUrl: pic,
      assetUrl: (path) => mdUrl(`/${path}`) ?? [`/${path}`, path].filter(localPic).map(pic).find(Boolean),
      openLink: openWeb,
      renderBlock: (kind, source) => (kind === "mermaid" ? <Mermaid src={source} /> : <Formula source={source} inline={kind === "inlineMath"} />),
    };
  }, [pid, original, e.params]);
  if (failed > tries)
    return (
      <section className="card empty-card">
        <p>The editor couldn't be loaded: agentbook can't be reached.</p>
        <button className="btn" type="button" onClick={() => setTries(failed)}>
          Try again
        </button>
      </section>
    );
  if (!editors) return <p className="muted pg-wait">Loading the editor…</p>;
  const { RelicEditor, Refused } = editors;
  const onChange: RelicEditorProps["onChange"] = (files) => {
    try {
      const widgets = widgetsOf(files as Record<string, string>, original, p.dash);
      change(original, ({ n }) => ({ files: files as Record<string, string>, widgets, n: n + 1 }));
    } catch (e) {
      if (e instanceof NotByHand) throw new Refused(e.message);
      throw e;
    }
  };
  return <RelicEditor files={e.files} host={host} onChange={onChange} panels={ways} theme={theme} user={me} onFile={null} className="pg-ed" />;
}
// What's typed last may come just after the edit has ended: that's for no other one.
const change = (original: Widget[], fn: (e: PageEdit) => Partial<PageEdit>) => changeEdit((e) => (e.original === original ? fn(e) : {}));
