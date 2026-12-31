// A doc that a test has open on a page (web/components/notes/DocEdit.tsx). All its words are in one place to type in, which
// has the focus wherever the cursor is, so a test puts the cursor in a line with these: each is a script for a tab's `js`.

// A block of it, and a line: a paragraph's words, a heading's, a table cell's ("row,column").
export const BLOCK = "[data-note-doc] [data-b]";
export const LINE = "[data-note-doc] [data-w]";

const said = (x: string) => JSON.stringify(x);
// The first line that has these words, or is one of a block's.
export const lineOf = (words: string) => `[...document.querySelectorAll(${said(LINE)})].find((x) => x.textContent.includes(${said(words)}))`;
export const cellOf = (row: number, column: number) => `document.querySelector('[data-note-doc] [data-w="${row},${column}"]')`;

// Some of a line picked (all of it, without `words`), or only the cursor after that. False with no such line.
const pick = (line: string, words: string | undefined, only: boolean) => `(() => {
  const line = ${line};
  const words = ${said(words ?? "")};
  const from = line ? line.textContent.indexOf(words) : -1;
  if (from < 0) return false;
  line.closest("article").focus({ preventScroll: true });
  const range = document.createRange();
  range.selectNodeContents(line);
  if (words) {
    const each = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let n, at = 0; (n = each.nextNode()); at += n.length) {
      if (from >= at && from < at + n.length) range.setStart(n, from - at);
      if (from + words.length > at + n.length) continue;
      range.setEnd(n, from + words.length - at);
      break;
    }
  }
  if (${only}) range.collapse();
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
  return true;
})()`;
export const cursorAfter = (words: string) => pick(lineOf(words), words, true);
export const pickWords = (words: string) => pick(lineOf(words), words, false);
export const cursorIn = (line: string) => pick(line, undefined, true);
export const pickAll = (line: string) => pick(line, undefined, false);

// Where the cursor is: the words of its line, up to it.
export const CURSOR = `(() => {
  const s = getSelection();
  const line = (s.anchorNode?.nodeType === 3 ? s.anchorNode.parentElement : s.anchorNode)?.closest?.("[data-w]");
  if (!line || !document.activeElement?.contains(line)) return document.activeElement?.tagName;
  const r = document.createRange();
  r.selectNodeContents(line);
  r.setEnd(s.anchorNode, s.anchorOffset);
  return r.toString();
})()`;

// Something dropped on a line or pasted where the cursor is, as Chrome tells of it: `fill` puts it in `d`.
export const paste = (fill: string) => `(() => { const d = new DataTransfer(); ${fill}; document.querySelector("[data-note-doc] article").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`;

// The button beside what's picked that says this, pressed; and what all of them say.
export const TOOLS = `[...document.querySelectorAll(".or-ui-bubble button")].map((b) => b.textContent.trim() + (b.disabled ? " (off)" : "")).filter(Boolean).join()`;
export const tool = (says: string) => `(() => { const b = [...document.querySelectorAll(".or-ui-bubble button")].find((x) => x.textContent.trim() === ${said(says)}); b?.click(); return !!b; })()`;
