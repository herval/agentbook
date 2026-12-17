// How a Sheet's values are shown, and what typed words become (plugin/shared/sheet.ts has the values themselves). A
// column's `format` is in spreadsheets' own language ("$#,##0.00", "0.0%", "yyyy-mm-dd"), shown as the Sheet's locale
// writes numbers and dates. The page, the server and agentbook-cli show a cell alike with this.

import { isFormula, shown as plain, valueOf } from "./sheet.ts";
import type { Cell, Column, Value } from "./sheet.ts";

/* ---------- numbers ---------- */

const seps = new Map<string, { point: string; group: string }>();
export function marksOf(locale: string): { point: string; group: string } {
  let s = seps.get(locale);
  if (!s) {
    let parts: Intl.NumberFormatPart[] = [];
    try {
      parts = new Intl.NumberFormat(locale, { useGrouping: true }).formatToParts(-1234567.5);
    } catch {}
    s = { point: parts.find((p) => p.type === "decimal")?.value || ".", group: parts.find((p) => p.type === "group")?.value || "," };
    seps.set(locale, s);
  }
  return s;
}
// A format's sections (positive;negative;zero), each cut into pieces: its digits, and words as they are.
// `over`: a fraction's, 3 1/4, by how many digits it has under the line at most, or what's there always.
type Piece = { digits: string } | { words: string } | { date: string } | { digits: ""; over: number; least?: number; whole?: boolean };
const DATE_PART = /^(yyyy?|yy?|mmmmm|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|am\/pm|a\/p)/i;
const SAME: Record<string, string> = { y: "yy", yyy: "yyyy", "a/p": "am/pm" };
function pieces(section: string): Piece[] {
  const out: Piece[] = [];
  const words = (s: string) => {
    const last = out.at(-1);
    if (last && "words" in last) last.words += s;
    else out.push({ words: s });
  };
  for (let i = 0; i < section.length; ) {
    const rest = section.slice(i);
    const c = rest[0];
    let m: RegExpExecArray | null;
    if ((m = /^"([^"]*)"/.exec(rest)) || (m = /^\\(.)/.exec(rest))) words(m[1]);
    else if ((m = /^\[\$([^\]-]*)[^\]]*\]/.exec(rest))) words(m[1]); // [$€-407]: a currency's sign
    else if ((m = /^\[(h+|m+|s+)\]/i.exec(rest))) out.push({ date: m[0].toLowerCase() }); // [h]: all the hours, past a day too
    else if ((m = /^\[[^\]]*\]/.exec(rest))) words(""); // [Red]
    else if ((m = /^_./.exec(rest))) words(" ");
    else if ((m = /^\*./.exec(rest))) words("");
    else if ((m = /^general/i.exec(rest))) out.push({ digits: "General" });
    else if ((m = DATE_PART.exec(rest))) out.push({ date: SAME[m[0].toLowerCase()] || m[0].toLowerCase() });
    else if ((m = /^\.(0{1,3})(?!\d)/.exec(rest)) && out.some((p) => "date" in p && /^\[?s/.test(p.date))) out.push({ date: m[0] }); // parts of a second
    else if ((m = /^(?:([#0?][#0?,]*) +)?[#0?]+\/(?:([1-9]\d*)|([#0?]+))/.exec(rest))) out.push({ digits: "", over: m[2] ? Number(m[2]) : 10 ** Math.min(3, m[3].length) - 1, ...(m[2] ? {} : { least: 1 }), ...(m[1] ? {} : { whole: false }) });
    else if ((m = /^[#0?][#0?,]*(\.[#0?]*,*)?(E\+0+)?|^\.[#0?]+/i.exec(rest))) out.push({ digits: m[0] });
    else {
      words(c);
      i++;
      continue;
    }
    i += m[0].length;
  }
  return out;
}
// `when`: the numbers it's for, where it says ([>=1000]0.0,"K").
type Section = Piece[] & { when?: (n: number) => boolean; below?: boolean };
const cut = new Map<string, Section[]>();
const sectionsOf = (format: string): Section[] => {
  let s = cut.get(format);
  if (!s) {
    // A ; in quotes is a word, not where a section ends.
    s = (format.match(/(?:"[^"]*"|\\.|[^;"\\])+|(?<=;)(?=;|$)/g) || [format]).map((x) => {
      const p: Section = pieces(x);
      const m = /\[(<=|>=|<>|<|>|=)(-?[\d.]+)\]/.exec(x);
      const [by, to] = [m?.[1], Number(m?.[2])];
      if (by) Object.assign(p, { when: (n: number) => (by === "<" ? n < to : by === "<=" ? n <= to : by === ">" ? n > to : by === ">=" ? n >= to : by === "=" ? n === to : n !== to), below: by[0] === "<" && to <= 0 });
      return p;
    });
    if (cut.size > 500) cut.clear();
    cut.set(format, s);
  }
  return s;
};
const isDated = (p: Piece[]) => p.some((x) => "date" in x);
export const isDateFormat = (format: string | undefined): boolean => !!format && isDated(sectionsOf(format)[0] || []);

// "General": as many digits as the number needs, 10 after the point at most.
export function plainNumber(n: number, locale = "en-US"): string {
  if (!Number.isFinite(n)) return String(n);
  const a = Math.abs(n);
  const s = a !== 0 && (a >= 1e15 || a < 1e-9) ? n.toExponential(5).replace(/\.?0+e/, "e").replace("e", "E") : String(Number(n.toFixed(10)));
  const { point } = marksOf(locale);
  return point === "." ? s : s.replace(".", point);
}
function digitsOf(n: number, mask: string, locale: string): string {
  if (mask === "General") return plainNumber(n, locale);
  const { point, group } = marksOf(locale);
  const sci = /E\+(0+)$/i.exec(mask);
  const [whole, part = ""] = (sci ? mask.slice(0, sci.index) : mask).split(".");
  const most = part.replace(/[^#0?]/g, "").length;
  const least = part.replace(/[^0]/g, "").length;
  if (sci) {
    const [m, e] = n.toExponential(most).split("e");
    return `${m.replace(".", point)}E${e[0] === "-" ? "-" : "+"}${e.slice(1).padStart(sci[1].length, "0")}`;
  }
  // A comma after its last digit divides by a thousand.
  const thousands = /,+$/.exec(mask)?.[0].length || 0;
  const fixed = rounded(n / 1000 ** thousands, most);
  let [i, f = ""] = fixed.split(".");
  while (f.length > least && f.endsWith("0")) f = f.slice(0, -1);
  const wide = whole.replace(/[^0]/g, "").length;
  i = wide === 0 && i === "0" ? "" : i.padStart(wide, "0");
  if (/[#0?],[#0?]/.test(whole)) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  return f || part ? `${i}${f ? point + f : ""}` : i;
}
// Half goes away from zero, as a person expects of 1.005 and 2.5 (toFixed goes by the number in binary).
function rounded(n: number, places: number): string {
  const r = Number(`${Math.round(Number(`${Math.abs(n)}e${places}`))}e-${places}`);
  return (Number.isFinite(r) ? r : Math.abs(n)).toFixed(places);
}
const DAY = 86400e3;
const EPOCH = Date.UTC(1899, 11, 30);
export const serialOf = (ms: number): number => (ms - EPOCH) / DAY;
export const msOf = (serial: number, exact = false): number => (exact ? Math.round(EPOCH + serial * DAY) : Math.round((EPOCH + serial * DAY) / 1000) * 1000);

export function formatNumber(n: number, format: string | undefined, locale = "en-US"): string {
  if (!format || /^general$/i.test(format)) return plainNumber(n, locale);
  const all = sectionsOf(format);
  const told = all.some((s) => s.when);
  const said = all.findIndex((s) => s.when?.(n));
  const at = told ? (said >= 0 ? said : all.findLastIndex((s) => !s.when)) : n < 0 && all[1]?.length ? 1 : n === 0 && all[2]?.length ? 2 : 0;
  // A number no section is for.
  if (at < 0) return plainNumber(n, locale);
  const p = all[at];
  if (isDated(p)) {
    const exact = p.some((x) => "date" in x && x.date[0] === ".");
    // A negative length of time, -1:30.
    return n < 0 && p.some((x) => "date" in x && x.date[0] === "[") ? `-${formatDate(msOf(-n, exact), p, locale)}` : formatDate(msOf(n, exact), p, locale);
  }
  const percent = p.some((x) => "words" in x && x.words.includes("%"));
  // A negative section of its own says how a minus looks.
  const a = percent ? Number((Math.abs(n) * 100).toPrecision(15)) : Math.abs(n);
  const runs = p.flatMap((x) => ("digits" in x && x.digits && !("over" in x) ? [x.digits] : []));
  const split = runs.length > 1 && runs.every((r) => /^[#0?]+$/.test(r)) ? amongOf(a, runs) : null;
  const text = p.map((x) => ("over" in x ? fractionOf(a, x) : "digits" in x ? (split ? split.shift() : digitsOf(a, x.digits, locale)) : "words" in x ? (x.words === "@" ? plainNumber(n, locale) : x.words) : "")).join("");
  return n < 0 && (told ? !p.below : at === 0) && /[1-9]/.test(text) ? `-${text}` : text;
}
// The digits of a whole number among words, (555) 123-4567 in (000) 000-0000: the first run has all that are left over.
function amongOf(n: number, runs: string[]): string[] {
  let s = rounded(n, 0);
  const out: string[] = [];
  for (let i = runs.length - 1; i >= 0; i--) {
    const mine = i ? s.slice(-runs[i].length) : s;
    s = s.slice(0, s.length - mine.length);
    out.unshift(mine.padStart(runs[i].replace(/[^0]/g, "").length, "0"));
  }
  return out;
}
// 3 1/4: the nearest, with as many digits under the line as there's room for.
function fractionOf(n: number, f: { over: number; least?: number; whole?: boolean }): string {
  const whole = f.whole === false ? 0 : Math.floor(n);
  let best = [0, 1];
  for (let d = f.least ?? f.over; d <= f.over; d++) {
    const t = Math.round((n - whole) * d);
    if (Math.abs(t / d - (n - whole)) < Math.abs(best[0] / best[1] - (n - whole)) - 1e-12 || (d === f.over && !f.least)) best = [t, d];
  }
  const [t, d] = best;
  if (f.whole !== false && (!t || t === d)) return String(whole + (t ? 1 : 0));
  return `${whole ? `${whole} ` : ""}${t}/${d}`;
}

/* ---------- dates ---------- */

const pad = (n: number, to = 2) => String(n).padStart(to, "0");
// Making a formatter takes far longer than using one, so each is made once.
const formatters = new Map<string, Intl.DateTimeFormat>();
function names(ms: number, locale: string, o: Intl.DateTimeFormatOptions): string {
  const key = `${locale} ${JSON.stringify(o)}`;
  let f = formatters.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat(locale, { ...o, timeZone: "UTC" });
    } catch {
      f = new Intl.DateTimeFormat("en-US", { ...o, timeZone: "UTC" });
    }
    if (formatters.size > 200) formatters.clear(); // a Sheet's locale is whatever its file says
    formatters.set(key, f);
  }
  return f.format(ms);
}
function formatDate(ms: number, p: Piece[], locale: string): string {
  const d = new Date(ms);
  const twelve = p.some((x) => "date" in x && x.date === "am/pm");
  let hours = false; // "m" after an hour, or before a second, is minutes
  return p
    .map((x, i) => {
      if ("words" in x) return x.words;
      if ("digits" in x) return "";
      const t = x.date;
      const next = p.slice(i + 1).find((y) => "date" in y) as { date: string } | undefined;
      const H = twelve ? d.getUTCHours() % 12 || 12 : d.getUTCHours();
      if (t[0] === ".") return `.${pad(d.getUTCMilliseconds(), 3).slice(0, t.length - 1)}`;
      if (t[0] === "[") {
        hours = t[1] === "h";
        return pad(Math.floor((ms - EPOCH) / (t[1] === "h" ? 3600e3 : t[1] === "m" ? 60e3 : 1e3)), t.length - 2);
      }
      if (t[0] === "h") {
        hours = true;
        return t.length > 1 ? pad(H) : String(H);
      }
      if (t === "m" || t === "mm") {
        const minutes = hours || next?.date[0] === "s";
        hours = false;
        const n = minutes ? d.getUTCMinutes() : d.getUTCMonth() + 1;
        return t === "mm" ? pad(n) : String(n);
      }
      if (t === "am/pm") return d.getUTCHours() < 12 ? "AM" : "PM";
      if (t === "yyyy") return pad(d.getUTCFullYear(), 4);
      if (t === "yy") return pad(d.getUTCFullYear() % 100);
      if (t === "mmmmm") return names(ms, locale, { month: "narrow" });
      if (t === "mmmm") return names(ms, locale, { month: "long" });
      if (t === "mmm") return names(ms, locale, { month: "short" });
      if (t === "dddd") return names(ms, locale, { weekday: "long" });
      if (t === "ddd") return names(ms, locale, { weekday: "short" });
      if (t === "ss" || t === "s") return t === "ss" ? pad(d.getUTCSeconds()) : String(d.getUTCSeconds());
      return t === "dd" ? pad(d.getUTCDate()) : String(d.getUTCDate());
    })
    .join("");
}
// The moment a date, a time or both name, on no clock but their own; null for anything else.
export function msFrom(v: Value | null): number | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const s = "date" in v ? `${v.date}T00:00:00Z` : "time" in v ? `1899-12-30T${v.time.length === 5 ? `${v.time}:00` : v.time}Z` : "dateTime" in v ? `${v.dateTime.length === 16 ? `${v.dateTime}:00` : v.dateTime}Z` : "";
  const ms = s ? Date.parse(s) : Number.NaN;
  return Number.isNaN(ms) ? null : ms;
}
// Whether a format can say a date, a time or both: a time alone has no year.
export function suits(v: Value, format: string | undefined): boolean {
  if (!isDateFormat(format) || typeof v !== "object") return false;
  return "time" in v ? !saysDay(format) : "date" in v ? saysDay(format) : true;
}
// Whether a format has a day, a month or a year in it. An m after an hour, or before a second, is minutes.
export function saysDay(format: string | undefined): boolean {
  const parts = format ? sectionsOf(format)[0].flatMap((x) => ("date" in x ? [x.date] : [])) : [];
  return parts.some((x, i) => /^(y|d|mmm)/.test(x) || (x[0] === "m" && !/^\[?h/.test(parts[i - 1] || "") && !/^\[?s/.test(parts[i + 1] || "")));
}
function formatMoment(v: Value, format: string | undefined, locale: string): string {
  const ms = msFrom(v);
  if (ms == null) return plain(v);
  if (suits(v, format)) return formatDate(ms, sectionsOf(format!)[0], locale);
  const o = v as { date?: string; time?: string };
  const secs = new Date(ms).getUTCSeconds() !== 0;
  if (o.time) return names(ms, locale, { timeStyle: secs ? "medium" : "short" });
  return names(ms, locale, o.date ? { dateStyle: "medium" } : { dateStyle: "medium", timeStyle: secs ? "medium" : "short" });
}

/* ---------- a cell, as it's shown ---------- */

export function shownIn(c: Cell | null | undefined, col: Pick<Column, "format" | "type"> | null | undefined, locale: string): string {
  const v = valueOf(c);
  const format = (isFormula(c) && c.format) || col?.format;
  if (typeof v === "number") return formatNumber(v, format, locale);
  if (v && typeof v === "object" && !Array.isArray(v)) {
    if ("number" in v) return v.shown;
    if ("date" in v || "time" in v || "dateTime" in v) return formatMoment(v, format, locale);
  }
  return plain(v);
}

// The format that shows `n` as `s`, guessed from the two ("$1,200.00" of 1200 is $#,##0.00), or null when nothing this
// makes does: so numbers brought in from elsewhere keep their look, and one typed beside them gets it.
export function formatFrom(n: number, s: string, locale: string): string | null {
  const sci = /^-?\d(?:\D(\d+))?E[+-](\d+)$/.exec(s.trim());
  if (sci) return ((f) => (formatNumber(n, f, locale) === s.trim() ? f : null))(`0${sci[1] ? `.${"0".repeat(sci[1].length)}` : ""}E+${"0".repeat(sci[2].length)}`);
  const { point, group } = marksOf(locale);
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`^(\\D*?)(\\d[\\d${esc(group)}]*)(?:${esc(point)}(\\d+))?(\\D*)$`).exec(s.trim());
  if (!m) return null;
  const [, before, whole, part = "", after] = m;
  const say = (x: string) => (!x ? "" : /^[$€£¥%+ ()-]+$/.test(x) ? x : x.replace(/[^$€£¥%]+/g, (y) => `"${y.replace(/"/g, "")}"`));
  const lead = before.replace(/^-/, "").replace(/-$/, "");
  const digits = (grouped: boolean) => `${grouped ? "#,##0" : "0"}${part ? `.${"0".repeat(part.length)}` : ""}`;
  for (const grouped of whole.includes(group) ? [true] : Math.abs(n) < 1000 && /[$€£¥]/.test(s) ? [true, false] : [false, true]) {
    const core = `${say(lead)}${digits(grouped)}${say(after)}`;
    if (formatNumber(n, core, locale) === s.trim()) return core;
    if (n < 0 && before.includes("(")) {
      const both = `${say(lead.replace("(", ""))}${digits(grouped)}${say(after.replace(")", ""))}`;
      const f = `${both};(${both})`;
      if (formatNumber(n, f, locale) === s.trim()) return f;
    }
  }
  return null;
}

/* ---------- what typed words become ---------- */

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const dayFirst = new Map<string, boolean>();
export function isDayFirst(locale: string): boolean {
  let d = dayFirst.get(locale);
  if (d == null) {
    const parts = (() => {
      try {
        return new Intl.DateTimeFormat(locale).formatToParts(0);
      } catch {
        return [];
      }
    })().map((p) => p.type);
    d = parts.indexOf("day") >= 0 && parts.indexOf("day") < parts.indexOf("month");
    dayFirst.set(locale, d);
  }
  return d;
}
const realDate = (y: number, m: number, d: number): string | null => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 1000 && y <= 9999 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};
export function dateFrom(s: string, locale: string, now = new Date()): string | null {
  const t = s.trim().toLowerCase();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
  if (m) return realDate(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(t);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return isDayFirst(locale) ? realDate(y, +m[2], +m[1]) : realDate(y, +m[1], +m[2]);
  }
  const word = (w: string) => MONTHS.findIndex((x) => x.startsWith(w === "sept" ? "sep" : w)) + 1;
  m = /^([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(t);
  if (m && word(m[1])) return realDate(m[3] ? +m[3] : now.getUTCFullYear(), word(m[1]), +m[2]);
  m = /^(\d{1,2}) ([a-z]{3,9})\.?(?:,? (\d{4}))?$/.exec(t);
  return m && word(m[2]) ? realDate(m[3] ? +m[3] : now.getUTCFullYear(), word(m[2]), +m[1]) : null;
}
export function timeFrom(s: string): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?$/i.exec(s.trim());
  if (!m) return null;
  let h = +m[1];
  if (m[4] && (h < 1 || h > 12)) return null;
  if (m[4]) h = (h % 12) + (/p/i.test(m[4]) ? 12 : 0);
  return h < 24 && +m[2] < 60 && +(m[3] || 0) < 60 ? `${pad(h)}:${m[2]}:${m[3] || "00"}` : null;
}
// A number as people write one: 1,200.50, $1,200, (40), 12%, 1.5e6, by the Sheet's locale. -> its value, and the format
// its look asks for.
export function numberFrom(s: string, locale: string): { n: number; format?: string } | null {
  const { point, group } = marksOf(locale);
  let t = s.trim().replace(/[\u00a0\u202f]/g, " ");
  const neg = /^\(.*\)$/.test(t);
  if (neg) t = t.slice(1, -1).trim();
  const sign = /^[+-]/.exec(t)?.[0] || "";
  t = t.slice(sign.length).trim();
  const money = /^(R\$|US\$|\$|€|£|¥)\s?/.exec(t)?.[1] || "";
  if (money) t = t.slice(money.length).trim();
  const after = /\s?(%|€|£)$/.exec(t);
  if (after) t = t.slice(0, after.index);
  const g = group === "\u202f" || group === "\u00a0" ? " " : group;
  const grouped = t.includes(g);
  if (grouped && !new RegExp(`^\\d{1,3}(\\${g}\\d{2,3})*\\${g}\\d{3}(\\${point}\\d*)?$`).test(t)) return null;
  t = t.split(g).join("");
  if (point !== ".") t = t.includes(".") ? "x" : t.replace(point, ".");
  if (!/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return null;
  const places = /e/i.test(t) ? 0 : (t.split(".")[1] || "").length;
  let n = Number(t) * (neg ? -1 : 1) * (sign === "-" ? -1 : 1);
  if (!Number.isFinite(n)) return null;
  const zeros = places ? `.${"0".repeat(places)}` : "";
  if (after?.[1] === "%") {
    n = Number((n / 100).toPrecision(15));
    return { n, format: `0${zeros}%` };
  }
  const sym = money.length > 1 ? `"${money}"` : money;
  if (money || after) return { n, format: `${sym}#,##0${zeros}${after ? ` ${after[1]}` : ""}` };
  return grouped ? { n, format: `#,##0${zeros}` } : { n };
}
// What someone typed, as a cell holds it, in a column of its type: =… is a formula, 'x the words x, and the rest what it
// reads as. null clears. `format` is the look what's typed asks for, where its column has none.
export function typed(text: string, col: Pick<Column, "type" | "options" | "several" | "format"> | null, locale: string, now = new Date()): { cell: Cell | null; format?: string } {
  if (text.startsWith("'")) return { cell: text.slice(1) || null };
  const t = text.trim();
  if (!t) return { cell: null };
  if (t.startsWith("=") && t.length > 1) return { cell: { formula: t, value: null } };
  if (col?.type === "text") return { cell: text };
  if (col?.type === "dropdown") return { cell: optionNamed(col, t) ?? text };
  const n = numberFrom(t, locale);
  // 7 where percentages are is 7%.
  if (n && !n.format && /%/.test(col?.format || "")) return { cell: Number((n.n / 100).toPrecision(15)) };
  if (n && !(isDateFormat(col?.format) && !n.format)) return { cell: n.n, ...(n.format ? { format: n.format } : {}) };
  if (/^(true|false)$/i.test(t)) return { cell: t.toLowerCase() === "true" };
  const date = dateFrom(t, locale, now);
  if (date) return { cell: { date } };
  const time = timeFrom(t);
  if (time) return { cell: { time } };
  const both = /^(.+?)(?:,? (?:at )?|T)(\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]m)?)$/i.exec(t);
  const [d, h] = both ? [dateFrom(both[1], locale, now), timeFrom(both[2])] : [null, null];
  if (d && h) return { cell: { dateTime: `${d}T${h}` } };
  return { cell: text };
}
// An option by its label, capitals aside, or several of them, as the column has them; null when one isn't there.
export function optionNamed(col: Pick<Column, "options" | "several">, text: string): string | null {
  const find = (x: string) => col.options?.find((o) => o.label.toLowerCase() === x.trim().toLowerCase())?.label ?? null;
  const one = find(text);
  if (one || !col.several) return one;
  const all = text.split(",").filter((x) => x.trim()).map(find);
  return all.length && all.every((x) => x) ? [...new Set(all)].join(", ") : null;
}

// A cell as it's typed: what a box to change it starts with, which typed() makes the same cell of.
export function asTyped(c: Cell | null | undefined, col: Pick<Column, "type" | "options" | "several" | "format"> | null, locale: string): string {
  if (c == null) return "";
  if (isFormula(c)) return c.formula;
  const v = valueOf(c);
  if (typeof v === "number") return /%/.test(col?.format || "") && !isDateFormat(col?.format) ? `${plainNumber(Number((v * 100).toPrecision(15)), locale)}%` : plainNumber(v, locale);
  if (v && typeof v === "object" && !Array.isArray(v)) {
    if ("number" in v) return /%$/.test(v.shown) ? `${plainNumber(Number((v.number * 100).toPrecision(15)), locale)}%` : plainNumber(v.number, locale);
    if ("markdown" in v) return v.markdown;
    if ("dateTime" in v) return v.dateTime.replace("T", " ");
  }
  const s = plain(v);
  if (typeof v !== "string" || col?.type === "text" || col?.type === "dropdown") return s;
  const back = typed(s, col, locale).cell;
  return back === s ? s : `'${s}`;
}
