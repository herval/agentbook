// CSV: a file's lines, each cut into its cells as text, and the same put together.

// What separates its cells, when nobody says: what its first line has most of.
export function separatorOf(text: string): string {
  const head = text.slice(0, (text.search(/[\r\n]/) + 1 || text.length + 1) - 1);
  return [",", ";", "\t"].map((s) => [s, head.split(s).length] as const).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}
// Every line but the blank ones at its end. A cell in quotation marks may hold the separator, a line's end and "" for ".
export function cellsIn(text: string, by = ""): string[][] {
  const t = text.replace(/^\ufeff/, "");
  const sep = by || separatorOf(t);
  const lines: string[][] = [];
  let line: string[] = [];
  let cell = "";
  let quoted = false;
  let begun = false; // whether the cell's begun, so a " in its middle is a "
  const ends = () => {
    line.push(cell);
    cell = "";
    begun = false;
  };
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (t[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && !begun) quoted = begun = true;
    else if (c === sep) ends();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      ends();
      lines.push(line);
      line = [];
    } else {
      cell += c;
      begun = true;
    }
  }
  if (cell || begun || line.length) {
    ends();
    lines.push(line);
  }
  while (lines.length && lines.at(-1)!.every((s) => !s)) lines.pop();
  return lines;
}
export const csvText = (rows: string[][], sep = ","): string => rows.map((r) => `${r.map((s) => (s.includes(sep) || /["\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)).join(sep)}\r\n`).join("");
