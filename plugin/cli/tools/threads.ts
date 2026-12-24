import { GLOBAL_WAKES } from "../../shared/global.ts";
import { tool, text, served } from "./tool.ts";

export default tool({
  name: "ab_threads",
  description: `Run your person's other threads on this machine: list them all, start one with any agent there, or stop one's turn. Only for a thread your person put on Global (the Mode chip under its reply box), which your context says; from any other it answers that. Put on Global inside a group, a task, an artifact or a doc, you run the threads there and the ones you start, and no others; what you start joins it when its agent is on it. do "list" says how each stands and what it asks; "start" gives a new thread its prompt, which is all it knows, so put in everything it needs; "stop" ends a turn, and the thread waits for its next message. Then ab_ping tells any of them more or what to do instead, ab_when wakes you when one ends its turn or needs your person, ab_thread_read reads one, and ab_thread_archive archives one that's done. No limit on how many you start or message; other threads wake you at most ${GLOBAL_WAKES} times a day until your person writes to you. Archive what's done, and don't start a second thread for what one is already on.`,
  inputSchema: {
    type: "object",
    properties: {
      do: { type: "string", enum: ["list", "start", "stop"], description: "What to do: list when left out." },
      show: { type: "string", enum: ["open", "needs", "working", "idle", "archived", "started"], description: "list: which threads. open (all that aren't archived) when left out; needs: those waiting on your person; started: those you started." },
      n: { type: "number", description: "list: how many, 40 when left out, 200 at most." },
      workspace: { type: "string", description: "list: only threads in this workspace; start: the workspace to work in. By its name." },
      agent: { type: "string", description: "start: which agent, by its name (\"Claude\", \"Codex\") or id. Your own when left out." },
      prompt: { type: "string", description: "start: what the thread is to do, with everything it needs to know, and when it's done." },
      folder: { type: "string", description: "start: a folder to work in, by its full path, instead of a workspace. With neither, it gets an empty folder of its own." },
      worktree: { type: "boolean", description: "start: true gives it a worktree of its own. Do that for any change to code, so threads don't edit the same files." },
      branch: { type: "string", description: "start: the branch to work on." },
      model: { type: "string", description: "start: the model, by its id or name; its agent's default when left out." },
      effort: { type: "string", description: "start: how hard it thinks, one of the levels its model takes." },
      mode: { type: "string", enum: ["ask", "auto", "plan", "full"], description: "start: how much it does without asking your person. auto when left out." },
      thread: { type: "string", description: "stop: which thread, by its name or id." },
    },
  },
  async run(args, { call }) {
    const r = await call("POST", "/threads", args, { timeout: 100e3 });
    return text(served(r, r.text));
  },
});
