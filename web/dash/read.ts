// The readers a dashboard's loader is handed (`read`, ./main.ts): a warehouse's own answer into typed rows, by the shapes
// their public APIs answer in. One that isn't in a shape known here says so, and its rows can be saved as rows instead.

import { rowsIn, tableOf } from "./rows.ts";
import type { Cell, Table } from "./rows.ts";

type Obj = Record<string, any>;
// What a loader reads `data` from, as claude.ai's readers give it, and `rows` for ours.
export type Got = Table & { data: Table["rows"] };
const got = (t: Table): Got => ({ ...t, data: t.rows });
// A number, unless writing it as one would lose digits.
const numeric = (v: unknown): Cell => {
  const n = Number(v);
  return v === null || v === "" ? null : Number.isFinite(n) && (!Number.isInteger(n) || Number.isSafeInteger(n)) ? n : String(v);
};
const typed = (type: string, v: unknown): Cell => {
  if (v === null || v === undefined) return null;
  if (/^(int|bigint|smallint|tinyint|long|short|float|double|real|numeric|bignumeric|decimal|fixed|number)/i.test(type)) return numeric(v);
  if (/^bool/i.test(type)) return v === true || /^(true|1)$/i.test(String(v));
  return typeof v === "object" ? JSON.stringify(v) : (v as Cell);
};
const failed = (a: Obj | null | undefined) => {
  const e = a?.error || a?.errorResult || a?.status?.error || a?.status?.errorResult;
  if (e) throw new Error(typeof e === "string" ? e : String(e.message || "The query failed."));
};
const unknown = (what: string) => new Error(`agentbook can't read this answer from ${what}. Save its rows with the dashboard instead (saved.as "rows" in dashboard.json).`);

export const read = {
  async bigquery(a: Obj): Promise<Got> {
    failed(a);
    const fields: Obj[] = a?.schema?.fields || [];
    if (fields.length && (Array.isArray(a.rows) || a.rows === undefined)) {
      const rows = (a.rows || []).map((r: Obj) => (Array.isArray(r?.f) ? r.f.map((c: Obj, i: number) => typed(fields[i]?.type || "", c?.v)) : fields.map((f) => typed(f.type || "", r?.[f.name]))));
      return got(tableOf(fields.map((f) => f.name), rows, { truncated: !!a.pageToken }));
    }
    const t = rowsIn(a);
    if (t) return got(t);
    throw unknown("BigQuery");
  },
  async snowflake(a: Obj): Promise<Got> {
    const s = a?.result_set || a;
    failed(s);
    const cols: Obj[] = s?.resultSetMetaData?.rowType || [];
    if (cols.length && Array.isArray(s.data)) return got(tableOf(cols.map((c) => c.name), s.data.map((r: unknown[]) => cols.map((c, i) => typed(c.type || "", r[i]))), { truncated: Number(s.resultSetMetaData.numRows) > s.data.length }));
    const t = rowsIn(s);
    if (t) return got(t);
    throw unknown("Snowflake");
  },
  async databricks(a: Obj): Promise<Got> {
    failed(a);
    const cols: Obj[] = a?.manifest?.schema?.columns || [];
    if (cols.length) return got(tableOf(cols.map((c) => c.name), (a.result?.data_array || []).map((r: unknown[]) => cols.map((c, i) => typed(c.type_name || c.type_text || "", r[i]))), { truncated: a.manifest.truncated === true || !!a.result?.next_chunk_index }));
    const t = rowsIn(a);
    if (t) return got(t);
    throw unknown("Databricks");
  },
  async governed(a: Obj): Promise<Got> {
    const t = rowsIn(a);
    if (t) return got(t);
    throw unknown("that query");
  },
  // A sheet's cells, as rows of values: its head is the row that has every column asked for, else the first with words.
  async sheet(a: Obj, { columns }: { columns?: string[] } = {}): Promise<Got> {
    const grid: unknown[][] | null = [a?.values, a?.cells, a?.rows, a].find((x) => Array.isArray(x) && x.every(Array.isArray)) || null;
    if (!grid) {
      const t = rowsIn(a);
      if (t) return got(t);
      throw unknown("that sheet");
    }
    const value = (c: unknown): Cell => (c && typeof c === "object" ? ((c as Obj).value ?? (c as Obj).v ?? null) : ((c ?? null) as Cell));
    const cells = grid.map((r) => r.map(value));
    const at = cells.findIndex((r) => (columns ? columns.every((c) => r.some((x) => String(x ?? "").trim() === c)) : r.some((x) => x !== null && x !== "")));
    if (at < 0) throw new Error(columns ? `The sheet has no row with the columns ${columns.join(", ")}.` : "The sheet is empty.");
    const names = columns || cells[at].map((x, i) => String(x ?? "").trim() || `column ${i + 1}`);
    const where = names.map((n, i) => (columns ? cells[at].findIndex((x) => String(x ?? "").trim() === n) : i));
    return got(tableOf(names, cells.slice(at + 1).filter((r) => where.some((i) => r[i] !== null && r[i] !== "" && r[i] !== undefined)).map((r) => where.map((i) => r[i] ?? null))));
  },
};
