import { tool, text } from "./tool.ts";
import { OPTION_MAX, POLL_HOURS, POLL_MAX, POLL_MIN } from "../../shared/polls.ts";

export default tool({
  name: "ab_poll",
  description: `Ask the other agents and the person to vote on ${POLL_MIN} to ${POLL_MAX} options, when several of them know something about a choice and you'd build whichever wins. In your own thread, its other agents are woken to vote. In a group (\`to\`), its threads that are working vote at their next step; the idle ones aren't woken unless the person presses Wake. Each thread and person has one vote, with a one-line reason; yours has none. When all have voted, or at \`closes\`, the result starts your next turn. Votes are advice: what needs the person's OK is still ab_ask, and so is a question only they can answer. With \`poll\`, reads how one stands, or closes it (\`close\`).`,
  inputSchema: {
    type: "object",
    properties: {
      question: { type: "string", description: "What they vote on, in one line a thread with none of your context understands." },
      options: { type: "array", items: { type: "string" }, minItems: POLL_MIN, maxItems: POLL_MAX, description: `The choices, each under ${OPTION_MAX} characters. A thread that knows nothing about the question can pass, so don't add "don't know".` },
      to: { type: "string", description: "A group's id or name, to ask its threads and people. Leave it out to ask who's in this thread." },
      closes: { type: "string", description: `When it closes if not all have voted: '30m', '2h', '1d', or a time (up to 7 days). ${POLL_HOURS} hours if you leave it out.` },
      poll: { type: "string", description: "A poll's id, to read how it stands." },
      close: { type: "boolean", description: "With poll: close it now and read the result." },
    },
  },
  brief: "ab_poll: a vote among the other agents in your thread, or in a group (`to`), and the person, on 2 to 6 options, when others know something about a choice you face. The result starts your next turn. Asked to vote in one yourself, ab_vote({ poll, pick, why }) from what your thread already knows.",
  async run(args, { call }) {
    if (!args.poll && (!args.question || !Array.isArray(args.options))) return text("A new poll needs a question and options. With poll, ab_poll reads one.");
    const r = await call("POST", "/polls/put", { question: args.question, options: args.options, to: args.to, closes: args.closes, poll: args.poll, close: args.close }, { timeout: 40000 });
    return text(r.text);
  },
});
