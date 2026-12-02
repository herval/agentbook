// A thread's pictures show on the messages they came with, not over its conversation: one you attached on yours, one
// its agent sent (ab_file, one picture a call) on a message of its own. Pictures sent one after another, alone, by the
// same sender share one message, so a run of screenshots reads as one bubble, not one each.
import { isPicture } from "../../../plugin/shared/life.ts";
import type { FileRecord, Message, Thread, ThreadDetail } from "../../lib/types.ts";

export type KnownFile = Pick<FileRecord, "id" | "name"> & Partial<Omit<FileRecord, "id" | "name">>;

// What's loaded of a thread's files, by id: all of them on its page (`page`), its latest files and pictures on a card.
export function knownFiles(s: Thread | ThreadDetail, page?: KnownFile[] | null): Map<string, KnownFile> {
  const t = s as Thread;
  const out = new Map<string, KnownFile>();
  for (const f of [...(page || []), ...(t.last_files || []), ...(t.last_pictures || [])]) if (f?.id && !out.has(f.id)) out.set(f.id, f);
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

// `m` joined to `prev` when both are pictures alone from the same sender: the first's message, with all of them as its
// files. Null when they stay apart.
export function joinPic(prev: Message, m: Message, known: Map<string, KnownFile>): Message | null {
  if (prev.from !== m.from || prev.user !== m.user) return null;
  const a = picsOf(prev, known);
  const b = a && picsOf(m, known);
  return b ? { ...prev, file_id: null, files: [...a, ...b] } : null;
}

export const joinPics = (msgs: Message[], known: Map<string, KnownFile>): Message[] =>
  msgs.reduce<Message[]>((out, m) => {
    const joined = out.length ? joinPic(out[out.length - 1], m, known) : null;
    if (joined) out[out.length - 1] = joined;
    else out.push(m);
    return out;
  }, []);
