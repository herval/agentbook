// Agent Book supplies the data and actions. Open Relics draws the same panels in a page,
// a live dashboard, a shared copy and a thread attachment.
import type { ReactNode } from "react";
import { Chart, Filter, LinkCard, List, MetricPanel, Options, Table, Tasks, TextBlock } from "@open-relics/react";
import "@open-relics/react/dashboard.css";
import { webUrl } from "../../lib/format.ts";
import { picUrl } from "../../lib/markdown.ts";
import { getApp } from "../../lib/store.ts";
import type { ChartSeries, TableCell, Text, Widget, WidgetData } from "../../../plugin/shared/types.ts";
import { sortsAsNumber, tableBars, tableOrder, tableSort } from "../../lib/visual.ts";
import type { DiagramIn } from "../../lib/visual.ts";
import { Diagram } from "../visual/Diagram.tsx";
import { Markdown } from "../Markdown.tsx";
import { periodLabel, dateLabel } from "./pages.ts";
import { setPageUi, usePageUi } from "./state.ts";

export type DrawnSeries = ChartSeries & { color?: string; dash?: boolean };
export type ChartLine = { value: number; label?: Text; tone?: string };
export type ChartData = Omit<WidgetData, "series" | "target"> & { series?: DrawnSeries[] | (number | null)[]; target?: ChartLine | null; target2?: ChartLine | null; axis?: string[]; times?: number[]; zoom?: string };
export type WidgetAct = ((act: string, i: number, text: Text) => Promise<boolean>) | null;
export const SERIES = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#4a3aa7", "#e34948"];
export const chartNum = (v: number) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : String(+Number(v).toFixed(2)));
export const chartSeriesHas = (s: ChartSeries) => (s.values || []).some((v) => v != null) || (s.points || []).length > 0;

export function WMetric({ d }: { d: WidgetData }) {
  return <MetricPanel data={{ ...d }} />;
}

export function WChart({ d, title, onZoom }: { d: ChartData; title?: Text; onZoom?: (from: number, to: number) => void }) {
  // Keep matching periods the same color, and never take a CSS value from a saved chart.
  const colors = d.series?.map((s, i) => {
    const color = s && typeof s === "object" ? s.color : undefined;
    if (color && SERIES.includes(color)) return color;
    return color === "var(--hue)" || d.series?.length === 1 ? "var(--or-accent, #2a78d6)" : SERIES[i % SERIES.length];
  });
  return (
    <Chart data={{ ...d }} title={title} colors={colors} formatLabel={dateLabel} formatNumber={chartNum}
      onZoom={d.zoom && onZoom ? (from, to) => { if (to - from >= 60_000) onZoom(from, to); } : undefined} />
  );
}

// Preserve the agent's initial order and the reader's temporary choice across live updates.
// Older attachments have object rows. Normalize those before calculating sort keys and bars.
export function WTable({ d, sortKey = "" }: { d: WidgetData; sortKey?: string }) {
  const mine = usePageUi((s) => (sortKey ? s.tblSort[sortKey] : null));
  const raw: unknown[] = Array.isArray(d.rows) ? d.rows : [];
  const columns = d.columns?.length ? d.columns : Object.keys(raw.find((r) => r && typeof r === "object" && !Array.isArray(r)) || {});
  const rows: TableCell[][] = raw.map((r) => Array.isArray(r) ? r : columns.map((c) => (r as Record<string, TableCell>)?.[c] ?? null));
  const def = tableSort({ columns, rows, sort: d.sort });
  const by = (sortKey && rows.length > 1 && mine) || def;
  const sorted = by && by.col < columns.length ? by : null;
  const ordered = sorted ? tableOrder(rows, sorted.col, sorted.dir).map((i) => rows[i]) : rows;
  const sortBy = (col: number) => {
    const dir = sorted?.col === col ? sorted.dir : "";
    const first = sortsAsNumber(rows, col) ? "desc" : "asc";
    const next = !dir ? first : dir === "asc" ? "desc" : "asc";
    setPageUi((s) => {
      const tblSort = { ...s.tblSort };
      if ((dir && sortKey in tblSort && dir !== first) || (def?.col === col && def.dir === next)) delete tblSort[sortKey];
      else tblSort[sortKey] = { col, dir: next };
      return { tblSort };
    });
  };
  return (
    <Table data={{ columns, rows: ordered, formats: d.formats }} bars={tableBars(ordered, columns.length)}
      manualSort={{ by: sorted && { col: sorted.col, dir: sorted.dir === "desc" ? "desc" : "asc" }, onSort: sortKey && rows.length > 1 ? sortBy : undefined }}
      empty={<p className="muted">No rows yet.</p>} />
  );
}

export function WLink({ d }: { d: WidgetData }) {
  return webUrl(d.url) ? <LinkCard data={{ ...d }} linkHref={webUrl} /> : <p className="muted">No link yet.</p>;
}

export function WFilter({ w, filters, onPick }: { w: Widget; filters: Record<string, string>; onPick: (value: string | null) => void }) {
  const d = w.data || {};
  const on = filters[w.id] || null;
  const values = d.values || [];
  const time = d.kind === "time";
  return (
    <Filter label={String(w.title || w.id)} values={on && !values.includes(on) ? [...values, on] : values}
      value={on} all={d.all || (time ? "All time" : "All")} format={time ? (v) => periodLabel(v, true) : undefined} onChange={onPick} />
  );
}

export function WidgetBody({ w, pics = null, sortKey = "", act = null, tasks = null, onZoom }: { w: Pick<Widget, "type" | "title"> & { data?: WidgetData | ChartData }; pics?: string | null; sortKey?: string; act?: WidgetAct; tasks?: ReactNode; onZoom?: (from: number, to: number) => void }) {
  const d = (w.data || {}) as WidgetData;
  switch (w.type) {
    case "tasks":
      return tasks ?? <Tasks data={{ ...d }} linkHref={webUrl} />;
    case "metric":
      return <WMetric d={d} />;
    case "chart":
      return <WChart d={d as ChartData} title={w.title} onZoom={onZoom} />;
    case "table":
      return <WTable d={d} sortKey={sortKey} />;
    case "list":
      return <List data={{ ...d }} linkHref={webUrl} viewer={getApp().me?.username} onAction={act ?? undefined} />;
    case "note":
    case "doc":
      return d.text != null && d.text !== "" ? (
        <TextBlock className="wg-text" collapseAfterRem={w.type === "note" ? 12 : undefined}>
          <Markdown className={w.type === "note" ? "wg-note md" : "doc md"} text={String(d.text)} pics={pics} />
        </TextBlock>
      ) : <p className="muted">Empty.</p>;
    case "link":
      return <WLink d={d} />;
    case "options":
      return <Options data={{ ...d }} onAction={act ?? undefined} imageUrl={(src) => webUrl(src) ? picUrl(src, pics) : undefined} numbered />;
    case "diagram":
      return <Diagram dg={d as DiagramIn} title={String(w.title || "")} />;
  }
  return null;
}
