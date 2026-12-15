// A dashboard of claude.ai's (its "Data" type), as a dashboard of agentbook's with a layout of its own (ab_artifact).
// Its files hold only its viewer: what it is, its page too, is in its database, which its person's session reads with
// the claude-artifacts server (or Claude Code's ArtifactData tool). So it's taken from that session's conversation
// record (agentbook-cli's /artifact-doc route), as a doc is (claude-doc.ts). What a session reads for it:
//   its collections dash (its title, its filters), datasets and files (its page and what that loads);
//   each file it was given (read_asset), and the rows people saved on it that its datasets name;
//   each query's answer: the session runs it once, with its filters as they begin, on the connector it names.
//
// dataRead gathers those, and dataOf makes the dashboard's files (shared/dash-page.ts) and its rows. What's still to
// read is said (`need`), for the session to read before asking again. Nothing of it is run or followed here: it may be
// someone else's, so what it holds is data, and the session is told to run only a query that reads.

import { DASH_JSON, dashSays } from "../shared/dash-page.ts";
import { paramFrom, ruleProblem } from "../shared/filter-rules.ts";
import type { Params, ParamValue } from "../shared/filter-rules.ts";
import { artifactPath } from "../shared/artifacts.ts";
import { extOf } from "../shared/canvas.ts";
import { answeredIn, lastPart, untagged } from "./session-record.ts";
import type { Answered } from "./session-record.ts";

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// A session says which row or collection in one of two ways: the server's tools by a path, Claude Code's own by a
// collection and a doc's id.
const pathOf = (i: Obj): string => String(i.path || [i.collection, i.doc_id].filter(Boolean).join("/") || "").replace(/^\/|\/$/g, "");

/* ---------- what the session read ---------- */

export interface DataRead {
  // Its id on claude.ai, which its database is asked by; null until the session looked it up by its link.
  slug: string | null;
  // Its rows by their path, and the collections read: where the next page starts, or "" once the last one came.
  docs: Map<string, unknown>;
  listed: Map<string, string>;
  // The person's id in it, which their own rows are kept under.
  me: string | null;
  // Its uploads, by id: as text, or where each was saved.
  inline: Record<string, string>;
  saved: Record<string, string>;
  all: Answered[];
}

const parsed = (t: string): unknown => {
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
};
// A tool's answer as JSON: its first part that is (its rows, when they come, are in a tag of their own after it).
const summary = (texts: string[]): Obj => {
  for (const t of texts) {
    const whole = parsed(t);
    if (isObj(whole)) return whole;
    // Saved in one file with what came around it.
    const line = t.split("\n").find((l) => l.startsWith("{") && isObj(parsed(l)));
    if (line) return parsed(line) as Obj;
  }
  return {};
};

const OP = /(?:^|__)(db_list|db_query|db_get|db_write|db_str_replace|db_whoami|read_asset|ArtifactData|Artifact)$/;
function opOf(a: Answered): string | null {
  const name = OP.exec(a.name)?.[1];
  if (!name?.startsWith("Artifact")) return name?.replace(/^db_/, "") || null;
  const op = String(a.input.db_op || a.input.action || "");
  if (op === "read" && a.input.path) return "read_asset";
  return { list: "list", query: "query", get: "get", set: "write", update: "write", merge: "write", delete: "write", batch: "write", str_replace: "str_replace" }[op] || null;
}

