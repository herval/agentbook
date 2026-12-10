import path from "node:path";
import { tool, text, err, served } from "./tool.ts";
import { localDisk, pathOn } from "./disk.ts";
import { secretFileRefusal } from "../redact.ts";
import type { ApiListed } from "../../shared/apis.ts";

// A file's type by its name, for an API that reads it.
const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", mp3: "audio/mpeg", mpga: "audio/mpeg", mpeg: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/opus", flac: "audio/flac", aac: "audio/aac", webm: "video/webm", mp4: "video/mp4", mov: "video/quicktime", pdf: "application/pdf", txt: "text/plain", md: "text/markdown", csv: "text/csv", html: "text/html" };
const typeOf = (p: string) => TYPES[path.extname(p).slice(1).toLowerCase()] || "application/octet-stream";
const FILE_MAX = 50 * 1024 * 1024;
const money = (usd: number) => (usd == null ? "" : usd >= 0.01 ? `$${usd.toFixed(2)}` : usd > 0 ? `$${usd.toFixed(4)}` : "$0");
const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

type Saved = { name: string; size: number; path: string | null; url: string };
// What a call (or a finished job) gave back, in words: its text or JSON, the files it saved and where, and its cost.
function replyText(r: { api: string; model?: string; text?: string; json?: unknown; saved?: Saved[]; usd?: number; ms?: number; spent_today?: number; day_limit?: number; notes?: string[] }) {
  const lines: string[] = [];
  for (const f of r.saved || []) lines.push(f.path ? `Saved ${f.name} (${kb(f.size)}) at ${f.path}. It shows on your thread.` : `Made ${f.name} (${kb(f.size)}): it's on your thread (${f.url}); this agent's files aren't on agentbook's machine, so it isn't saved in your folder.`);
  if (r.json !== undefined) lines.push(JSON.stringify(r.json, null, 1));
  if (r.text != null && r.text !== "") lines.push(r.text);
  for (const n of r.notes || []) lines.push(n);
  const cost = [r.model, r.usd != null ? money(r.usd) : null, r.ms != null ? `${(r.ms / 1000).toFixed(1)} s` : null, r.spent_today != null && r.day_limit != null ? `${money(r.spent_today)} of ${money(r.day_limit)} today` : null].filter(Boolean).join(", ");
  if (cost) lines.push(`(${r.api}: ${cost})`);
  return lines.join("\n\n");
}

