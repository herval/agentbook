// The functions people's sheets use and the engine (./sheet-engine.ts) lacks, as Google Sheets, Excel and Claude's Sheets
// have them, and those it has that a Sheet wants otherwise: NOW and TODAY go by its time zone, and a random number stays
// until its own cell is written.
//
// A function gets its arguments by value: a range as rows of cells, a date as its number of days, an error as its code.
// One that takes a single text gives one answer for each cell of a range, as ARRAYFORMULA has it.

import vm from "node:vm";

type Scalar = number | string | boolean | Date | null | undefined | { type: "Error"; value: string };
type Arg = Scalar | Scalar[][] | Scalar[];
type Fn = (...args: Arg[]) => Arg;
export interface Registers {
  registerFunction(name: string, fn: (...args: any[]) => any, options?: object): void;
}

const fail = (value: string): Scalar => ({ type: "Error", value });
const NA = fail("#N/A");
const VALUE = fail("#VALUE!");
const isError = (v: unknown): v is string => typeof v === "string" && /^#(N\/A|VALUE!|REF!|DIV\/0!|NUM!|NAME\?|NULL!|SPILL!|CALC!|CIRC!|ERROR!)$/.test(v);
const rowsOf = (a: Arg): Scalar[][] => (Array.isArray(a) ? (Array.isArray(a[0]) ? (a as Scalar[][]) : [a as Scalar[]]) : [[a as Scalar]]);
const flat = (args: Arg[]): Scalar[] => args.flatMap((a) => rowsOf(a).flat());
const one = (a: Arg): Scalar => rowsOf(a)[0]?.[0] ?? null;
const text = (v: Scalar): string => (v == null ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));
const num = (v: Scalar): number => (v == null || v === "" ? 0 : typeof v === "boolean" ? Number(v) : Number(v));
const yes = (a: Arg, otherwise: boolean): boolean => (a === undefined || one(a) == null ? otherwise : typeof one(a) === "string" ? /^true$/i.test(one(a) as string) : !!one(a));
const DAY = 86_400_000;
const dateOf = (days: number): Date => new Date(Date.UTC(1899, 11, 30) + Math.round(days * DAY));

// `fn` of a single value, given for each cell of its first argument when that's a range.
const each =
  (fn: (v: Scalar, ...rest: Arg[]) => Arg): Fn =>
  (first, ...rest) => {
    if (!Array.isArray(first)) return isError(first) ? fail(first) : fn(first as Scalar, ...rest);
    return rowsOf(first).map((r) => r.map((v) => (isError(v) ? fail(v) : ((x) => (Array.isArray(x) ? (one(x) as Scalar) : (x as Scalar)))(fn(v, ...rest)))));
  };

/* ---------- regular expressions ---------- */

// Someone's pattern can take forever on a text ("(a+)+$"), and the server does nothing else meanwhile: one that could runs in a
// context of its own with a time limit.
const LIMIT_MS = 200;
const box = vm.createContext(Object.create(null));
const set = vm.runInContext(`var out; let re, text, by; const run = () => (re.lastIndex = 0, by === null ? (re.global ? [...text.matchAll(re)] : re.exec(text)) : text.replace(re, by)); (p, f, t, b) => { re = new RegExp(p, f); text = t; by = b }`, box) as (p: string, f: string, t: string, b: string | null) => void;
const script = new vm.Script("out = run()");
let slow = 0;
// Counted for each calculation: after a few that ran out of time, the rest aren't tried.
export const newRound = (): void => void (slow = 0);
const quick = (p: string, t: string) => t.length <= 2000 && !/\)[*+{]/.test(p) && (p.match(/[*+]|,\}/g) || []).length <= 2;
function regex(pattern: Scalar, t: string, { all = false, by = null, fold = false }: { all?: boolean; by?: string | null; fold?: boolean } = {}): RegExpMatchArray[] | string | null {
  let p = text(pattern);
  let flags = all ? "gu" : "u";
  const lead = /^\(\?([ims]+)\)/.exec(p);
  if (lead) p = p.slice(lead[0].length);
  if (fold || lead?.[1].includes("i")) flags += "i";
  if (lead?.[1].includes("m")) flags += "m";
  if (lead?.[1].includes("s")) flags += "s";
  // A pattern that's none under "u" (a needless \-) is tried without.
  let re: RegExp;
  try {
    re = new RegExp(p, flags);
  } catch {
    flags = flags.replace("u", "");
    re = new RegExp(p, flags);
  }
  if (quick(p, t)) return by != null ? t.replace(re, by) : all ? [...t.matchAll(re)] : ((m) => (m ? [m] : []))(re.exec(t));
  if (slow >= 3) throw new Error("slow");
  try {
    set(p, flags, t, by);
    const out = script.runInContext(box, { timeout: LIMIT_MS });
    return by != null || all ? out : out ? [out] : [];
  } catch (e) {
    slow++;
    throw e;
  }
}
const tries = (fn: () => Arg): Arg => {
  try {
    return fn();
  } catch {
    return VALUE;
  }
};