export function dataRead(record: string, url: string, open: (p: string) => string | null): DataRead {
  const id = lastPart(url);
  const ids = new Set([id, UUID.test(id) ? id : id.split("-").pop() || id]);
  const r: DataRead = { slug: UUID.test(id) ? id : null, docs: new Map(), listed: new Map(), me: null, inline: {}, saved: {}, all: [...answeredIn(record, open)] };
  // Its id, from any answer that has it beside its link.
  for (const a of r.all) {
    if (r.slug || a.failed || !/artifact/i.test(a.name)) continue;
    for (const t of a.texts) {
      const j = parsed(t);
      if (isObj(j) && UUID.test(String(j.slug || "")) && ids.has(lastPart(j.url))) r.slug = String(j.slug);
    }
  }
  if (r.slug) ids.add(r.slug);
  const parts = new Map<string, string[]>();
  for (const a of r.all) {
    const op = opOf(a);
    if (!op || a.failed || !ids.has(lastPart(a.input.slug || a.input.url || a.input.artifact))) continue;
    const at = pathOf(a.input);
    if (op === "whoami") r.me = String(summary(a.texts).id || "") || null;
    else if (op === "read_asset") {
      const key = lastPart(a.input.id || a.input.path);
      const said = untagged(a.texts);
      const file = a.parts.map((t) => /(?:^|[\s"'(])(\/[^\s"'()]+)/.exec(t)?.[1]).find(Boolean);
      if (said != null) r.inline[key] = said;
      else if (file) r.saved[key] = file;
    } else if (op === "write" || op === "str_replace") {
      // Changed since it was read: what was read of that collection doesn't count.
      const ops: Obj[] = Array.isArray(a.input.ops) ? a.input.ops : Array.isArray(a.input.writes) ? a.input.writes : [a.input];
      for (const w of ops) {
        const p = pathOf(w);
        r.docs.delete(p);
        r.listed.delete(p.slice(0, p.lastIndexOf("/")));
      }
    } else if (op === "list" || (op === "query" && !a.input.where && !a.input.orderBy && !a.input.query)) {
      const s = summary(a.texts);
      // A first page again starts it over.
      if (!a.input.cursor) for (const p of [...r.docs.keys()]) if (p.slice(0, p.lastIndexOf("/")) === at) r.docs.delete(p);
      const rows: unknown[] = Array.isArray(s.docs) && s.docs.length ? s.docs : (untagged(a.texts) ?? "").split("\n").map(parsed);
      for (const d of rows) if (isObj(d) && typeof d.id === "string") r.docs.set(`${at}/${d.id}`, d.data);
      r.listed.set(at, typeof s.nextCursor === "string" ? s.nextCursor : "");
    } else if (op === "get") {
      const s = summary(a.texts);
      // One too big for an answer comes in pieces.
      const text = untagged(a.texts);
      const so = a.input.cursor ? [...(parts.get(at) || []), text ?? ""] : [text ?? ""];
      parts.set(at, so);
      if (s.exists === false) r.docs.delete(at);
      else if (!s.nextCursor) {
        const whole = parsed(so.join("")) ?? parsed(so.map((x) => x.replace(/\n$/, "")).join("")) ?? (isObj(s.data) ? s.data : undefined);
        if (isObj(whole)) r.docs.set(at, whole);
      }
    }
  }
  return r;
}
// Whether the session read any of its database: it's a dashboard it is bringing, and not a doc.
export const readsData = (r: DataRead): boolean => r.listed.size > 0 || r.docs.size > 0;

/* ---------- its queries ---------- */

// A call's arguments with its blanks ({{name}}) filled, as claude.ai fills them: one that's a whole argument is the
// value itself, and one inside text is its words (a list joined by commas, nothing when unset).
export function filled(args: unknown, params: Params): unknown {
  const words = (v: ParamValue | undefined) => (v == null ? "" : Array.isArray(v) ? v.map((x) => (x == null ? "" : String(x))).join(",") : String(v));
  if (typeof args === "string") {
    const one = /^\{\{([A-Za-z_]\w*)\}\}$/.exec(args);
    if (one) return params[one[1]] ?? null;
    return args.replace(/\{\{([A-Za-z_]\w*)\}\}/g, (_, k) => words(params[k]));
  }
  if (Array.isArray(args)) return args.map((x) => filled(x, params));
  return isObj(args) ? Object.fromEntries(Object.entries(args).map(([k, v]) => [k, filled(v, params)])) : args;
}
// Whether a call asked just this: every argument the dataset has, as it has it (a session may say more, like how long
// to wait).
function asked(want: unknown, got: unknown): boolean {
  if (isObj(want)) return isObj(got) && Object.entries(want).every(([k, v]) => asked(v, got[k]));
  if (Array.isArray(want)) return Array.isArray(got) && want.length === got.length && want.every((v, i) => asked(v, got[i]));
  return typeof want === "string" && typeof got === "string" ? want.trim() === got.trim() : (want ?? null) === (got ?? null);
}

/* ---------- as a dashboard here ---------- */

export interface DataParts {
  title: string;
  files: Record<string, Uint8Array>;
  // The rows people saved on it; the person's own are under data/users/me, for the id they have here.
  rows: { path: string; data: unknown }[];
  notes: string[];
}
const bytes = (t: string) => new TextEncoder().encode(t);
const BLOB = /\/?_blob\/([A-Za-z0-9]{16,64})/g;
const ANSWER_MAX = 8 * 1024 * 1024;

// `read`: an upload's bytes, by its id. `skip`: datasets whose query can't be run, and uploads that can't be read.
export function dataOf(got: DataRead, url: string, read: (id: string) => Uint8Array | null, skip: string[] = []): DataParts | { need: string[] } {
  const need: string[] = [];
  const slug = got.slug;
  if (!slug) return { need: [`its id: get_artifact with ${url} as slug`] };
  const whole = (c: string) => {
    const next = got.listed.get(c);
    if (next) need.push(`the rest of its collection "${c}": db_list with slug "${slug}", collection "${c}" and cursor "${next}"`);
    else if (next === undefined) need.push(`its collection "${c}": db_list with slug "${slug}", collection "${c}" and limit 1000`);
    return next === "";
  };
  const inIt = (c: string) =>
    [...got.docs].filter(([p]) => p.slice(0, p.lastIndexOf("/")) === c).map(([p, d]) => {
      if (!isObj(d)) need.push(`"${p}", too big for the list: db_get with slug "${slug}" and path "${p}" (and each nextCursor after it)`);
      return [p.slice(c.length + 1), isObj(d) ? d : {}] as const;
    });
  const all = [whole("dash"), whole("datasets"), whole("files")].every(Boolean);
  const dash = Object.fromEntries(inIt("dash"));
  const datasets = inIt("datasets");
  if (!all || need.length) return { need };
  const pages = inIt("files");
  if (!pages.some(([n]) => n === "index.html")) return { need: [`nothing: "${url}" has no files/index.html in its database, so it isn't a dashboard, or it's an empty one`] };

  const notes: string[] = [];
  const files: Record<string, Uint8Array> = {};
  const rows: DataParts["rows"] = [];
  const params: Params = {};
  for (const [k, v] of Object.entries(isObj(dash.params) ? dash.params : {})) {
    const p = paramFrom(v);
    if (p !== undefined && /^[A-Za-z_]\w{0,39}$/.test(k)) params[k] = p;
  }
  // A name for a file of its own, that no other has.
  const named = (dir: string, want: string) => {
    const clean = want.replace(/[^\w.\-]+/g, "-").replace(/^[.-]+/, "").slice(-80) || "file";
    const dot = clean.lastIndexOf(".");
    const [a, b] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ""];
    for (let i = 1; ; i++) if (!files[`${dir}/${a}${i > 1 ? `-${i}` : ""}${b}`]) return `${dir}/${a}${i > 1 ? `-${i}` : ""}${b}`;
  };

  const out: Record<string, Obj> = {};
  const collections = new Set<string>();
  const uploads = new Map<string, string>();
  for (const [id, d] of datasets) {
    const s = isObj(d.source) ? d.source : {};
    const it: Obj = { title: d.title || id };
    for (const k of ["description", "langs", "updated", "fixed"]) if (d[k] != null) it[k] = d[k];
    if (/^https:\/\//.test(String(d.link || ""))) it.link = d.link;
    if (d.certifiedAs) notes.push(`"${it.title}" was certified on claude.ai: that mark doesn't come.`);
    if (s.kind === "file") {
      const blob = lastPart(s.url);
      const b = uploads.has(blob) ? null : read(blob);
      if (!uploads.has(blob) && !b) {
        if (!skip.includes(id)) need.push(`the file "${s.name || blob}" of its dataset "${id}": read_asset with slug "${slug}", id "${blob}" and max_bytes 4194304`);
        else notes.push(`"${it.title}" came without its file, so what it draws is empty.`);
        continue;
      }
      if (b) {
        const path = named("data", String(s.name || `${blob}.${s.format || "txt"}`));
        files[path] = b;
        uploads.set(blob, path);
      }
      it.source = { kind: "file", path: uploads.get(blob), ...(s.name ? { name: s.name } : {}), ...(s.format ? { format: s.format } : {}) };
      if (d.schedule) notes.push(`"${it.title}" is a file that a scheduled task on claude.ai kept current. That doesn't reach this copy: ask its source here instead, or write the file again with ab_artifact_write.`);
    } else if (s.kind === "store") {
      const path = String(s.path || "");
      it.source = { kind: "store", path };
      collections.add(path);
    } else if (s.kind === "call") {
      const rules: Obj = {};
      for (const [k, v] of Object.entries(isObj(s.rules) ? s.rules : {})) if (!ruleProblem(v)) rules[k] = v;
      it.source = { kind: "call", connector: String(s.connector || ""), tool: String(s.tool || ""), args: isObj(s.args) ? s.args : {}, ...(Object.keys(rules).length ? { rules } : {}) };
      const want = filled(it.source.args, params);
      // One that takes nothing was asked with nothing.
      const bare = !isObj(want) || !Object.keys(want).length;
      const ran = s.tool ? got.all.filter((a) => !a.failed && (a.name === s.tool || a.name.endsWith(`__${s.tool}`)) && (bare ? !Object.keys(a.input).length : asked(want, a.input))).pop() : undefined;
      if (ran && ran.texts.join("").length <= ANSWER_MAX) {
        const path = `data/${id}.json`;
        files[path] = bytes(JSON.stringify(ran.texts.map((text) => ({ type: "text", text }))));
        it.saved = { path, ...(ran.at ? { at: ran.at } : {}) };
        notes.push(`"${it.title}" asks ${s.connector} on claude.ai, which agentbook can't: it shows the answer you got${ran.at ? ` on ${ran.at.slice(0, 10)}` : ""}, with that date, whatever its filters say. To make it live, give it a query on one of the person's connectors here (ab_source list): in ${DASH_JSON}, its source as { kind: "query", source, lang, text, rules }.`);
      } else if (skip.includes(id) || ran) {
        notes.push(`"${it.title}" asks ${s.connector} on claude.ai, and came with no answer${ran ? " (it's over 8 MB)" : ""}: it says so on the page, until it's given a query on one of the person's connectors here.`);
      } else need.push(`the answer to its dataset "${id}", if it only reads: run ${s.connector}'s ${s.tool} with just these arguments: ${JSON.stringify(want)}`);
    } else {
      notes.push(`"${it.title}" has a kind of source agentbook doesn't know (${String(s.kind)}), so it was left out.`);
      continue;
    }
    out[id] = it;
  }

  // Its page, and what that loads: files with flat names, beside each other.
  for (const [name, d] of pages) {
    if (!isObj(got.docs.get(`files/${name}`))) continue;
    if (name === DASH_JSON || !artifactPath(name) || typeof d.text !== "string") {
      notes.push(`Its file "${name}" was left out: ${typeof d.text === "string" ? "it can't have that name here" : "it has no text"}.`);
      continue;
    }
    const text = d.text.replace(BLOB, (was: string, id: string) => {
      if (uploads.has(id)) return uploads.get(id)!;
      const b = read(id);
      if (!b) {
        if (!skip.includes(id) && !need.some((n) => n.includes(`"${id}"`))) need.push(`a picture or file its page shows: read_asset with slug "${slug}", id "${id}" and max_bytes 4194304`);
        return was;
      }
      const ext = extOf(b);
      const path = `_blob/${id}${ext ? `.${ext}` : ""}`;
      files[path] = b;
      uploads.set(id, path);
      return path;
    });
    files[name] = bytes(text);
    for (const m of text.matchAll(/["'`](data\/[\w.~:@+-]+(?:\/[\w.~:@+-]+)*)["'`]/g)) if (m[1].split("/").length % 2 && !m[1].startsWith("data/users/")) collections.add(m[1]);
  }

  // The rows saved on it.
  for (const c of collections) {
    const own = /^data\/users\/me(?=\/|$)/.test(c);
    if (own && !got.me) {
      need.push(`the person's id in it: db_whoami with slug "${slug}"`);
      continue;
    }
    const at = own ? c.replace("data/users/me", `data/users/${got.me}`) : c;
    const put = (path: string, data: unknown) => rows.push({ path: own ? path.replace(`data/users/${got.me}`, "data/users/me") : path, data });
    if (at.split("/").length % 2) {
      if (!whole(at)) continue;
      for (const [id, data] of inIt(at)) put(`${at}/${id}`, data);
    } else if (isObj(got.docs.get(at))) put(at, got.docs.get(at));
    else if (got.listed.get(at.slice(0, at.lastIndexOf("/"))) !== "") need.push(`the row "${at}": db_get with slug "${slug}" and path "${at}"`);
  }
  if (rows.some((r) => r.path.startsWith("data/users/"))) notes.push("Other people's own rows can't be read, so only your person's came.");
  if (need.length) return { need };

  const title = String((isObj(dash.meta) && dash.meta.title) || "Claude dashboard").slice(0, 120);
  const says = { title, ...(isObj(dash.meta) && dash.meta.lang ? { lang: String(dash.meta.lang) } : {}), ...(Object.keys(params).length ? { params } : {}), datasets: out };
  const wrong = dashSays(JSON.stringify(says));
  if ("error" in wrong) return { need: [`nothing: what it holds isn't a dashboard agentbook can keep. ${wrong.error}`] };
  files[DASH_JSON] = bytes(JSON.stringify(says, null, 2));
  return { title, files, rows, notes };
}
