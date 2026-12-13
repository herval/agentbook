// ab_shape: what prose says badly, drawn on the reply that ends the turn, by kind: how something works step by step
// (flow), what happens in each case (cases), a whole in its parts (parts), words that changed (wording), and a
// recording with the moments to check (clip), whose file goes up to the thread first, as ab_file's does.

import path from "node:path";
import { err, parentsOnly, text, tool } from "./tool.ts";
import type { Call, Ctx } from "./tool.ts";
import { localDisk, pathOn } from "./disk.ts";
import { ACT } from "./verdict.ts";
import { BLOB_MAX, mbOf } from "../../shared/blob-size.ts";
import { clipKind, FLOW_STATES, LIMITS, SHAPE_KINDS, TONES } from "../../shared/shapes.ts";
import { secretFileRefusal } from "../redact.ts";

const REMOTE_MAX = 50 * 1024 * 1024;

// A recording on the agent's machine, sent up to its thread (not as a message of its own): its address there.
async function sendUp(file: string, call: Call, { disk, where }: Pick<Ctx, "disk" | "where">): Promise<{ url?: string; name?: string; error?: string }> {
  if (/^https:\/\//i.test(file)) return { url: file };
  const p = pathOn(disk, where, file);
  if (!clipKind(p)) return { error: "a clip's file must be a recording: MP3, WAV, M4A, AAC, OGG, Opus or FLAC; MP4, MOV or WebM" };
  const st = await disk.stat(p);
  if (!st) return { error: `No file at ${p}` };
  const secret = secretFileRefusal(p);
  if (secret) return { error: secret };
  const here = disk === localDisk;
  const max = here ? BLOB_MAX : REMOTE_MAX;
  if (st.size > max) return { error: `That file is over ${mbOf(max)}.` };
  const what = here ? { path: p } : { content_base64: (await disk.read(p)).toString("base64") };
  const r = await call("POST", "/files", { name: path.basename(p), embedded: true, ...what }, { timeout: here ? 600000 : 60000 });
  return r?.url ? { url: r.url, name: path.basename(p) } : { error: r?.error || "It didn't go up." };
}

export default tool({
  name: "ab_shape",
  description:
    "What prose says badly, on the reply that ends your turn, by kind. flow: how something works, as numbered steps down the page, each with who does it, the one that matters lit (not ab_diagram, for a sequence). cases: what happens in each case, the bad ones red, with what to type to change it. parts: one whole split into its parts (disk, money, time, credits), as a bar. wording: words you changed (a title, a caption, a prompt, the page's copy), old over new, why, and the way back. clip: a recording you made or found, with the moments to check; a tap plays from just before each. Calling it again with a kind replaces that kind's.",
  inputSchema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: SHAPE_KINDS },
      title: { type: "string", description: 'What it shows: "How a command gets a key", "The project folder". parts needs one.' },
      steps: {
        type: "array",
        maxItems: LIMITS.flow,
        description: "flow: its steps, in order.",
        items: { type: "object", properties: { who: { type: "string", description: '"Your hub", "You".' }, text: { type: "string" }, state: { type: "string", enum: FLOW_STATES, description: "on: the one that matters; done; if: only in some cases, note says which." }, note: { type: "string" } }, required: ["text"] },
      },
      cases: {
        type: "array",
        maxItems: LIMITS.cases,
        description: "cases: each case and what happens.",
        items: { type: "object", properties: { when: { type: "string", description: '"On both, size or time differ".' }, then: { type: "string", description: '"Overwritten by your copy. No backup."' }, tone: { type: "string", enum: TONES } }, required: ["when", "then"] },
      },
      fixes: { type: "array", maxItems: LIMITS.fixes, description: "cases: what to type to change it.", items: { type: "object", properties: { label: { type: "string", description: '"Keep newer files on tower".' }, copy: { type: "string", description: '"-u".' } }, required: ["label", "copy"] } },
      parts: {
        type: "array",
        maxItems: LIMITS.parts,
        description: "parts: the parts, biggest first, in one unit.",
        items: { type: "object", properties: { label: { type: "string" }, value: { type: "number" }, note: { type: "string", description: "Where it is, or what it's for." } }, required: ["label", "value"] },
      },
      unit: { type: "string", description: 'parts: "GB", "$", "min", "credits".' },
      items: {
        type: "array",
        maxItems: LIMITS.words,
        description: "wording: what changed, each the words before (none when they're new) and after.",
        items: { type: "object", properties: { label: { type: "string", description: '"Title", "Cover".' }, from: { type: "string" }, to: { type: "string" } }, required: ["to"] },
      },
      why: { type: "string", description: "wording: why it changed, in a sentence." },
      back: { ...ACT, description: 'wording: the button that puts it back, "Switch the cover back".' },
      file: { type: "string", description: "clip: the recording, a path on this machine or an https address: audio (MP3, WAV, M4A…) or video (MP4, MOV, WebM)." },
      cues: {
        type: "array",
        maxItems: LIMITS.cues,
        description: "clip: the moments to check.",
        items: { type: "object", properties: { at: { type: "number", description: "Seconds from its start." }, text: { type: "string", description: '"Listen: \\"the daily orders\\" may run into the next line".' } }, required: ["at", "text"] },
      },
    },
    required: ["kind"],
  },
  async run(args, { call, who, disk, where }) {
    if (who.sub) return text(parentsOnly("the reply that ends a turn, where this shows,"));
    const t = args.title;
    let part: object;
    if (args.kind === "flow") part = { flow: { title: t, steps: args.steps } };
    else if (args.kind === "cases") part = { cases: { title: t, cases: args.cases, fixes: args.fixes } };
    else if (args.kind === "parts") part = { parts: { title: t, unit: args.unit, parts: args.parts } };
    else if (args.kind === "wording") part = { wording: { title: t, items: args.items, why: args.why, back: args.back } };
    else if (args.kind === "clip") {
      if (!args.file || !Array.isArray(args.cues) || !args.cues.length) return err("a clip needs its file and its cues: [{ at, text }], at in seconds");
      const up = await sendUp(String(args.file), call, { disk, where });
      if (up.error) return err(up.error);
      part = { clip: { file: up.url, name: up.name, title: t, cues: args.cues } };
    } else return err(`kind must be one of ${SHAPE_KINDS.join(", ")}`);
    const r = await call("POST", "/shape", part);
    return text(r?.notes?.length ? `It shows on the reply that ends your turn. ${r.notes.join(" ")}` : "It shows on the reply that ends your turn.");
  },
});