/* ---------- each ---------- */

const matches = (v: Scalar, pattern: Arg, fold?: Arg) => tries(() => regex(one(pattern), text(v), { fold: num(one(fold ?? 0)) === 1 })!.length > 0);
const FUNCTIONS: Record<string, [least: number, most: number | null, fn: Fn]> = {
  REGEXMATCH: [2, 2, each(matches)],
  REGEXTEST: [2, 3, each(matches)],
  // Google's gives what's in its brackets, side by side; Excel's takes how to: 0 the first, 1 every one, 2 its brackets.
  REGEXEXTRACT: [
    2,
    4,
    each((v, pattern, mode, fold) =>
      tries(() => {
        const how = mode === undefined ? -1 : num(one(mode));
        const all = regex(one(pattern), text(v), { all: how === 1, fold: num(one(fold ?? 0)) === 1 }) as RegExpMatchArray[];
        if (!all.length) return NA;
        if (how === 1) return all.map((m) => [m[0]]);
        const groups = [...all[0]].slice(1).map((g) => g ?? "");
        return groups.length && how !== 0 ? (groups.length === 1 ? groups[0] : [groups]) : all[0][0];
      }),
    ),
  ],
  REGEXREPLACE: [3, 5, each((v, pattern, by, _nth, fold) => tries(() => regex(one(pattern), text(v), { all: true, by: text(one(by)), fold: num(one(fold ?? 0)) === 1 }) as string))],
  SPLIT: [
    2,
    4,
    (v, by, eachSign, drop) => {
      const d = text(one(by));
      if (!d) return VALUE;
      const s = text(one(v));
      const signs = new Set(d);
      let parts = yes(eachSign, true) ? [...s].reduce<string[]>((out, c) => (signs.has(c) ? out.push("") : (out[out.length - 1] += c), out), [""]) : s.split(d);
      if (yes(drop, true)) parts = parts.filter((p) => p !== "");
      return parts.length ? [parts.map((p) => (/^\s*-?\d+(\.\d+)?\s*$/.test(p) ? Number(p) : p))] : null;
    },
  ],
  JOIN: [2, null, (by, ...values) => flat(values).map(text).join(text(one(by)))],
  ISEMAIL: [1, 1, each((v) => typeof v === "string" && /^[^\s@<>()[\],;:"]+@[^\s@.]+(\.[^\s@.]+)+$/.test(v))],
  ISURL: [1, 1, each((v) => typeof v === "string" && /^((https?|ftp|mailto):\S+|([\w-]+\.)+[a-z]{2,}(\/\S*)?)$/i.test(v))],
  ISBETWEEN: [
    3,
    5,
    each((v, low, high, withLow, withHigh) => {
      const [a, b] = [one(low), one(high)];
      const order = (x: Scalar, y: Scalar) => (typeof x === "string" || typeof y === "string" ? text(x).localeCompare(text(y), undefined, { sensitivity: "base" }) : num(x) - num(y));
      const [l, h] = [order(v, a), order(v, b)];
      return (yes(withLow, true) ? l >= 0 : l > 0) && (yes(withHigh, true) ? h <= 0 : h < 0);
    }),
  ],
  TO_DATE: [1, 1, each((v) => (typeof v === "number" ? dateOf(v) : v))],
  TO_PERCENT: [1, 1, each((v) => v)],
  TO_DOLLARS: [1, 1, each((v) => v)],
  TO_PURE_NUMBER: [1, 1, each((v) => v)],
  TO_TEXT: [1, 1, each((v) => text(v))],
  EPOCHTODATE: [1, 2, each((v, unit) => (typeof v === "number" ? new Date(Math.floor(v * ({ 1: 1000, 2: 1, 3: 0.001 }[num(one(unit ?? 1))] || 1000))) : VALUE))],
  COUNTUNIQUE: [1, null, (...values) => new Set(flat(values).filter((v) => v != null && v !== "").map((v) => `${typeof v} ${v}`)).size],
  COUNTUNIQUEIFS: [
    3,
    null,
    (range, ...rest) => {
      const values = flat([range]);
      const tests = Array.from({ length: Math.floor(rest.length / 2) }, (_, i) => ({ cells: flat([rest[i * 2]]), ok: criterion(one(rest[i * 2 + 1])) }));
      if (tests.some((t) => t.cells.length !== values.length)) return VALUE;
      return new Set(values.filter((v, i) => v != null && v !== "" && tests.every((t) => t.ok(t.cells[i]))).map((v) => `${typeof v} ${v}`)).size;
    },
  ],
  "AVERAGE.WEIGHTED": [
    2,
    null,
    (...args) => {
      let total = 0;
      let weight = 0;
      for (let i = 0; i + 1 < args.length; i += 2) {
        const [v, w] = [flat([args[i]]), flat([args[i + 1]])];
        if (v.length !== w.length) return VALUE;
        v.forEach((x, j) => {
          if (typeof x !== "number" || typeof w[j] !== "number") return;
          total += x * (w[j] as number);
          weight += w[j] as number;
        });
      }
      return weight ? total / weight : fail("#DIV/0!");
    },
  ],
  ENCODEURL: [1, 1, each((v) => encodeURIComponent(text(v)))],
  FLATTEN: [1, null, (...values) => flat(values).map((v) => [v])],
  ARRAYFORMULA: [1, 1, (v) => v],
  ARRAY_CONSTRAIN: [3, 3, (v, rows, cols) => rowsOf(v).slice(0, Math.max(1, num(one(rows)))).map((r) => r.slice(0, Math.max(1, num(one(cols)))))],
  // SORTN(range, how many, what to do with ties, then a column and whether it goes up, as many as there are).
  SORTN: [
    1,
    null,
    (range, n, ties, ...by) => {
      const rows = rowsOf(range);
      const keys = Array.from({ length: Math.max(1, Math.ceil(by.length / 2)) }, (_, i) => ({ col: by[i * 2] === undefined ? (i ? -1 : 0) : num(one(by[i * 2])) - 1, up: yes(by[i * 2 + 1], true) })).filter((k) => k.col >= 0);
      const order = (a: Scalar[], b: Scalar[]) => {
        for (const k of keys) {
          const d = compare(a[k.col], b[k.col]);
          if (d) return k.up ? d : -d;
        }
        return 0;
      };
      const sorted = [...rows].sort(order);
      const many = n === undefined ? 1 : Math.max(0, num(one(n)));
      const how = num(one(ties ?? 0));
      if (how === 2 || how === 3) {
        const firsts = sorted.filter((r, i) => !i || order(sorted[i - 1], r) !== 0).slice(0, many);
        return how === 2 ? firsts : sorted.filter((r) => firsts.some((f) => order(f, r) === 0));
      }
      const last = sorted[many - 1];
      return sorted.filter((r, i) => i < many || (how === 1 && last && order(last, r) === 0));
    },
  ],
  // Drawn by claude.ai's and Google's grids, and not by this one yet: an empty cell, as its value is there.
  SPARKLINE: [1, 2, () => null],
  ADD: [2, 2, (a, b) => num(one(a)) + num(one(b))],
  MINUS: [2, 2, (a, b) => num(one(a)) - num(one(b))],
  MULTIPLY: [2, 2, (a, b) => num(one(a)) * num(one(b))],
  DIVIDE: [2, 2, (a, b) => (num(one(b)) ? num(one(a)) / num(one(b)) : fail("#DIV/0!"))],
  POW: [2, 2, (a, b) => num(one(a)) ** num(one(b))],
  UMINUS: [1, 1, (a) => -num(one(a))],
  EQ: [2, 2, (a, b) => compare(one(a), one(b)) === 0],
};
const rank = (v: Scalar) => (v == null || v === "" ? 3 : typeof v === "boolean" ? 2 : typeof v === "string" ? 1 : 0);
export function compare(a: Scalar, b: Scalar): number {
  const d = rank(a) - rank(b);
  if (d) return d;
  return typeof a === "string" ? a.localeCompare(text(b), undefined, { sensitivity: "base" }) : num(a) - num(b);
}
// What a criterion lets through, as COUNTIF has it: ">5", "<>Done", "a*", or a value.
function criterion(c: Scalar): (v: Scalar) => boolean {
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(text(c))!;
  const want = m[2] !== "" && !Number.isNaN(Number(m[2])) ? Number(m[2]) : m[2];
  if (!m[1] || m[1] === "=" || m[1] === "<>") {
    const like = typeof want === "string" && /[*?]/.test(want) ? new RegExp(`^${want.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/~?[*?]/g, (x) => (x === "*" ? "[\\s\\S]*" : x === "?" ? "." : `\\${x[1]}`))}$`, "i") : null;
    const same = (v: Scalar) => (like ? typeof v === "string" && like.test(v) : want === "" ? v == null || v === "" : typeof want === "number" ? num(v) === want && v != null && v !== "" : text(v).toLowerCase() === want.toLowerCase());
    return m[1] === "<>" ? (v) => !same(v) : same;
  }
  return (v) => {
    if (v == null || typeof v !== typeof want) return false;
    const d = compare(v, want);
    return m[1] === "<" ? d < 0 : m[1] === ">" ? d > 0 : m[1] === "<=" ? d <= 0 : d >= 0;
  };
}

// The moment it is somewhere, as a date whose clock in UTC says what the clocks there do.
export function clockIn(timeZone: string | undefined, now = new Date()): Date {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: timeZone || undefined, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(now).map((x) => [x.type, Number(x.value)]));
    return new Date(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second));
  } catch {
    return new Date(Math.floor(now.getTime() / 1000) * 1000);
  }
}
export const CLOCKS = ["NOW", "TODAY"];
export const RANDOM = ["RAND", "RANDBETWEEN", "RANDARRAY"];
export function register(book: Registers, timeZone: string | undefined): void {
  for (const [name, [minArgs, maxArgs, fn]] of Object.entries(FUNCTIONS)) book.registerFunction(name, fn, { minArgs, maxArgs });
  const own = (name: string, minArgs: number, maxArgs: number, fn: Fn, volatile = false) => book.registerFunction(name, fn, { minArgs, maxArgs, volatile, allowOverrideBuiltin: true });
  own("NOW", 0, 0, () => clockIn(timeZone), true);
  own("TODAY", 0, 0, () => ((d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())))(clockIn(timeZone)), true);
  own("RAND", 0, 0, () => Math.random());
  own("RANDBETWEEN", 2, 2, (a, b) => ((low, high) => (high < low ? fail("#NUM!") : low + Math.floor(Math.random() * (high - low + 1))))(Math.ceil(num(one(a))), Math.floor(num(one(b)))));
  own("RANDARRAY", 0, 5, (rows, cols, low, high, whole) => {
    const [n, m] = [Math.max(1, num(one(rows ?? 1))), Math.max(1, num(one(cols ?? 1)))];
    const [a, b] = [num(one(low ?? 0)), high === undefined ? 1 : num(one(high))];
    if (n * m > 100_000) return VALUE;
    return Array.from({ length: n }, () => Array.from({ length: m }, () => (yes(whole, false) ? a + Math.floor(Math.random() * (b - a + 1)) : a + Math.random() * (b - a))));
  });
}
