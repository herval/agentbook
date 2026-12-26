// Change a YAML file as a person would by hand: what a change doesn't touch stays as it was written, its comments, line
// breaks and quotes included. The library keeps comments, but writes every long text again in its own way, which would
// bury a one-word change in a commit.
import { isDeepStrictEqual } from "node:util";
import { diffTexts } from "../../shared/diff.ts";
import { Document, Pair, Scalar, YAMLMap, YAMLSeq, isCollection, isMap, isNode, isPair, isScalar, parseDocument, visit, type Node } from "yaml";

// Text that goes back in as it was.
class Raw {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}
const raw = {
  tag: "!raw", default: true,
  identify: (value: unknown) => value instanceof Raw,
  stringify({ value }: { value?: unknown }, _: unknown, onComment?: () => void) {
    const { text } = value as Raw;
    // A block's own first line has its comment.
    if (/^[>|]/.test(text)) onComment?.();
    return text;
  },
};
const customTags = [raw] as never[];

export const keyOf = (p: unknown) => (isPair(p) ? String(isScalar(p.key) ? p.key.value : p.key) : "");
const pairOf = (map: YAMLMap, key: string) => map.items.find((p) => keyOf(p) === key);
// A map under a key, or an empty one that isn't in the file.
export function mapAt(map: YAMLMap, key: string): YAMLMap {
  const value = pairOf(map, key)?.value;
  return isMap(value) ? (value as YAMLMap) : new YAMLMap();
}

// A value as it reads best in the file: long texts over several lines, in blocks. What's undefined is left out.
export function node(value: unknown): Node {
  if (isNode(value)) return value;
  if (Array.isArray(value)) {
    const list = new YAMLSeq();
    list.items = value.map(node);
    return list;
  }
  if (value && typeof value === "object") {
    const map = new YAMLMap();
    for (const [k, v] of Object.entries(value)) if (v !== undefined) put(map, k, v);
    return map;
  }
  const s = new Scalar<unknown>(value);
  if (typeof value === "string") {
    if (value.includes("\n")) s.type = "BLOCK_LITERAL";
    else if (value.length > 80) s.type = "BLOCK_FOLDED";
    if (s.type) s.value = value + "\n";
  }
  return s;
}

// Set a key, where `order` has it among the others when it's new. The change is the map's too: see `whole`.
export function put(map: YAMLMap, key: string, value: unknown, order: string[] = []) {
  const at = node(value);
  delete map.range;
  const had = pairOf(map, key);
  if (had) {
    if (isNode(had.value)) {
      const { comment, commentBefore, spaceBefore } = had.value;
      Object.assign(at, { comment, commentBefore, spaceBefore });
    }
    had.value = at;
    return;
  }
  const later = order.slice(order.indexOf(key) + 1);
  const next = order.includes(key) ? map.items.findIndex((p) => later.includes(keyOf(p))) : -1;
  map.items.splice(next < 0 ? map.items.length : next, 0, new Pair(new Scalar(key), at) as never);
}
export function drop(map: YAMLMap, key: string) {
  const at = map.items.findIndex((p) => keyOf(p) === key);
  if (at < 0) return;
  delete map.range;
  map.items.splice(at, 1);
}
// Set it, or take it out when there's nothing to say.
export const say = (map: YAMLMap, key: string, value: string, order?: string[]) => (value ? put(map, key, value, order) : drop(map, key));

// Whether a list or map on one line has nothing changed in it, so it can go back as one piece.
function whole(at: Node) {
  let same = true;
  visit(at, { Node(_, n) { if (!n.range) same = false; } });
  return same;
}

// How far in the file's maps and lists are.
function indents(doc: Document.Parsed, source: string) {
  const column = (n: Node) => n.range[0] - (source.lastIndexOf("\n", n.range[0] - 1) + 1);
  let indent = 0, indentSeq = true;
  visit(doc, {
    Pair(_, { key, value }) {
      if (!isScalar(key) || !key.range || !isCollection(value) || value.flow || !value.range) return;
      const first = value.items[0];
      const at = isPair(first) ? first.key : first;
      if (!isNode(at) || !at.range) return;
      if (isMap(value)) indent ||= column(at) - column(key);
      // A list's range starts at its first dash.
      else if (column(value) === column(key)) indentSeq = false;
    },
  });
  return { indent: indent > 0 && indent < 9 ? indent : 2, indentSeq };
}

// The library's text, with every line that only differs in its spaces as it was before: a comment stays in its column.
function asWritten(was: string, now: string) {
  const plain = (text: string) => text.split("\n").map((l) => l.trim().replace(/\s+/g, " ").replace(/ ?([{}[\],]) ?/g, "$1")).join("\n");
  const [hunk] = diffTexts(plain(was), plain(now), { context: Infinity, numbered: false });
  if (!hunk) return was.replace(/\n?$/, "\n");
  const old = was.split("\n").values(), lines = now.split("\n").values();
  const out = hunk.lines.flatMap(([mark]) => {
    const before = mark === "+" ? null : old.next().value;
    const line = mark === "-" ? null : lines.next().value;
    return mark === "-" ? [] : before ?? line;
  });
  return out.join("\n") + "\n";
}

// Lines can end the way Windows ends them. They're read, and written back, that way.
export function yamlFile(source: string) {
  const text = source.replace(/\r\n?/g, "\n");
  const doc = parseDocument(text, { customTags });
  doc.contents ??= new YAMLMap() as never;
  const style = { ...indents(doc, text), lineWidth: 100 };
  // Texts and one-line lists that weren't touched go back as they are.
  function kept() {
    const same = doc.clone() as Document.Parsed;
    const back = (n: Node) => {
      const { comment, commentBefore, spaceBefore } = n;
      return Object.assign(new Scalar(new Raw(text.slice(n.range[0], n.range[1]).replace(/\n$/, ""))), { comment, commentBefore, spaceBefore });
    };
    visit(same, {
      Scalar: (key, n) => (key === "key" || !n.range || n.tag || n.anchor ? undefined : back(n)),
      Collection: (_, n) => (n.flow && n.range && !n.tag && !n.anchor && whole(n) ? back(n) : undefined),
    });
    return same.toString(style);
  }
  return {
    map: doc.contents as unknown as YAMLMap,
    text() {
      const want = doc.toJS();
      for (const write of [() => asWritten(text, kept()), kept]) {
        try {
          const out = write();
          // One that says anything else isn't used.
          if (isDeepStrictEqual(parseDocument(out).toJS(), want)) return source.includes("\r\n") ? out.replace(/\n/g, "\r\n") : out;
        } catch {}
      }
      return doc.toString(style);
    },
  };
}

// A new file's text.
export function yamlOf(value: object) {
  const doc = new Document();
  doc.contents = node(value) as never;
  return doc.toString({ lineWidth: 100 });
}
