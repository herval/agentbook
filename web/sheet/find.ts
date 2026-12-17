// Find: the rows out of view aren't in the page, so the browser's own find doesn't see them. Words typed here go from one
// cell that has them to the next.

interface Finds {
  // The words of each line's cells.
  lines(): string[][];
  go(line: number, x: number): void;
  at(): { line: number; x: number };
  done(): void;
}
const GLASS = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>';
const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export class Finder {
  #box: HTMLElement;
  #input: HTMLInputElement;
  #said: HTMLElement;
  #does: Finds;
  #hits: [number, number][] = [];
  constructor(into: HTMLElement, does: Finds) {
    this.#does = does;
    this.#box = document.createElement("div");
    this.#box.id = "find";
    this.#box.innerHTML = `<button type="button" aria-label="Find" title="Find">${GLASS}</button><input type="search" placeholder="Find" aria-label="Find" hidden><span role="status"></span>`;
    into.append(this.#box);
    this.#input = this.#box.querySelector("input")!;
    this.#said = this.#box.querySelector("span")!;
    this.#box.querySelector("button")!.onclick = () => (this.#input.hidden ? this.open() : this.close());
    this.#input.oninput = () => this.#look(0);
    this.#input.onkeydown = (e) => {
      if (e.key === "Enter") this.#look(e.shiftKey ? -1 : 1);
      else if (e.key === "Escape") this.close();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
  }
  open(): void {
    this.#input.hidden = false;
    this.#box.classList.add("is-open");
    this.#input.focus();
    this.#input.select();
  }
  close(): void {
    this.#input.hidden = true;
    this.#said.textContent = "";
    this.#box.classList.remove("is-open");
    this.#does.done();
  }
  // `by` 0: the first from where you are; 1 or -1: the next, or the one before.
  #look(by: 0 | 1 | -1): void {
    const q = plain(this.#input.value.trim());
    if (!q) return void (this.#said.textContent = "");
    this.#hits = this.#does.lines().flatMap((cells, i) => cells.flatMap((s, x): [number, number][] => (s && plain(s).includes(q) ? [[i, x]] : [])));
    const n = this.#hits.length;
    if (!n) return void (this.#said.textContent = "None");
    const { line, x } = this.#does.at();
    const after = (h: [number, number]) => h[0] > line || (h[0] === line && (by > 0 ? h[1] > x : h[1] >= x));
    const before = (h: [number, number]) => h[0] < line || (h[0] === line && h[1] < x);
    const found = by < 0 ? this.#hits.findLastIndex(before) : this.#hits.findIndex(after);
    const i = found < 0 ? (by < 0 ? n - 1 : 0) : found;
    this.#does.go(...this.#hits[i]);
    this.#said.textContent = `${i + 1} of ${n}`;
  }
}
