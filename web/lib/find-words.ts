// What find on this page (lib/find.ts) takes words for: no case, no accents, and any space a space. Apart from the page, for
// Node to check too (test/find-ui.ts).

const MARKS = /[\u0300-\u036f]/g;
// One letter for one, so a place in what this gives is the same place in the text.
export function fold(s: string): string {
  if (/^[\0-\x7f]*$/.test(s)) return s.toLowerCase();
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i].normalize("NFD").replace(MARKS, "").toLowerCase();
    out += c.length === 1 ? c : s[i];
  }
  return out;
}
// What matches the words typed, or null for none typed.
export function finder(typed: string): RegExp | null {
  const words = fold(typed).trim().split(/\s+/).filter(Boolean);
  return words.length ? new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "g") : null;
}
