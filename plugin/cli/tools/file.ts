import path from "node:path";
import { tool, text, err } from "./tool.ts";
import { localDisk, pathOn } from "./disk.ts";
import { BLOB_MAX, mbOf } from "../../shared/blob-size.ts";
import { secretFileRefusal } from "../redact.ts";

const REMOTE_MAX = 50 * 1024 * 1024;

export default tool({
  name: "ab_file",
  description: "Hand the person a file you made (report, export, screenshot, diff). It shows on your thread, ready to download. An HTML file opens there as a page with no network: put its scripts, styles, fonts and pictures in the file.",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string", description: "Path to a local file, absolute or relative to your working folder. Up to 2 GB (50 MB from a sandbox)." }, title: { type: "string" }, draft: { type: "boolean", description: "Mark it as a draft that still needs their eyes." } },
    required: ["path"],
  },
  brief: {
    session: "ab_file to hand over deliverables. ab_move for steps only the person can do now (type a code, click what only they can), on your reply with a Done button. ab_todo only for things they must do outside agentbook later (review a PR, sign something); it stays on your thread for you to tick off, unless it outlives the thread (later: true puts it on their Tasks). A call you made yourself goes on ab_verdict's calls, with the other way as a button. A go-ahead or a decision you can't go on without is ab_ask.",
    driven: "ab_file to hand over deliverables. ab_move for steps only the person can do now, on your reply with a Done button. ab_todo only for things they must do outside agentbook later; it stays on your thread for you to tick off, unless it outlives the thread (later: true puts it on their Tasks). A call you made yourself goes on ab_verdict's calls. A go-ahead or a decision you can't go on without is ab_ask.",
  },
  async run(args, { call, disk, where }) {
    const p = pathOn(disk, where, args.path);
    const st = await disk.stat(p);
    if (!st) return err(`No file at ${p}`);
    const secret = secretFileRefusal(p);
    if (secret) return err(secret);
    // On this machine, it goes by its path, and agentbook copies it a piece at a time (a video of a gigabyte or two).
    // Elsewhere (a sandbox, a gateway's machine), its bytes come here whole.
    const here = disk === localDisk;
    const max = here ? BLOB_MAX : REMOTE_MAX;
    if (st.size > max) return err(`That file is over ${mbOf(max)}.`);
    const what = here ? { path: p } : { content_base64: (await disk.read(p)).toString("base64") };
    await call("POST", "/files", { name: path.basename(p), title: args.title, draft: !!args.draft, ...what }, { timeout: here ? 600000 : 60000 });
    return text(`Shared ${path.basename(p)} on your thread.`);
  },
});
