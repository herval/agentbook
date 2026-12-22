// What a filter of a dashboard's may be (a grid's variable: dashboards.ts; a free layout's param: dash-page.ts), checked
// before a query runs: whoever sees the dashboard can ask for any value its rule lets, whatever its page offers. A rule
// is the few words of JSON Schema that limit a value: enum, pattern (the whole value's), type number or boolean with
// minimum and maximum, or a list's { items, minItems, maxItems }.

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

type One = string | number | boolean | null;
export type ParamValue = One | One[];
export type Params = Record<string, ParamValue>;
export interface Rule {
  type?: string;
  enum?: One[];
  pattern?: string;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  minLength?: number;
  maxLength?: number;
  items?: Rule;
  minItems?: number;
  maxItems?: number;
  description?: string;
}

const WORDS = ["type", "enum", "pattern", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "items", "minItems", "maxItems", "description", "title", "format", "default"];
// What's wrong with a rule, or null.
export function ruleProblem(r: unknown, inList = false): string | null {
  if (!isObj(r)) return "a rule is { enum }, { pattern }, { type: \"number\", minimum, maximum } or a list's { items, minItems }";
  const odd = Object.keys(r).find((k) => !WORDS.includes(k));
  if (odd) return `a rule has no "${odd}": enum, pattern, type, minimum, maximum, or items and minItems for a list`;
  if (r.enum !== undefined && (!Array.isArray(r.enum) || !r.enum.length || r.enum.length > 500)) return "enum is the list of values it may be";
  if (r.pattern !== undefined) {
    if (typeof r.pattern !== "string" || r.pattern.length > 500) return "pattern is a regular expression, as text";
    try {
      new RegExp(`^(?:${r.pattern})$`, "u");
    } catch (e) {
      return `its pattern can't be read (${(e as Error).message})`;
    }
    // "(a+)+" takes a computer minutes on a short value that doesn't fit, and this runs where everyone's pages do.
    if (/\([^()]*[+*}][^()]*\)\s*[+*{]/.test(r.pattern)) return "its pattern repeats something that repeats already, like (a+)+: write it plainer";
  }
  if (r.items !== undefined) return inList ? "a list in a list isn't a filter" : ruleProblem(r.items, true);
  return null;
}
// Whether a rule limits a value at all. One that doesn't is refused for a query: whoever looks could ask for anything.
export const pins = (r: Rule): boolean => (r.items ? pins(r.items) : !!r.enum || !!r.pattern || ["number", "integer", "boolean"].includes(String(r.type)));
export function ruleAllows(r: Rule, v: ParamValue): boolean {
  if (Array.isArray(v)) return !!r.items && v.length >= (r.minItems ?? 0) && v.length <= (r.maxItems ?? 200) && v.every((x) => ruleAllows(r.items!, x));
  if (r.items) return false;
  if (r.enum && !r.enum.includes(v)) return false;
  if (r.pattern !== undefined && (typeof v !== "string" || !new RegExp(`^(?:${r.pattern})$`, "u").test(v))) return false;
  if (isNumber(r)) {
    if (typeof v !== "number" || !Number.isFinite(v) || (r.type === "integer" && !Number.isInteger(v)) || v < (r.minimum ?? -Infinity) || v > (r.maximum ?? Infinity)) return false;
    if (v <= (r.exclusiveMinimum ?? -Infinity) || v >= (r.exclusiveMaximum ?? Infinity)) return false;
  }
  if (r.type === "boolean" && typeof v !== "boolean") return false;
  if (r.type === "string" && typeof v !== "string") return false;
  if (typeof v === "string" && (v.length > (r.maxLength ?? 1000) || v.length < (r.minLength ?? 0) || /[\r\n\0]/.test(v))) return false;
  return true;
}
// A filter's value as one a page may set: a line of text, a number, yes or no, nothing, or a list of those.
export function paramFrom(v: unknown): ParamValue | undefined {
  const one = (x: unknown): x is One => x === null || typeof x === "boolean" || (typeof x === "number" && Number.isFinite(x)) || (typeof x === "string" && x.length <= 1000 && !/[\r\n]/.test(x));
  if (one(v)) return v;
  return Array.isArray(v) && v.length <= 200 && v.every((x) => one(x) && x !== null) ? (v as One[]) : undefined;
}
// The same for a value that travels as text, as a grid's do (in its address): a number's rule takes one written out.
export const ruleAllowsText = (r: Rule, v: string): boolean => ruleAllows(r, isNumber(r) && /^-?\d{1,15}(\.\d{1,10})?$/.test(v) ? Number(v) : v);
export const isNumber = (r: Rule): boolean => r.type === "number" || r.type === "integer" || [r.minimum, r.maximum, r.exclusiveMinimum, r.exclusiveMaximum].some((x) => x !== undefined);
// What a rule lets, in words, for whoever typed something it doesn't.
export const ruleText = (r: Rule): string =>
  r.description ||
  (r.enum ? `one of ${r.enum.map(String).join(", ")}` : isNumber(r) ? `a${r.type === "integer" ? " whole" : ""} number${r.minimum !== undefined && r.maximum !== undefined ? ` from ${r.minimum} to ${r.maximum}` : r.minimum !== undefined ? ` from ${r.minimum}` : r.maximum !== undefined ? ` up to ${r.maximum}` : ""}` : r.pattern ? `like ${r.pattern}` : "something else");
