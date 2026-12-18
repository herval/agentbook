// What an app keeps (design/unified-artifacts.md, "App"): rows outside its files, which its page reads and writes with
// `await claude.use("db")`, and agents with ab_artifact_data. A row is a JSON object at a path: collections and the rows
// in them take turns, so "tasks/t1" is a row and "tasks" a collection ("boards/b1/columns/c2" is a row four deep).
// It's the shape claude.ai's artifacts have, so a page from there runs as it is.
//
// Who may read and write where goes by rules, which the app's agentbook.json says (below), on how much of the app
// someone has: `view` (they see it), `interact`, `admin` (they can edit it), `owner`. With none, whoever
// sees it reads, and `interact` and up writes. On agentbook a person has view, admin or owner; nobody has interact alone.
// - A rule holds at its path and below, and a deeper one takes its place there; a level it leaves out comes from above.
// - "votes/{self}" is each person's own part of "votes": nobody else reaches it, the app's owner neither, unless a rule
//   at "votes" lets them. "data/users/{self}" is there without being said. `self` is a level nobody has.
//
// This runs where the rows are (server/api/app-data.ts) and in agentbook-cli: plain values, no Node here.

import type { ArtifactFiles } from "./types.ts";

// The file that says what an app is allowed: { "capabilities": { "db": { "rules": [{ path, read?, write? }] }, "artifact":
// { "publish": false } } }, as claude.ai's declarations are. An app without one has everything, with the rules above.
export const APP_JSON = "agentbook.json";
export const ROW_BYTES = 256 * 1024;
export const ROW_DEPTH = 32;
export const ROWS_MAX = 25_000; // in one app
export const ROWS_BYTES = 64 * 1024 * 1024; // all of them together
const RULES_MAX = 64;

export type Level = "view" | "interact" | "admin" | "owner";
type RuleLevel = Level | "self";
export interface RowRule {
  path: string;
  read?: RuleLevel;
  write?: RuleLevel;
}
export interface AppSays {
  rules: RowRule[];
  // Whether its page may save itself as a new version ({ artifact: { publish: false } } says no).
  publish: boolean;
}
// Who is asking: how much of the app they have, and their id in it.
export interface RowsWho {
  level: Level;
  self: string;
}
// What a call answers with when it's refused: claude.ai's codes, which a page tells apart.
export class RowsError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
const bad = (message: string) => new RowsError("invalid_argument", message);

const ORDER: Record<string, number> = { view: 0, interact: 1, admin: 2, owner: 3, self: 9 };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/* ---------- paths ---------- */

const SEGMENT = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;
// What's wrong with a path, or null. `rows`: an even number of parts (a row) or odd (a collection).
export function pathProblem(path: unknown, rows?: boolean): string | null {
  if (typeof path !== "string" || !path) return "A path is words with / between them, like tasks/t1.";
  const s = path.split("/");
  if (path.length > 1000 || s.length > 16) return "That path is too long: 16 parts and 1000 characters at most.";
  const odd = s.find((x) => !SEGMENT.test(x) || x === "." || x === "..");
  if (odd !== undefined) return `"${path}" can't be a path: each part is letters, digits and _ - . ~ : @ +.`;
  if (rows === true && s.length % 2) return `"${path}" is a collection (${s.length} part${s.length === 1 ? "" : "s"}); a row's path has an even number, like ${path}/one.`;
  if (rows === false && s.length % 2 === 0) return `"${path}" is a row (${s.length} parts); a collection's path has an odd number.`;
  return null;
}
export const isRowPath = (path: string) => path.split("/").length % 2 === 0;
export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const idOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/* ---------- rules ---------- */

