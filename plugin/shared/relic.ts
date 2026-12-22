// Open Relics 1.0, the open standard agentbook's artifacts are written in, where it says
// more than a type's own file does: a package's manifest, the rows it starts with, its comments, and what a frame's
// messages and errors are called. The types are each their own file's (canvas.ts, deck.ts, sheet.ts, board.ts,
// dash-page.ts, and doc-package.ts for a doc and grid-package.ts for a grid of widgets).
//
// A package is a folder or a ZIP of one (.relic, or .zip). Its manifest is relic.json: { spec, title, description, icon,
// lang, capabilities: { db: { rules }, self: { publish } }, from }. agentbook.json is what it was called here first, and
// says the capabilities alone; an artifact that has one keeps it.
//
// Plain values and text, no Node here: the server, the page and agentbook-cli all read it.

import { ROWS_BYTES, ROWS_MAX, appSays, isObj, pathProblem, rowText } from "./app-rows.ts";

export const RELIC_JSON = "relic.json";
export const LEGACY_JSON = "agentbook.json";
export const ROWS_JSON = "rows.json";
export const COMMENTS_JSON = "comments.json";
export const RELIC_SPEC = "1.0";
// A package's name on a disk.
export const PACKAGE_FILE = /\.(relic|zip)$/i;

/* ---------- its manifest ---------- */

