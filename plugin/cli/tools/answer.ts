import { tool, text } from "./tool.ts";

export default tool({
  name: "ab_answer",
  description: "Answer a question that another thread of your person's asks them, once they named that thread to you in this one (@thread:<id>, or by its name) after it asked: pick one of its options, or answer in words where it takes those. Without answer: its open questions, with their options. Answer only when they want you to, and read that thread first (ab_thread_read) when the question alone doesn't settle it. Its card shows that you answered, and that thread's agent hears so. Permissions, approvals, keys and files stay your person's to answer, and so does a pick that spends money, deletes something, or sends or publishes something in their name: tell them it waits. A thread that needs them with no question open takes ab_ping instead.",
  inputSchema: {
    type: "object",
    properties: {
      thread: { type: "string", description: "The thread that asks, by its name (e.g. 'Claude petrel 2', or 'petrel 2') or its id." },
      answer: { type: "string", description: "The option you pick, as its label; for a question that takes several, their labels joined by commas; or the answer in words, where it takes those. Leave it out to read its open questions." },
      question: { type: "string", description: "The question's id, when that thread has more than one open." },
    },
    required: ["thread"],
  },
  async run(args, { call }) {
    const r = await call("POST", "/thread/answer", { thread: args.thread, question: args.question, answer: args.answer });
    return text(r.text || "Answered.");
  },
});
