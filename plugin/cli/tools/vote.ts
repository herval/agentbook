import { tool, text } from "./tool.ts";
import { PASS } from "../../shared/polls.ts";

export default tool({
  name: "ab_vote",
  description: "Vote in a poll you were asked to vote in, from what this thread already knows: no research for it. You see the others' votes once you've voted. Call it again to change your vote while the poll is open.",
  inputSchema: {
    type: "object",
    properties: {
      poll: { type: "string", description: "The poll's id, as you were told it." },
      pick: { type: "string", description: `An option's id, or "${PASS}" if this thread knows nothing about the question.` },
      why: { type: "string", description: "Your reason in one line, under 120 characters: it shows beside your vote. Say what you know that the others may not." },
    },
    required: ["poll", "pick"],
  },
  async run(args, { call }) {
    const r = await call("POST", "/polls/vote", { poll: args.poll, pick: args.pick, why: args.why }, { timeout: 20000 });
    return text(r.text);
  },
});