export default tool({
  name: "ab_api",
  description: `Call the APIs the person switched on in their API connectors on agentbook (OpenAI, Gemini, Jev): images, speech, transcription, embeddings, video, text, moderation, and decisions answered with probabilities. agentbook makes each call on its server with their key: you never see it, and never ask for it.
- action "list": the APIs you can call, each as "<connector>.<api>" with what it takes (a JSON Schema), its model, its price, and whether it asks the person first.
- action "call": api, input (fields that take files take paths), and optionally model and save_to. Files it makes are saved in your folder (save_to, else .agentbook/api/) and shown on your thread. One that's set to Ask first puts the call on the person's Needs you: once they say yes (the answer starts your next turn), call again with the same api and input and approved: the question's id. A long one (video) answers with a job, and its file comes to your thread when it's done.
- action "job": how a long call is doing, by its id.
Each call costs the person money, against a day limit: make the calls the work needs, not more.`,
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["list", "call", "job"] },
      api: { type: "string", description: "call: '<connector>.<api>', from list, e.g. 'openai.image'." },
      input: { type: "object", description: "call: what the API takes, as list shows. Fields that take files take paths, absolute or relative to your working folder." },
      model: { type: "string", description: "call: a model other than the connector's own for this API." },
      save_to: { type: "string", description: "call: where to save what it makes, relative to your working folder (a file, or a folder ending in /). Default: .agentbook/api/." },
      approved: { type: "string", description: "call: the id of the question ab_api asked, once the person said yes." },
      job: { type: "string", description: "job: its id." },
    },
    required: ["action"],
  },
  brief: {
    session: "ab_api: call the APIs the person switched on in their API connectors (OpenAI, Gemini, Jev): images, speech, transcription, embeddings, video, text, decisions with probabilities. action list first; never ask for their keys.",
    driven: "ab_api: call the APIs the person switched on in their API connectors (OpenAI, Gemini, Jev): images, speech, transcription, embeddings, video, text, decisions with probabilities. action list first; never ask for their keys.",
  },
  async run(args, { call, disk, where }) {
    const action = args.action || "list";
    const here = disk === localDisk;
    if (action === "list") {
      const listed = await call("GET", "/apis");
      const apis: ApiListed[] = listed.apis || [];
      const off: string[] = listed.off || [];
      if (!apis.length) return text(served(listed, `No APIs are switched on for you${off.length ? ` (${off.join("; ")})` : ""}. The person connects OpenAI, Gemini or Jev on agentbook's Connectors page and switches on the APIs agents may use: ask them to, with ab_ask, if the work needs one.`));
      return text(
        served(
          listed,
          apis
            .map((a) => `- ${a.api}: ${a.name}, ${a.connector}. ${a.about} Gives ${a.gives}. Model ${a.model}${a.models?.length ? ` (or ${a.models.slice(0, 12).join(", ")}${a.models.length > 12 ? ", …" : ""})` : ""}. ${a.price}.${a.switch === "ask" ? " Asks the person first." : ""}${a.long ? " Long: answers with a job." : ""}${a.files?.length ? ` Takes files (paths) in: ${a.files.join(", ")}.` : ""}\n  input: ${JSON.stringify(a.input)}`)
            .join("\n"),
        ),
      );
    }
    if (action === "job") {
      if (!args.job) return err("Say which job: its id, as call gave it.");
      const r = await call("POST", "/apis/job", { job: String(args.job), wait: 30, dir: where, here }, { timeout: 60000 });
      const j = r.job;
      if (j.state === "running") return text(served(r, `Job ${j.id} (${j.api}) is still running${j.progress != null ? `, ${Math.round(j.progress)}% along` : ""}, since ${j.started}. Its file comes to your thread when it's done; you can end your turn.`));
      if (j.state === "failed") return text(served(r, `Job ${j.id} (${j.api}) failed: ${j.error}`));
      return text(served(r, replyText({ ...(j.reply || {}), api: j.api, saved: r.saved })));
    }
    if (action !== "call") return err('action is "list", "call" or "job".');
    if (!args.api) return err("Say which API: '<connector>.<api>', from action list.");
    const input = args.input && typeof args.input === "object" ? { ...(args.input as Record<string, unknown>) } : {};
    // Its fields that take files: read here, where the agent's files are, and sent as bytes.
    const listed = await call("GET", "/apis");
    const spec = ((listed.apis || []) as ApiListed[]).find((a) => a.api === args.api);
    const files: Record<string, { name: string; type: string; data: string }[]> = {};
    for (const field of spec?.files || []) {
      const v = input[field];
      if (v == null || v === "") continue;
      const paths = (Array.isArray(v) ? v : [v]).map(String).slice(0, 16);
      files[field] = [];
      for (const p0 of paths) {
        const p = pathOn(disk, where, p0);
        const secret = secretFileRefusal(p);
        if (secret) return err(secret);
        const st = await disk.stat(p);
        if (!st) return err(`No file at ${p} (for ${field}).`);
        if (st.size > FILE_MAX) return err(`${p} is over 50 MB.`);
        files[field].push({ name: path.basename(p), type: typeOf(p), data: (await disk.read(p)).toString("base64") });
      }
      input[field] = Array.isArray(v) ? paths.map((p) => path.basename(p)) : path.basename(paths[0]);
    }
    const r = await call("POST", "/apis/call", { api: String(spec?.api || args.api), input, files, ...(args.model ? { model: String(args.model) } : {}), ...(args.save_to ? { save_to: String(args.save_to) } : {}), ...(args.approved ? { approved: String(args.approved) } : {}), dir: where, here }, { timeout: 300000 });
    if (r.asked) return text(served(r, `${r.asked.title} It's on the person's Needs you (question ${r.asked.question}, about ${money(r.asked.usd)}). Don't make the call another way. End your turn, or do what doesn't need it: their answer starts your next turn. If it's yes, call again with the same api and input and approved: "${r.asked.question}".`));
    if (r.job && r.job.state === "running") return text(served(r, `Started job ${r.job.id} (${r.api}${r.usd != null ? `, about ${money(r.usd)}` : ""}). It takes minutes: its file comes to your thread when it's done, which starts a turn of yours if you've ended. action "job" says how it's doing.`));
    if (r.job) return text(served(r, r.job.state === "failed" ? `${r.api} failed: ${r.job.error}` : replyText({ ...(r.job.reply || {}), api: r.api, usd: r.usd, saved: r.saved })));
    return text(served(r, replyText(r)));
  },
});
