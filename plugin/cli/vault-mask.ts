// A Vault key's value, kept out of what an agent sees and what goes up (design/vault.md, "What stops an agent printing
// a key"): each value, and the forms a command prints one in, replaced with its name's mark, [redacted: NAME].
//
// The forms: the value as it is; base64 and base64url, at each of the three places a value can start in a longer
// encoding (so `Authorization: Basic` of user:key is caught, which encodes the key after the user's name); URL-encoded;
// and JSON-escaped. Values shorter than MASK_MIN aren't masked: they'd eat ordinary words.
//
// A command's output is bytes, matched as bytes (latin1 strings, one character a byte), so what isn't text (a picture
// on stdout) goes through as it was. A value split across two writes is still caught: what ends a write and could
// be the start of a value is held back until the next one shows whether it is.

import { MASK_MIN, markOf } from "../shared/vault.ts";

// The forms of a value, as text, longest first.
export function formsOf(value: string): string[] {
  if (typeof value !== "string" || value.length < MASK_MIN) return [];
  const out = new Set<string>([value]);
  const bytes = Buffer.from(value, "utf8");
  for (let s = 0; s < 3; s++) {
    const enc = Buffer.concat([Buffer.alloc(s), bytes]).toString("base64");
    // The characters made only of the value's bits: past the ones the s bytes before it touch, and short of the last
    // one, which bytes after it would change.
    const core = enc.slice(Math.ceil((4 * s) / 3), Math.floor((8 * (s + bytes.length)) / 6));
    if (core.length >= MASK_MIN) {
      out.add(core);
      out.add(core.replace(/\+/g, "-").replace(/\//g, "_"));
    }
  }
  out.add(encodeURIComponent(value));
  out.add(JSON.stringify(value).slice(1, -1));
  return [...out].filter((f) => f.length >= MASK_MIN).sort((a, b) => b.length - a.length);
}

// What a masker matches: each form, and what stands for it.
export interface Form {
  form: string;
  mark: string;
}
// Every form of each key's value: { NAME: value } -> forms, longest first. `bytes`: as latin1 strings of their UTF-8
// bytes, for matching what a command printed.
export function formsFor(keys: Record<string, string> | Iterable<[string, string]>, { bytes = false } = {}): Form[] {
  const out: Form[] = [];
  const seen = new Set<string>();
  for (const [name, value] of Symbol.iterator in Object(keys) ? (keys as Iterable<[string, string]>) : Object.entries(keys)) {
    for (const f of formsOf(value)) {
      const form = bytes ? Buffer.from(f, "utf8").toString("latin1") : f;
      if (seen.has(form)) continue;
      seen.add(form);
      out.push({ form, mark: markOf(name) });
    }
  }
  return out.sort((a, b) => b.form.length - a.form.length);
}

// A text with every form in it replaced. `lines`: a form across lines leaves a mark on each, so the text keeps its
// lines (a diff's).
export function maskText(s: string, forms: Form[], { lines = false } = {}): string {
  if (!forms.length || typeof s !== "string" || s.length < MASK_MIN) return s;
  let out = s;
  for (const { form, mark } of forms) {
    if (!out.includes(form)) continue;
    out = out.split(form).join(lines && form.includes("\n") ? form.split("\n").map(() => mark).join("\n") : mark);
  }
  return out;
}

// How much of the end of `s` could be the start of a form: the length to hold back.
function heldBack(s: string, forms: Form[]): number {
  let hold = 0;
  for (const { form } of forms) {
    const first = form[0];
    // A start no further back than the form is long, less one: a whole one would have been replaced.
    for (let i = s.indexOf(first, Math.max(0, s.length - form.length + 1)); i >= 0 && i < s.length; i = s.indexOf(first, i + 1)) {
      const n = s.length - i;
      if (n > hold && form.startsWith(s.slice(i))) {
        hold = n;
        break;
      }
    }
  }
  return hold;
}

// One stream's masker: push each chunk as it comes, end when the stream does. What it gives back is what's safe to
// write.
export class Masker {
  #forms: Form[];
  #held = "";
  constructor(forms: Form[]) {
    this.#forms = forms;
  }
  push(chunk: Buffer | string): Buffer {
    if (!this.#forms.length) return Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "latin1");
    const s = maskText(this.#held + (Buffer.isBuffer(chunk) ? chunk.toString("latin1") : chunk), this.#forms);
    const hold = heldBack(s, this.#forms);
    this.#held = s.slice(s.length - hold);
    return Buffer.from(s.slice(0, s.length - hold), "latin1");
  }
  // What was held back, at the end: a long start of a value is a mark of its own (it's half a key); a short one, as it
  // was.
  end(): Buffer {
    const s = this.#held;
    this.#held = "";
    if (s.length < MASK_MIN) return Buffer.from(s, "latin1");
    const f = this.#forms.find((x) => x.form.startsWith(s));
    return Buffer.from(f ? f.mark : s, "latin1");
  }
}
