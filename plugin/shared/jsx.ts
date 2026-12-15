// JSX into plain JavaScript: what a figure of a Claude Doc is written in (a module that returns an <svg>), so a frame
// with no build step can run it (doc-figure.ts). Only the JSX changes, each element into a call,
// __el("rect", { x: 4 }, …children), and a fragment into __el(__frag, null, …); everything else is copied as it is.
// Nothing is run here.

const WORDS = new Set(["return", "typeof", "case", "in", "of", "else", "do", "void", "delete", "instanceof", "new", "await", "yield", "default", "throw"]);
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", middot: "·", ndash: "–", mdash: "—", hellip: "…", rarr: "→", larr: "←", times: "×", le: "≤", ge: "≥", deg: "°", euro: "€", pound: "£", bull: "•", minus: "−", plusmn: "±" };
export const unentity = (s: string): string =>
  s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e) => {
    if (e[0] !== "#") return ENTITIES[e] ?? all;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
  });

export function fromJsx(src: string): string {
  let p = 0;
  const fail = (what: string): never => {
    throw new Error(`${what}, at character ${p}`);
  };
  // JavaScript from here to the bracket that closes it (`stop`), or to the end. `expr`: whether an expression may begin
  // here, so "<" opens an element rather than compares, and "/" a regular expression rather than divides.
  function code(stop: "" | "}"): string {
    let out = "";
    let depth = 0;
    let expr = true;
    while (p < src.length) {
      const c = src[p];
      if (/\s/.test(c)) {
        out += c;
        p++;
        continue;
      }
      if (c === "/" && (src[p + 1] === "/" || src[p + 1] === "*")) {
        const end = src[p + 1] === "/" ? src.indexOf("\n", p) : src.indexOf("*/", p + 2);
        const to = end < 0 ? src.length : end + (src[p + 1] === "/" ? 0 : 2);
        out += " ";
        p = to;
        continue;
      }
      if (c === '"' || c === "'") {
        out += quoted(c);
        expr = false;
        continue;
      }
      if (c === "`") {
        out += template();
        expr = false;
        continue;
      }
      if (c === "<" && expr && /[A-Za-z_$>]/.test(src[p + 1] || "")) {
        out += element();
        expr = false;
        continue;
      }
      if (c === "/" && expr) {
        out += regex();
        expr = false;
        continue;
      }
      const word = /^[\w$]+/.exec(src.slice(p, p + 200))?.[0];
      if (word) {
        out += word;
        // After a dot it's a property's name, whatever the word.
        expr = WORDS.has(word) && !/\.\s*$/.test(out.slice(0, -word.length));
        p += word.length;
        continue;
      }
      if (c === "}" && !depth && stop) return out;
      if (c === "{" || c === "(" || c === "[") depth++;
      if (c === "}" || c === ")" || c === "]") depth--;
      out += c;
      p++;
      expr = !/[})\].]/.test(c);
    }
    if (stop) fail("It ends in the middle of an expression");
    return out;
  }
  function quoted(q: string): string {
    const from = p++;
    while (p < src.length && src[p] !== q) p += src[p] === "\\" ? 2 : 1;
    return src.slice(from, ++p);
  }
  function template(): string {
    let out = src[p++];
    while (p < src.length && src[p] !== "`") {
      if (src[p] === "\\") {
        out += src.slice(p, p + 2);
        p += 2;
      } else if (src[p] === "$" && src[p + 1] === "{") {
        p += 2;
        out += "${" + code("}") + "}";
        p++;
      } else out += src[p++];
    }
    p++;
    return out + "`";
  }
  function regex(): string {
    const from = p++;
    let set = false;
    while (p < src.length && (set || src[p] !== "/") && src[p] !== "\n") {
      if (src[p] === "[") set = true;
      if (src[p] === "]") set = false;
      p += src[p] === "\\" ? 2 : 1;
    }
    p++;
    while (/[a-z]/.test(src[p] || "")) p++;
    return src.slice(from, p);
  }
  const space = () => {
    for (;;) {
      while (/\s/.test(src[p] || "")) p++;
      if (src.startsWith("/*", p)) p = src.indexOf("*/", p) < 0 ? src.length : src.indexOf("*/", p) + 2;
      else return;
    }
  };
  // "{…}" from its first bracket: the expression in it, "" when it only holds a comment.
  function braces(): string {
    p++;
    const e = code("}").trim();
    p++;
    return e;
  }
  const name = () => {
    const n = /^[\w$][\w$.:-]*/.exec(src.slice(p, p + 200))?.[0] || "";
    p += n.length;
    return n;
  };
  function element(): string {
    p++;
    const tag = name();
    const props: string[] = [];
    for (;;) {
      space();
      if (p >= src.length) fail(`<${tag}> isn't closed`);
      if (src.startsWith("/>", p)) {
        p += 2;
        return call(tag, props, []);
      }
      if (src[p] === ">") {
        p++;
        break;
      }
      if (src[p] === "{") {
        props.push(braces());
        continue;
      }
      const a = name();
      if (!a) fail(`<${tag}> has something that isn't an attribute`);
      space();
      if (src[p] !== "=") {
        props.push(`${JSON.stringify(a)}: true`);
        continue;
      }
      p++;
      space();
      const v = src[p] === "{" ? `(${braces()})` : src[p] === "<" ? element() : JSON.stringify(unentity(quoted(src[p]).slice(1, -1)));
      props.push(`${JSON.stringify(a)}: ${v}`);
    }
    const kids: string[] = [];
    for (;;) {
      if (p >= src.length) fail(`<${tag}> isn't closed`);
      if (src.startsWith("</", p)) {
        p += 2;
        space();
        const end = name();
        space();
        if (end !== tag) fail(`</${end}> closes <${tag}>`);
        p++;
        return call(tag, props, kids);
      }
      if (src[p] === "{") {
        const e = braces();
        if (e) kids.push(e.startsWith("...") ? e : `(${e})`);
      } else if (src[p] === "<") kids.push(element());
      else {
        const from = p;
        while (p < src.length && src[p] !== "<" && src[p] !== "{") p++;
        const t = words(src.slice(from, p));
        if (t) kids.push(JSON.stringify(t));
      }
    }
  }
  // Text between tags, as JSX has it: what's only a line's indentation goes, and a new line is a space.
  const words = (s: string) => {
    const lines = s.split("\n");
    return unentity(lines.map((l, i) => (i ? l.replace(/^\s+/, "") : l)).map((l, i) => (i < lines.length - 1 ? l.replace(/\s+$/, "") : l)).filter((l) => l !== "").join(" "));
  };
  const call = (tag: string, props: string[], kids: string[]) => `__el(${[tag === "" ? "__frag" : /^[a-z][\w-]*$/.test(tag) ? JSON.stringify(tag) : tag, props.length ? `{ ${props.join(", ")} }` : "null", ...kids].join(", ")})`;
  return code("");
}