export interface RelicSays {
  title: string;
  description: string;
  icon: string;
}
const json = (text: string | null | undefined): Record<string, unknown> | null => {
  try {
    const v = JSON.parse(text || "");
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
};
const words = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
// What a relic.json calls it. Nothing, where it doesn't say or isn't there.
export function relicSays(text: string | null | undefined): RelicSays {
  const v = json(text);
  return { title: words(v?.title, 120), description: words(v?.description, 600), icon: words(v?.icon, 16) };
}
// Which of its files says what it's allowed: relic.json, unless that says nothing of it and an agentbook.json does.
export function rulesFile(files: Record<string, unknown> | null | undefined, read: (path: string) => string | null): string | null {
  if (!files?.[RELIC_JSON]) return files?.[LEGACY_JSON] ? LEGACY_JSON : null;
  if (!files[LEGACY_JSON]) return RELIC_JSON;
  const v = json(read(RELIC_JSON));
  return v && v.capabilities === undefined ? LEGACY_JSON : RELIC_JSON;
}
// What's wrong with a relic.json that isn't its capabilities (app-rows.ts, appSays): it isn't JSON, or it's written to a
// version whose packages this can't read. Any 1.x is read, and what a later one adds is kept.
export function relicProblem(text: string): string | null {
  const v = json(text);
  if (!v) return `${RELIC_JSON} isn't a JSON object.`;
  if (v.spec === undefined) return null;
  return typeof v.spec === "string" && /^1(\.\d+)?$/.test(v.spec) ? null : `${RELIC_JSON}: written to Open Relics ${JSON.stringify(v.spec)}. agentbook reads 1.x.`;
}
// What's wrong with the manifests among a package's files, or null: a write is refused with it. `read`: a file's text, or
// null while its bytes aren't here, which another check says.
export function manifestProblem(files: Record<string, unknown>, read: (path: string) => string | null): string | null {
  const text = files[RELIC_JSON] ? read(RELIC_JSON) : null;
  const wrong = text == null ? null : relicProblem(text);
  if (wrong) return wrong;
  const name = rulesFile(files, read);
  const said = name ? read(name) : null;
  const says = said == null ? null : appSays(said, name!);
  return says && "error" in says ? says.error : null;
}
// The relic.json a package goes out with: the one it has, with its name and words as they are here now. One that has only
// an agentbook.json says in it what that says, as another host needn't read that one.
export function relicText(given: string | null, legacy: string | null, p: { title: string; about?: string; emoji?: string }): string {
  const was = json(given);
  const caps = was?.capabilities === undefined ? json(legacy)?.capabilities : undefined;
  const { artifact, ...rest } = isObj(caps) ? caps : ({} as Record<string, unknown>);
  const next = { spec: RELIC_SPEC, ...was, title: p.title, ...(p.about ? { description: p.about } : {}), ...(p.emoji ? { icon: p.emoji } : {}), ...(isObj(caps) ? { capabilities: { ...rest, ...(artifact !== undefined ? { self: artifact } : {}) } } : {}) };
  return was && JSON.stringify(was) === JSON.stringify(next) ? given! : `${JSON.stringify(next, null, 2)}\n`;
}

/* ---------- the rows it starts with ---------- */

// The rows a page's rows.json gives it, { "poll/question": { … } }, as they're kept: [path, body]. Null when the file is
// something else of the page's own (none of its names is a row's path); or what's wrong with them.
export function startingRows(text: string): [path: string, body: string][] | { error: string } | null {
  const v = json(text);
  if (!v || !Object.keys(v).some((path) => path.includes("/") && !pathProblem(path, true))) return null;
  const rows: [string, string][] = [];
  const wrong: string[] = [];
  let bytes = 0;
  for (const [path, data] of Object.entries(v)) {
    const off = pathProblem(path, true);
    try {
      if (off) throw new Error(off);
      const body = rowText(data);
      bytes += body.length;
      rows.push([path, body]);
    } catch (e) {
      wrong.push(off || `"${path}": ${(e as Error).message}`);
    }
  }
  if (rows.length > ROWS_MAX) wrong.push(`up to ${ROWS_MAX.toLocaleString("en-US")} rows; that's ${rows.length.toLocaleString("en-US")}.`);
  if (bytes > ROWS_BYTES) wrong.push(`up to ${ROWS_BYTES / 1048576} MB of rows.`);
  return wrong.length ? { error: `${ROWS_JSON}: ${wrong.slice(0, 8).join("\n")}${wrong.length > 8 ? `\nand ${wrong.length - 8} more.` : ""}` } : rows;
}

/* ---------- its comments ---------- */

// comments.json: what's said on it, each on a place of its own ({ kind, ref?, quote? }).
export interface RelicReply {
  id: string;
  by: string;
  name?: string;
  at: string;
  text: string;
  imported?: boolean;
  [more: string]: unknown;
}
export interface RelicComment extends RelicReply {
  on: { kind: string; ref?: string; quote?: string; [more: string]: unknown };
  resolved?: boolean;
  replies?: RelicReply[];
}
// Those a comments.json has, or null when it isn't one, which then stays a file as any other.
export function commentsIn(text: string | null | undefined): RelicComment[] | null {
  let v: unknown;
  try {
    v = JSON.parse(text || "");
  } catch {
    return null;
  }
  const said = (x: unknown) => isObj(x) && typeof x.text === "string";
  return Array.isArray(v) && v.every((c) => said(c) && isObj(c.on) && typeof c.on.kind === "string" && (c.replies === undefined || (Array.isArray(c.replies) && c.replies.every(said)))) ? (v as RelicComment[]) : null;
}

/* ---------- a frame's messages ---------- */

// Whether a message is one of ours, in the standard's envelope or agentbook's own.
export const isRelicMessage = (m: unknown): m is Record<string, unknown> => isObj(m) && (m.relic === 1 || m.agentbook === 1);
// The standard's codes for what `relic.use` can't do, by the ones claude.ai's pages know them by.
export const RELIC_CODES: Record<string, string> = {
  not_writer: "not_granted",
  revoked: "not_granted",
  declined: "not_granted",
  invalid_content: "invalid_argument",
  invalid_request: "invalid_argument",
  bad_request: "invalid_argument",
  request_unknown: "invalid_argument",
  capability_removed: "invalid_argument",
  quota_or_state: "quota_exceeded",
  rejected_extension: "unsupported_type",
  rate_limited: "resource_exhausted",
};
// The standard says `self` where claude.ai says `artifact`.
export const opOf = (op: string): string => op.replace(/^self\./, "artifact.");