const SELF = "{self}";
// What an app's agentbook.json says, or what's wrong with it.
export function appSays(text: string | null): AppSays | { error: string } {
  const none: AppSays = { rules: [], publish: true };
  if (text == null) return none;
  const no = (why: string) => ({ error: `${APP_JSON}: ${why}` });
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return no(`it isn't JSON (${(e as Error).message}).`);
  }
  const caps = isObj(v) ? v.capabilities : null;
  if (!isObj(v) || (v.capabilities !== undefined && !isObj(caps))) return no('it says { "capabilities": { "db": { "rules": […] } } }.');
  const db = isObj(caps) ? caps.db : null;
  const publish = !(isObj(caps) && isObj(caps.artifact) && caps.artifact.publish === false);
  const given = isObj(db) ? db.rules : undefined;
  if (given === undefined) return { ...none, publish };
  if (!Array.isArray(given)) return no("db.rules is a list: [{ path, read?, write? }].");
  if (given.length > RULES_MAX) return no(`at most ${RULES_MAX} rules.`);
  const rules: RowRule[] = [];
  for (const r of given) {
    if (!isObj(r) || typeof r.path !== "string") return no("each of db.rules is { path, read?, write? }.");
    const path = r.path.replace(/^\/+|\/+$/g, "");
    const own = path === SELF || path.endsWith(`/${SELF}`);
    const plain = own ? path.slice(0, -SELF.length).replace(/\/$/, "") : path;
    if (plain.includes("{")) return no(`"${r.path}": ${SELF} is the last part of a path, and the only one in braces.`);
    const wrong = plain ? pathProblem(plain) : null;
    if (wrong) return no(wrong);
    for (const k of ["read", "write"] as const) if (r[k] !== undefined && !(typeof r[k] === "string" && Object.hasOwn(ORDER, r[k]))) return no(`"${r.path}": ${k} is view, interact, admin, owner or self.`);
    if (r.write === "view") return no(`"${r.path}": write is interact at the least: someone who only sees an app writes nothing.`);
    if (own && (r.read === "self" || r.write === "self")) return no(`"${r.path}": self goes on the rule at "${plain}", not on each person's own part.`);
    if (rules.some((x) => x.path === path)) return no(`"${path}" has two rules.`);
    rules.push({ path, ...(r.read ? { read: r.read as RuleLevel } : {}), ...(r.write ? { write: r.write as RuleLevel } : {}) });
  }
  const at = (path: string) => rules.find((r) => r.path === path);
  for (const r of rules) {
    const under = at(r.path ? `${r.path}/${SELF}` : SELF);
    if (under && (!r.read || !r.write)) return no(`"${r.path}" has each person's own part under it ("${under.path}"), so its rule says both read and write.`);
    if (!under && (r.read === "self" || r.write === "self")) return no(`"${r.path}": self is for a rule with each person's own part under it: add one at "${r.path}/${SELF}".`);
    if (r.read === "self" && r.write !== "self") return no(`"${r.path}": read "self" goes with write "self".`);
    if (under && r.write === "self" && (!under.read || !under.write)) return no(`"${under.path}" says both read and write, as "${r.path}" keeps everyone else out.`);
  }
  return { rules, publish };
}
// The levels a path asks for, for one person, or null where nobody but another person reaches.
export function levelsAt(rules: RowRule[], path: string, self: string): { read: RuleLevel; write: RuleLevel } | null {
  const at = (p: string) => rules.find((r) => r.path === p);
  const parts = path ? path.split("/") : [];
  let now: { read: RuleLevel; write: RuleLevel } = { read: "view", write: "interact" };
  for (let i = 0; i <= parts.length; i++) {
    const here = parts.slice(0, i).join("/");
    const r = at(here);
    if (r) now = { read: r.read || now.read, write: r.write || now.write };
    if (i === parts.length) break;
    const own = at(here ? `${here}/${SELF}` : SELF) || (here === "data/users" ? { path: "", read: undefined, write: undefined } : null);
    if (!own) continue;
    if (parts[i] !== self) {
      // Someone else's part: only what a rule right at the prefix lets.
      if (!r) return null;
      continue;
    }
    const mine = { read: own.read || now.read, write: own.write || now.write };
    const more = (a: RuleLevel, b: RuleLevel) => (ORDER[a] <= ORDER[b] ? a : b);
    now = r ? { read: more(mine.read, now.read), write: more(mine.write, now.write) } : mine;
  }
  // Whoever writes reads.
  return { read: ORDER[now.read] <= ORDER[now.write] ? now.read : now.write, write: now.write };
}
const has = (who: RowsWho, level: RuleLevel) => level !== "self" && ORDER[who.level] >= ORDER[level];
export function mayRead(rules: RowRule[], path: string, who: RowsWho): boolean {
  const l = levelsAt(rules, path, who.self);
  return !!l && has(who, l.read);
}
export function mayWrite(rules: RowRule[], path: string, who: RowsWho): boolean {
  const l = levelsAt(rules, path, who.self);
  return !!l && has(who, l.write);
}

/* ---------- rows ---------- */

// A row's body as it's kept (JSON), or a throw that says what's wrong with it.
export function rowText(data: unknown): string {
  if (!isObj(data)) throw bad("A row is a JSON object: { … }.");
  const deep = (v: unknown, n: number): boolean => n > ROW_DEPTH || (!!v && typeof v === "object" && Object.values(v).some((x) => deep(x, n + 1)));
  if (deep(data, 1)) throw bad(`A row goes ${ROW_DEPTH} levels deep at most.`);
  const text = JSON.stringify(data);
  if (new TextEncoder().encode(text).length > ROW_BYTES) throw bad(`A row is ${ROW_BYTES / 1024} KB at most.`);
  return text;
}
// What takes a field out of a row it's merged into, at any depth, as claude.ai and Open Artifacts have it.
export const GONE = { __delete__: true } as const;
const isGone = (v: unknown): boolean => isObj(v) && v.__delete__ === true && Object.keys(v).length === 1;
// `data` merged into a row's body: objects into objects, GONE takes a field out, and anything else (a list too) goes in
// place of what was there.
export function merged(was: Record<string, unknown>, data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...was };
  for (const [k, v] of Object.entries(data)) {
    if (isGone(v)) delete out[k];
    else Object.defineProperty(out, k, { value: isObj(v) ? merged(isObj(out[k]) ? out[k] : {}, v) : v, enumerable: true, configurable: true, writable: true });
  }
  return out;
}

