// XML, read into plain objects: what an Office file's parts are (pptx.ts). An element's name and its attributes' are kept
// without their prefix, but a relationship's (r:id, r:embed), which is beside one of the same name. No DTD, no
// entities of the file's own, so nothing in one can grow or reach anywhere. Plain text, no DOM.

export interface Xml {
  n: string;
  a: Record<string, string>;
  c: Xml[];
  // Its own text, and where each piece of it came among its children isn't kept: no part read here mixes the two.
  t: string;
}
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (all, e: string) => {
    if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? all;
    const n = /^#x/i.test(e) ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
  });
const local = (s: string) => s.slice(s.indexOf(":") + 1);
const TAG = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;

export function readXml(text: string): Xml | null {
  const top: Xml = { n: "", a: {}, c: [], t: "" };
  const open = [top];
  let at = 0;
  for (const m of text.matchAll(TAG)) {
    const in_ = open[open.length - 1];
    if (m.index > at) in_.t += plain(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1] != null) in_.t += m[1];
    if (!m[3]) continue;
    if (m[2]) {
      if (open.length > 1) open.pop();
      continue;
    }
    const a: Record<string, string> = {};
    for (const x of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) a[x[1].startsWith("r:") ? x[1] : local(x[1])] = plain(x[2] ?? x[3] ?? "");
    const el: Xml = { n: local(m[3]), a, c: [], t: "" };
    in_.c.push(el);
    if (!m[5]) open.push(el);
  }
  return top.c[0] || null;
}
// The first child down a path of names.
export function down(x: Xml | null | undefined, ...names: string[]): Xml | undefined {
  let at: Xml | undefined = x || undefined;
  for (const n of names) at = at?.c.find((c) => c.n === n);
  return at;
}
export const all = (x: Xml | null | undefined, name: string): Xml[] => x?.c.filter((c) => c.n === name) || [];
// The first one anywhere in it.
export function find(x: Xml | null | undefined, name: string): Xml | undefined {
  for (const c of x?.c || []) {
    if (c.n === name) return c;
    const d = find(c, name);
    if (d) return d;
  }
  return undefined;
}
