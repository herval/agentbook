import { ADMIN_WAKES } from "../../shared/admin.ts";
import { NEW_WORK } from "../../shared/subthreads.ts";
import { tool, text, served } from "./tool.ts";

export default tool({
  name: "ab_threads",
  description: `Start a subthread: a thread of its own, for one piece of work, with any agent of your person's on this machine or from one of their presets. It shows as a tab of this thread. Any thread can, with no permission to ask for first, and it's the way to hand on work: one subthread for each separate job, several at once when they don't depend on each other. A quick step of your own turn needs none. ${NEW_WORK} do "start" gives it its prompt, which is all it knows, so put in everything it needs and what to end with; "list" says how those you started stand and what they ask, and which agents, presets and workspaces there are to start; "stop" ends a turn, and the thread waits for its next message. Then ab_when wakes you when one ends its turn or needs your person, ab_thread_read reads it, and ab_ping tells it more of the same work. It does no more without asking than this thread does. Your person's other threads are out of your reach here, unless they put this one on Admin (Access, in the settings under its reply box; your context says so): then list, stop, ab_ping and ab_thread_archive reach all of those too, or only those in the group, or on the task, artifact or doc, they turned it on in, with no limit on how many you start or message, and other threads wake you at most ${ADMIN_WAKES} times a day until they write to you.`,
  inputSchema: {
    type: "object",
    properties: {
      do: { type: "string", enum: ["list", "start", "stop"], description: "What to do: list when left out." },
      show: { type: "string", enum: ["open", "needs", "working", "idle", "archived", "started"], description: "list: which threads. open (all in your reach that aren't archived) when left out; needs: those waiting on your person; started: those you started yourself." },
      n: { type: "number", description: "list: how many, 40 when left out, 200 at most." },
      workspace: { type: "string", description: "list: only threads in this workspace; start: the workspace to work in. By its name." },
      agent: { type: "string", description: "start: which agent, by its name (\"Claude\", \"Codex\") or id. Your own when left out." },
      preset: { type: "string", description: "start: one of your person's presets, by its name, instead of an agent: its agent, model, effort and workspace, and its name on the thread. list says which there are. When they, or your own notes, name a preset for this kind of work, start a new thread from it rather than message an old one." },
      prompt: { type: "string", description: "start: what the thread is to do, with everything it needs to know, and when it's done." },
      folder: { type: "string", description: "start: a folder to work in, by its full path, instead of a workspace. With neither (nor a preset's workspace), it gets an empty folder of its own." },
      worktree: { type: "boolean", description: "start: true gives it a worktree of its own. Do that for any change to code, so threads don't edit the same files." },
      branch: { type: "string", description: "start: the branch to work on." },
      model: { type: "string", description: "start: the model, by its id or name; its agent's default when left out." },
      effort: { type: "string", description: "start: how hard it thinks, one of the levels its model takes." },
      mode: { type: "string", enum: ["ask", "auto", "plan", "full"], description: "start: how much it does without asking your person, which is no more than this thread does. auto, or as much as that allows, when left out." },
      thread: { type: "string", description: "stop: which thread, by its name or id." },
    },
  },
  async run(args, { call }) {
    const r = await call("POST", "/threads", args, { timeout: 100e3 });
    return text(served(r, r.text));
  },
});