/* ---------- a query of a collection ---------- */

export interface RowsQuery {
  where?: [string, string, unknown][];
  order?: [string, "asc" | "desc"] | null;
  limit?: number | null;
}
const OPS = ["==", "!=", "<", "<=", ">", ">=", "in", "not-in", "array-contains"];
// A query as it came, checked.
export function queryFrom(v: unknown): RowsQuery {
  const q = isObj(v) ? v : {};
  const where = q.where == null ? [] : q.where;
  if (!Array.isArray(where) || where.length > 10) throw bad("where takes up to 10 filters: [field, op, value].");
  for (const w of where) {
    if (!Array.isArray(w) || typeof w[0] !== "string" || !w[0]) throw bad("A filter is [field, op, value].");
    if (!OPS.includes(String(w[1]))) throw bad(`"${w[1]}" isn't an operator: ${OPS.join(", ")}.`);
    if ((w[1] === "in" || w[1] === "not-in") && (!Array.isArray(w[2]) || w[2].length > 30)) throw bad(`${w[1]} takes a list of up to 30 values.`);
  }
  let order: RowsQuery["order"] = null;
  if (q.order != null) {
    const [field, dir = "asc"] = Array.isArray(q.order) ? q.order : [q.order];
    if (typeof field !== "string" || !field || (dir !== "asc" && dir !== "desc")) throw bad('orderBy takes a field, and "asc" or "desc".');
    order = [field, dir];
  }
  const limit = q.limit == null ? null : Number(q.limit);
  if (limit != null && (!Number.isInteger(limit) || limit < 1 || limit > 1000)) throw bad("limit is 1 to 1000.");
  return { where: where as RowsQuery["where"], order, limit };
}
const kindRank = (v: unknown) => (v === null ? 0 : typeof v === "boolean" ? 1 : typeof v === "number" ? 2 : typeof v === "string" ? 3 : 4);
const stable = (v: unknown): string => JSON.stringify(v, (_, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const same = (a: unknown, b: unknown) => a === b || (!!a && !!b && typeof a === "object" && typeof b === "object" && stable(a) === stable(b));
function compare(a: unknown, b: unknown): number {
  const k = kindRank(a) - kindRank(b);
  if (k) return k;
  if (typeof a === "number" || typeof a === "boolean") return Number(a) - Number(b);
  const [x, y] = typeof a === "string" ? [a, String(b)] : [stable(a), stable(b)];
  return x < y ? -1 : x > y ? 1 : 0;
}
function fits(data: Record<string, unknown>, [field, op, value]: [string, string, unknown]): boolean {
  if (!Object.hasOwn(data, field)) return false;
  const v = data[field];
  if (op === "==") return same(v, value);
  if (op === "!=") return !same(v, value);
  if (op === "in") return (value as unknown[]).some((x) => same(v, x));
  if (op === "not-in") return !(value as unknown[]).some((x) => same(v, x));
  if (op === "array-contains") return Array.isArray(v) && v.some((x) => same(x, value));
  if (kindRank(v) !== kindRank(value)) return false;
  const c = compare(v, value);
  return op === "<" ? c < 0 : op === "<=" ? c <= 0 : op === ">" ? c > 0 : c >= 0;
}
// A collection's rows that a query asks for, in its order: by id, or by a field, with the rows that lack it last.
export function runQuery<T extends { id: string; data: Record<string, unknown> }>(rows: T[], q: RowsQuery): T[] {
  const out = rows.filter((r) => (q.where || []).every((w) => fits(r.data, w)));
  const byId = (a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  if (!q.order) out.sort(byId);
  else {
    const [field, dir] = q.order;
    out.sort((a, b) => {
      const [x, y] = [Object.hasOwn(a.data, field), Object.hasOwn(b.data, field)];
      if (x !== y) return x ? -1 : 1;
      return (x ? compare(a.data[field], b.data[field]) * (dir === "desc" ? -1 : 1) : 0) || byId(a, b);
    });
  }
  return q.limit ? out.slice(0, q.limit) : out;
}

// A mark of a query's rows by their ids, in order. A page that asks again sends its rows' (`mark`) and the rev they were
// read at (`since`), and gets only the rows changed since, with the ids in order when the mark isn't the same: one cell
// typed in a long list sends one row. The page's copy is this one's own text (server/app-bridge.ts), so no types in it.
export const rowsMark = ((ids) => {
  let a = 7;
  let b = 11;
  for (const id of ids) {
    for (let i = 0; i <= id.length; i++) {
      const c = i < id.length ? id.charCodeAt(i) : 47;
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677) + (a >>> 15);
    }
  }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}) as (ids: string[]) => string;

// What's wrong with an app's agentbook.json among its files, or null (a write is refused with it).
export function appProblem(files: ArtifactFiles | Record<string, { sha?: unknown }>, textOf: (sha: string) => string | null): string | null {
  const f = (files as Record<string, { sha?: unknown }>)[APP_JSON];
  const text = f ? textOf(String(f.sha || "")) : null;
  const r = appSays(text);
  return "error" in r ? r.error : null;
}
