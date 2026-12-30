// What you say about something you point at, as a thread's message: lines of a diff (dvcText), marks on a picture
// (marksText), or words you selected in a file or a reply (wordsText). Its agent reads the words as they are; the thread
// reads them back (dvQuote, marksQuote, wordsQuote) to draw the quote, so the two sides of each pair have to agree.
// test/said.ts checks they do.

/* ---------- lines of a diff ---------- */
// lines: [{ c: "+" | "-" | " ", o, n, text }], o and n its line numbers before and after (null where it has none).
export interface DiffLine {
  c: string;
  o: number | null;
  n: number | null;
  text: string;
}

// The lines, as their numbers say: the file's lines now, or, when they're all removed ones, where they were.
export function dvcWhere<L extends Pick<DiffLine, "o" | "n">>(lines: L[]): string {
  const span = (ns: number[]): string => (ns.length ? (Math.min(...ns) === Math.max(...ns) ? `line ${ns[0]}` : `lines ${Math.min(...ns)}–${Math.max(...ns)}`) : "");
  const now = lines.map((l) => l.n).filter(Number.isFinite);
  if (now.length) return span(now);
  const was = span(lines.map((l) => l.o).filter(Number.isFinite));
  return was ? `removed ${was}` : "";
}
export const DVC_MAX = 60; // lines quoted at most
// What goes to its agent: the file and lines (and the commit, for one of its commits), the lines as a diff, then what
// you wrote. The fence is longer than any run of backticks in the lines.
export function dvcText({ path, commit = "", lines }: { path: string; commit?: string; lines: DiffLine[] }, text: string): string {
  const where = dvcWhere(lines);
  const body = lines.slice(0, DVC_MAX).map((l) => `${l.c === "+" || l.c === "-" ? l.c : " "}${l.text}`).join("\n");
  const fence = "`".repeat(Math.max(3, ...[...body.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `On ${path}${where ? `, ${where}` : ""}${commit ? ` (commit ${commit})` : ""}:\n${fence}diff\n${body}\n${fence}\n${text}`;
}
const DVQ = /^On (.+?)(?:, ((?:removed )?lines? \d+(?:–\d+)?))?(?: \(commit ([0-9a-f]{4,40})\))?:\n(`{3,})diff\n([\s\S]*?)\n\4(?:\n|$)/;
// A message that starts with such a quote: { path, where, commit, lines (as written: sign, then the code), rest }.
export function dvQuote(text: unknown): { path: string; where: string; commit: string; lines: string[]; rest: string } | null {
  const m = DVQ.exec(String(text || ""));
  return m ? { path: m[1], where: m[2] || "", commit: m[3] || "", lines: m[5].split("\n"), rest: String(text).slice(m[0].length) } : null;
}

/* ---------- marks on a picture ---------- */
// pins: [{ x, y, text }], x and y 0–1 from its top left.
export interface Pin {
  x: number;
  y: number;
  text: string;
}

export const markSpot = (p: Pin): string => `${Math.round(p.x * 100)}% across, ${Math.round(p.y * 100)}% down`;
export const MARKS_HEAD = /^Comments on the picture /;
// What goes to its agent: the picture (`copy`: the name of the copy with the marks drawn on it, attached; without one,
// `url`, where the picture is), then each comment by its number and where it is. A comment's next lines are indented,
// so they stay its own.
export function marksText(name: string, pins: Pin[], { copy = "", url = "" }: { copy?: string; url?: string } = {}): string {
  const what = `“${name}”${copy ? ` (attached as ${copy}, with my numbered marks on it)` : `, ${url}`}`;
  return `Comments on the picture ${what}, each at a spot given as how far across and down the picture it is:\n${pins.map((p, i) => `${i + 1}. (${markSpot(p)}) ${p.text.trim().replace(/\n/g, "\n   ")}`).join("\n")}`;
}
// Such a message: { name, items: [{ n, text }] }, or null.
export function marksQuote(text: unknown): { name: string; items: { n: string; text: string }[] } | null {
  const [head, ...rest] = String(text || "").split("\n");
  const name = MARKS_HEAD.test(head) ? /^Comments on the picture “(.*?)”/.exec(head)?.[1] : null;
  if (name == null) return null;
  const items: { n: string; text: string }[] = [];
  for (const l of rest) {
    const m = /^(\d+)\. \(\d+% across, \d+% down\) ?(.*)$/.exec(l);
    if (m) items.push({ n: m[1], text: m[2] });
    else if (items.length && /^ {3}/.test(l)) items.at(-1).text += `\n${l.slice(3)}`;
    else return null;
  }
  return items.length ? { name, items } : null;
}

/* ---------- words you selected ---------- */
// A comment on words in a file or a reply: the words, what tells them from the same words elsewhere in it (`where`:
// "lines 12–14", or in “…what's around them…”), and what you said.
export interface OnWords {
  quote: string;
  where?: string;
  text: string;
}
// What some of them are on: a file, by its title and its path (or its name, when that isn't its title), or a reply, by
// when it was written and who wrote it (`by`; none, for the agent that gets this).
export interface WordsOn {
  file?: { title: string; at?: string };
  reply?: { at: string; by?: string };
  items: OnWords[];
}
const WORDS_TAIL = ", each under the words it's on:";
const FILE_HEAD = /^Comments on “(.+)”(?: \((.+)\))?, each under the words it's on:$/;
const REPLY_HEAD = /^Comments on (?:your|(.+)'s) reply \((.+)\), each under the words it's on:$/;
// What's left out of words too long to send whole.
export const WORDS_CUT = " […] ";
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const cutWords = (q: string, max: number) => (q.length <= max ? q : `${q.slice(0, Math.ceil(max * 0.7)).trimEnd()}${WORDS_CUT}${q.slice(-Math.floor(max * 0.3)).trimStart()}`);
// A comment's lines after its first number are indented, so they stay its own.
const under = (s: string) => s.replace(/\n/g, "\n   ");
// What goes to its agent: what the comments are on, then each by its number, its words quoted over what you said. `max`:
// how much of each one's words, at most.
export function wordsText(on: WordsOn[], max = 1500): string {
  let n = 0;
  return on
    .map(({ file, reply, items }) => {
      const what = file ? `“${oneLine(file.title)}”${file.at ? ` (${oneLine(file.at)})` : ""}` : `${reply.by ? `${oneLine(reply.by)}'s` : "your"} reply (${reply.at})`;
      const each = items.map((x) => {
        const quote = cutWords(x.quote, max).split("\n").filter((l) => l.trim()).map((l) => `> ${l.trimEnd()}`).join("\n");
        const text = x.text.trim();
        // What you said may start as a quote does: a blank line keeps it apart.
        return `${++n}. ${x.where ? `(${oneLine(x.where).replace(/\) >/g, ")")}) ` : ""}${under(quote)}\n   ${text.startsWith(">") ? "\n   " : ""}${under(text)}`;
      });
      return `Comments on ${what}${WORDS_TAIL}\n\n${each.join("\n\n")}`;
    })
    .join("\n\n");
}
const wordsHead = (l = ""): Omit<WordsOn, "items"> | null => {
  const f = FILE_HEAD.exec(l);
  if (f) return { file: { title: f[1], ...(f[2] ? { at: f[2] } : {}) } };
  const r = REPLY_HEAD.exec(l);
  return r ? { reply: { at: r[2], ...(r[1] ? { by: r[1] } : {}) } } : null;
};
// A message that starts with such comments: what they're on, and what you wrote after them (`rest`). Or null.
export function wordsQuote(text: unknown): { on: WordsOn[]; rest: string } | null {
  const lines = String(text || "").split("\n");
  const on: WordsOn[] = [];
  let at = 0;
  let n = 0;
  const blank = (i: number) => i < lines.length && !lines[i].trim();
  const mine = (i: number) => /^ {3}/.test(lines[i] || "") && !blank(i);
  let head = wordsHead(lines[0]);
  while (head && blank(at + 1)) {
    const items: OnWords[] = [];
    at += 2;
    for (;;) {
      const first = /^(\d+)\. (?:\((.+?)\) )?> ?(.*)$/.exec(lines[at] || "");
      if (!first || Number(first[1]) !== n + 1) break;
      let i = at + 1;
      const quote = [first[3]];
      for (; /^ {3}> ?/.test(lines[i] || ""); i++) quote.push(lines[i].replace(/^ {3}> ?/, ""));
      if (blank(i) && mine(i + 1)) i++;
      const said: string[] = [];
      for (; mine(i) || (said.length && blank(i) && mine(i + 1)); i++) said.push(lines[i].slice(3));
      if (!said.length) break;
      items.push({ quote: quote.join("\n"), ...(first[2] ? { where: first[2] } : {}), text: said.join("\n") });
      n++;
      at = i;
      if (blank(at) && /^\d+\. /.test(lines[at + 1] || "")) at++;
    }
    if (!items.length) return on.length ? { on, rest: lines.slice(at - 2).join("\n").trim() } : null;
    on.push({ ...head, items });
    head = blank(at) ? wordsHead(lines[at + 1]) : null;
    if (head) at++;
  }
  return on.length ? { on, rest: lines.slice(at).join("\n").trim() } : null;
}

// Any of them, in a line: what it's on, then what you said. Anything else as it is.
export function saidShort(text: string): string {
  const q = dvQuote(text);
  if (q) return `${q.path}${q.where ? `, ${q.where}` : ""}: ${q.rest.trim()}`;
  const w = wordsQuote(text);
  if (w) {
    const one = w.on.length === 1 && w.on[0].items.length === 1;
    let n = 0;
    return [...w.on.map((o) => `On ${o.file ? `“${o.file.title}”` : `${o.reply.by ? `${o.reply.by}'s` : "the"} reply`}: ${o.items.map((x) => `${one ? "" : `${++n}. `}${x.text}`).join(" ")}`), w.rest].filter(Boolean).join(" ");
  }
  const m = marksQuote(text);
  return m ? `On “${m.name}”: ${m.items.map((x) => `${x.n}. ${x.text}`).join(" ")}` : text;
}

// What Codex said of its usage limit, from a reply that's its machine's word of one ("Stopped: " and codexWhy's,
// plugin/shared/whynot.ts), which shows as an error to retry. Null for any other reply.
export const codexLimit = (reply: string | null | undefined): string | null => String(reply || "").trim().match(/^Stopped: Codex's plan on .+? is out of usage for now: (.+)$/s)?.[1] ?? null;
// And of its sign-in, the machine it isn't signed in on.
export const codexSignedOut = (reply: string | null | undefined): string | null => String(reply || "").trim().match(/^Stopped: Codex isn't signed in on (.+?), so it can't answer\./)?.[1] ?? null;
