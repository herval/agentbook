// A doc as an Open Relics package (relic.ts), read and written: doc.md, its markdown; doc.json, { title, look, guide, tabs:
// [{ id, title, file }] }; its other tabs in tabs/<id>.md; and its files in files/. A doc here is one record for each tab,
// each with files of its own (notes.ts), so a file two tabs name is each one's, and goes back out as one.
//
// Plain values and text, no Node here.

import { isObj } from "./app-rows.ts";
import { standardMd } from "./notes-md.ts";
import { lookFrom, noteFileName } from "./notes.ts";
import { putBack } from "./put-back.ts";
import type { NoteLook } from "./types.ts";

export const DOC_MD = "doc.md";
export const DOC_JSON = "doc.json";
// What a package had that a doc has no place for (another tool's files, fields of doc.json that aren't known here), as a
// file of the doc's that nothing in it names: it goes back out with it.
export const DOC_REST = "package.relic";
export const DOC_TABS = 60;

export interface TabIn {
  // What the package calls it: doc.md, tabs/notes.md.
  file: string;
  title: string;
  text: string;
  // Its files: each one's name in the doc, and its path in the package.
  files: Record<string, string>;
}
export interface PackageDoc {
  title: string;
  look: NoteLook;
  guide: string;
  tabs: TabIn[];
  // The paths there's no place for here.
  rest: string[];
}
const TAB = /^tabs\/([A-Za-z0-9_-]{1,64})\.md$/;
const line = (v: unknown, max = 120) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A file's name where the markdown has it: as it is, or as an address says it ("files/Q3%20report.pdf").
const namedAs = (path: string) => new RegExp(`(?:${[...new Set([path, encodeURI(path)])].map(escaped).join("|")})(?![\\w-]|\\.\\w)`, "g");

// `paths`: what's in the package; `read`: a text file's words. `known`: the files it has that aren't the doc's to keep
// (comments.json), left out of `rest`.
export function docFrom(paths: string[], read: (path: string) => string | null, called = "", known: string[] = []): PackageDoc | { error: string } {
  let says: Record<string, unknown> = {};
  if (paths.includes(DOC_JSON)) {
    try {
      says = JSON.parse(read(DOC_JSON) || "");
    } catch (e) {
      return { error: `${DOC_JSON} isn't JSON: ${(e as Error).message}` };
    }
    if (!isObj(says)) return { error: `${DOC_JSON} is an object: { "title", "look", "guide", "tabs" }.` };
  }
  const main = (read(DOC_MD) || "").replace(/^\uFEFF/, "");
  const first = /^\s*#[ \t]+(.+)(?:\r?\n|$)/.exec(main);
  const said = line(first?.[1]);
  // Without the #s that close a heading, which have a space before them: "C#" ends in its own.
  const heading = said.replace(/ #+$/, "");
  const title = line(called) || line(says.title) || heading || "Untitled";
  // The title is the doc's here, above its words: once. One that ends in " #" went out as it is (docOut).
  const text = first && (title === heading || title === said) ? main.slice(first[0].length).replace(/^\s*\n/, "") : main;
  const tabs: TabIn[] = [{ file: DOC_MD, title, text, files: {} }];
  const listed = Array.isArray(says.tabs) ? says.tabs.filter(isObj) : [];
  for (const t of listed) {
    const file = String(t.file || "");
    if (!TAB.test(file) || tabs.some((x) => x.file === file)) continue;
    if (!paths.includes(file)) return { error: `${DOC_JSON} names ${file}, which isn't there.` };
    tabs.push({ file, title: line(t.title) || TAB.exec(file)![1], text: read(file) || "", files: {} });
  }
  for (const file of paths.filter((p) => TAB.test(p)).sort()) if (!tabs.some((x) => x.file === file)) tabs.push({ file, title: TAB.exec(file)![1], text: read(file) || "", files: {} });
  if (tabs.length > DOC_TABS) return { error: `A doc has up to ${DOC_TABS} tabs; that's ${tabs.length}.` };
  for (const path of paths.filter((p) => p.startsWith("files/")).sort()) {
    const at = namedAs(path);
    const by = tabs.filter((t) => t.text.search(at) >= 0);
    // One no tab names is the first's: a figure may have it.
    for (const t of by.length ? by : [tabs[0]]) {
      const name = noteFileName(path.slice("files/".length), (n) => n === DOC_REST || Object.hasOwn(t.files, n));
      t.files[name] = path;
      if (`files/${name}` !== path) t.text = t.text.replace(at, () => `files/${name}`);
    }
  }
  const has = new Set([DOC_MD, ...tabs.map((t) => t.file), ...known]);
  const rest = paths.filter((p) => !has.has(p) && !p.startsWith("files/"));
  return { title, look: lookFrom(says.look), guide: typeof says.guide === "string" ? says.guide : "", tabs, rest };
}

export interface TabOut {
  title: string;
  text: string;
  files: Record<string, { sha: string }>;
}
// The package of a doc: `first`, and its other tabs in order. -> its texts by their paths, its files (each path's sha),
// and which file each tab is. `was`: the doc.json it came with, whose own names for its tabs stay.
export function docOut(first: TabOut & { look?: NoteLook; guide?: string }, others: (TabOut & { id: string })[], was: string | null = null): { texts: Record<string, string>; files: Record<string, string>; at: string[] } {
  let old: Record<string, unknown> = {};
  try {
    const v = JSON.parse(was || "{}");
    if (isObj(v)) old = v;
  } catch {}
  const files: Record<string, string> = {};
  const texts: Record<string, string> = {};
  // Two tabs' files of one name are two files, unless they're the same.
  const words = (t: TabOut) => {
    // As every reader takes it, where a doc here has some of it in a way of its own.
    let text = standardMd(t.text);
    for (const [name, f] of Object.entries(t.files)) {
      if (name === DOC_REST) continue;
      const to = !files[`files/${name}`] || files[`files/${name}`] === f.sha ? name : noteFileName(name, (n) => !!files[`files/${n}`] && files[`files/${n}`] !== f.sha);
      files[`files/${to}`] = f.sha;
      if (to !== name) text = text.replace(namedAs(`files/${name}`), () => `files/${to}`);
    }
    return text;
  };
  texts[DOC_MD] = `# ${first.title}\n\n${words(first)}`;
  const had = (Array.isArray(old.tabs) ? old.tabs.filter(isObj) : []) as Record<string, unknown>[];
  const taken = new Set<string>();
  const tabs = others.map((t) => {
    const same = had.find((x) => line(x.title) === t.title && TAB.test(String(x.file)) && !taken.has(String(x.file)));
    const slug = t.id.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 60) || "tab";
    let file = same ? String(same.file) : `tabs/${slug}.md`;
    for (let n = 2; taken.has(file); n++) file = `tabs/${slug}-${n}.md`;
    taken.add(file);
    texts[file] = words(t);
    return { ...same, id: same && typeof same.id === "string" ? same.id : TAB.exec(file)![1], title: t.title, file };
  });
  const { title: _, look: seen, guide: ___, tabs: ____, ...more } = old;
  const look = isObj(seen) ? (putBack(seen, lookFrom(seen), first.look || {}) as object) : first.look || {};
  texts[DOC_JSON] = `${JSON.stringify({ title: first.title, ...(Object.keys(look).length ? { look } : {}), ...(first.guide ? { guide: first.guide } : {}), ...(tabs.length ? { tabs } : {}), ...more }, null, 2)}\n`;
  return { texts, files, at: [DOC_MD, ...tabs.map((t) => t.file)] };
}
