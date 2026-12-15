// Rows, as a dashboard's page reads them (./main.ts): objects by column, with the columns' order. From a CSV, from an
// answer that is rows already, or from what a loader returned.

export type Cell = string | number | boolean | null;
export type Row = Record<string, Cell>;
export interface Table {
  columns: string[];
  rows: Row[];
  truncated?: boolean;
  meta?: { label: string; value: string; type?: string; lang?: string }[];
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// Rows with their columns: the ones given, then any a row has besides. A nested value is its JSON, so every cell shows.
export function tableOf(columns: string[] | null | undefined, given: unknown[], more: { truncated?: boolean; meta?: Table["meta"] } = {}): Table {
  const cols = [...(columns || [])].map(String);
  const known = new Set(cols);
  const rows = given.map((r) => {
    const o = (Array.isArray(r) ? Object.fromEntries(cols.map((c, i) => [c, r[i] ?? null])) : r) as Record<string, unknown>;
    let out = o;
    for (const k of Object.keys(o)) {
      if (!known.has(k)) {
        known.add(k);
        cols.push(k);
      }
      if (o[k] !== null && typeof o[k] === "object") {
        if (out === o) out = { ...o };
        out[k] = JSON.stringify(o[k]);
      }
    }
    return out as Row;
  });
  return { columns: cols, rows, ...(more.truncated ? { truncated: true } : {}), ...(Array.isArray(more.meta) ? { meta: more.meta.filter((m) => m && (typeof m.value === "string" || m.type === "certified")) } : {}) };
}

// An answer that's rows: a list of objects, or one under rows, data or results; with its columns beside, as names or as
// { name }; or null when it's something else.
export function rowsIn(v: unknown): Table | null {
  const named = (c: unknown) => (Array.isArray(c) && c.length ? c.map((x) => (isObj(x) ? String(x.name ?? "") : String(x))) : null);
  const list = (x: unknown, columns: string[] | null) => Array.isArray(x) && x.every((r) => isObj(r) || (Array.isArray(r) && columns)) && (x.length > 0 || columns !== null);
  if (Array.isArray(v)) return v.every(isObj) ? tableOf((v as { columns?: string[] }).columns, v) : null;
  if (!isObj(v)) return null;
  const columns = named(v.columns);
  for (const k of ["rows", "data", "results"]) if (list(v[k], columns) || (k === "rows" && Array.isArray(v[k]) && !(v[k] as unknown[]).length)) return tableOf(columns, v[k] as unknown[], { truncated: v.truncated === true, meta: v.meta as Table["meta"] });
  return null;
}

// A CSV's rows, its cells as text and an empty one null, split by what its first line has most of (or `by`).
export function csvFrom(text: string, by = ""): Table {
  const t = text.replace(/^\ufeff/, "");
  const head = t.slice(0, (t.search(/[\r\n]/) + 1 || t.length + 1) - 1);
  const sep = by || [",", ";", "\t"].map((s) => [s, head.split(s).length] as const).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const lines: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    const line = lines[lines.length - 1];
    if (quoted) {
      if (c !== '"') line[line.length - 1] += c;
      else if (t[i + 1] === '"') {
        line[line.length - 1] += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && line[line.length - 1] === "") quoted = true;
    else if (c === sep) line.push("");
    else if (c === "\n") lines.push([""]);
    else if (c !== "\r") line[line.length - 1] += c;
  }
  const [names = [], ...rest] = lines.filter((l) => l.length > 1 || l[0] !== "");
  const columns = names.map((n, i) => n.trim() || `column ${i + 1}`);
  return { columns, rows: rest.map((l) => Object.fromEntries(columns.map((c, i) => [c, l[i] === undefined || l[i] === "" ? null : l[i]]))) };
}
