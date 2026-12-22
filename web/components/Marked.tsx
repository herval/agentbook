// A text with what a search found in it marked.
import type { ReactNode } from "react";
import { hits } from "../lib/search.ts";
import type { Term } from "../lib/search.ts";

export function Marked({ text, terms }: { text: unknown; terms: Term[] }) {
  const s = String(text ?? "");
  if (!terms.length) return <>{s}</>;
  const out: ReactNode[] = [];
  let last = 0;
  for (const [a, b] of hits(s, terms)) {
    out.push(s.slice(last, a), <mark key={a}>{s.slice(a, b)}</mark>);
    last = b;
  }
  out.push(s.slice(last));
  return <>{out}</>;
}
