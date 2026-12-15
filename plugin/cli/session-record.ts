// What a session's tools answered it, from its conversation's record (the JSONL file its app keeps), for what an agent
// reads with a connector of claude.ai's that agentbook can't ask itself: a doc (claude-doc.ts), a dashboard
// (claude-data.ts). Each call comes once, in order, with what it was asked: a record repeats some of them later on.

type Obj = Record<string, any>;
export interface Answered {
  name: string;
  input: Obj;
  // Its words as the record has them, and whole: an answer too big for the conversation was saved in a file beside it.
  parts: string[];
  texts: string[];
  at: string;
  failed: boolean;
}

// `open`: a file the record says an answer was saved in, as text, or null when it isn't one of this conversation's.
export function* answeredIn(record: string, open: (p: string) => string | null): Generator<Answered> {
  const calls = new Map<string, Obj>();
  const seen = new Set<string>();
  for (const line of String(record || "").split("\n")) {
    if (!line.includes("tool_use") && !line.includes("tool_result")) continue;
    let entry: Obj;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    for (const b of Array.isArray(entry?.message?.content) ? entry.message.content : []) {
      if (b?.type === "tool_use") calls.set(b.id, b);
      if (b?.type !== "tool_result" || seen.has(b.tool_use_id)) continue;
      seen.add(b.tool_use_id);
      const call = calls.get(b.tool_use_id);
      const parts: string[] = (Array.isArray(b.content) ? b.content : [{ type: "text", text: b.content }]).filter((x: Obj) => x?.type === "text" && typeof x.text === "string").map((x: Obj) => x.text);
      const texts = parts.flatMap((t) => {
        const at = /(?:output saved to|has been saved to):? (\/\S+)/i.exec(t)?.[1];
        if (!at) return [t];
        return savedTexts(open(at) ?? open(at.replace(/[.,;:)"']+$/, "")) ?? "");
      });
      yield { name: String(call?.name || ""), input: call?.input && typeof call.input === "object" ? call.input : {}, parts, texts, at: typeof entry.timestamp === "string" ? entry.timestamp : "", failed: b.is_error === true };
    }
  }
}
// A saved answer is its words, or the list of its parts as JSON.
function savedTexts(text: string): string[] {
  if (/^\s*\[\s*\{\s*"type"/.test(text)) {
    try {
      const list = JSON.parse(text);
      return list.filter((x: Obj) => x?.type === "text" && typeof x.text === "string").map((x: Obj) => x.text);
    } catch {}
  }
  return [text];
}
// What claude.ai's artifact tools wrap in a tag of their own ("<untrusted-document-1a2b>…</…>"), without it; null when
// nothing is.
export function untagged(texts: string[]): string | null {
  for (const t of texts) {
    const m = /<(untrusted-document-[0-9a-f]{6,})>\n?([\s\S]*?)<\/\1>/.exec(t);
    if (m) return m[2];
  }
  return null;
}
// The last part of a link, or of an id: how an artifact is named in one.
export const lastPart = (url: unknown): string => String(url || "").split(/[?#]/)[0].split("/").pop() || "";
