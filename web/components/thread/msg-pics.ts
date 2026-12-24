// A thread's pictures show on the messages they came with, not over its conversation. Those its agent sends on their
// own (ab_file, one picture a call) go in its reply: the next thing it says, with nothing from anyone else between.
// Until it says it, they wait in a message of their own, one for all of them. Yours stay on the message you sent them
// with, or, sent alone one after another, share one.
import { isPicture } from "../../../plugin/shared/life.ts";
import type { FileRecord, Message, Thread, ThreadDetail } from "../../lib/types.ts";

export type KnownFile = Pick<FileRecord, "id" | "name"> & Partial<Omit<FileRecord, "id" | "name">>;

// What's loaded of a thread's files, by id: all of them on its page and in its tab (its `files`, or `page`), its latest
// files and pictures on a card.
export function knownFiles(s: Thread | ThreadDetail, page?: KnownFile[] | null): Map<string, KnownFile> {
  const t = s as Thread;
  const out = new Map<string, KnownFile>();
  const list = (v: unknown): KnownFile[] => (Array.isArray(v) ? v : []);
  // A card's thread, and a row, has `files` as a count, not a list: only a list is files.
  for (const f of [...list(page), ...list(t.files), ...list(t.last_files), ...list(t.last_pictures)]) if (f?.id && !out.has(f.id)) out.set(f.id, f);
  return out;
}

// The files the message that started a thread came with. Its runtime has that message from its agent's own
// transcript, which names them at its end (Attached files:, each by where it's kept here) but doesn't carry them:
// those of the thread's own it names, by that.
export function namedFiles(m: Message, known: Map<string, KnownFile>): Message["files"] {
  if (m.files?.length || m.from !== "human") return m.files || [];
  const block = String(m.text || "").split("\n\nAttached files:\n")[1];
  if (!block) return [];
  const all = [...known.values()];
  const out: Message["files"] = [];
  for (const line of block.split("\n\n")[0].split("\n")) {
    const stored = line.startsWith("- ") ? line.split(/[\\/]/).pop() : "";
    const f = stored && all.find((x) => x.stored === stored);
    if (f && !out.some((x) => x.id === f.id)) out.push({ id: f.id, name: f.name, size: f.size ?? 0 });
  }
  return out;
}

// A message's pictures, when it's pictures and nothing else; else null.
function picsOf(m: Message, known: Map<string, KnownFile>): Message["files"] | null {
  if (m.text || m.queued || m.failed || m.shape) return null;
  if (m.file_id) {
    const f = known.get(m.file_id);
    return f && isPicture(f) && !f.draft ? [{ id: f.id, name: f.name, size: f.size ?? 0 }] : null;
  }
  return m.files?.length && m.files.every(isPicture) ? m.files : null;
}

// Who said it: you (or whoever sent it), its agent, or a guest's.
const senderOf = (m: Message) => {
  const g = m as Message & { guest?: string | null; agent?: string | null };
  return `${m.from}|${m.user || ""}|${g.guest || ""}|${g.agent || ""}`;
};
// A message of its agent's its pictures can go in: words, not a command's output, a file or one that didn't go.
const takesPics = (m: Message) => m.from !== "human" && !!m.text && !m.file_id && !m.command && !m.queued && !m.failed && m.via !== "side";

export function foldPics(msgs: Message[], known: Map<string, KnownFile>): Message[] {
  const out: Message[] = [];
  let held: Message | null = null;
  for (const m of msgs) {
    const pics = picsOf(m, known);
    if (pics && held && senderOf(held) === senderOf(m)) {
      held = { ...held, files: [...held.files, ...pics] };
      continue;
    }
    if (held && held.from !== "human" && senderOf(held) === senderOf(m) && takesPics(m)) {
      out.push({ ...m, files: [...(m.files || []), ...held.files] });
      held = null;
      continue;
    }
    if (held) out.push(held);
    held = pics ? { ...m, file_id: null, files: pics } : null;
    if (!pics) out.push(m);
  }
  if (held) out.push(held);
  return out;
}
