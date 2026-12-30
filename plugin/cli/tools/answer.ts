import { askedFirst, tool, text } from "./tool.ts";

export default tool({
  name: "ab_answer",
  description: "Answer a question that another thread of your person's asks them: pick one of its options, or answer in words where it takes those. Your answer goes in at once when they named that thread to you in this one (@thread:<id>, or by its name) after it asked. Otherwise nothing is answered yet: they're asked on their Needs you whether you may, with your answer, and once they allow it, the same call gives it. With a goal (your context says so), you answer the threads you started, which ask you first. Without answer: its open questions, with their options. Answer only when they want you to, and read that thread first (ab_thread_read) when the question alone doesn't settle it. Its card shows that you answered, and that thread's agent hears so. Permissions, approvals, keys and files stay your person's to answer, and so does a pick that spends money, deletes something, or sends or publishes something in their name: tell them it waits. A thread that needs them with no question open takes ab_ping instead.",
  inputSchema: {
    type: "object",
    properties: {
      thread: { type: "string", description: "The thread that asks, by its name (e.g. 'Claude petrel 2', or 'petrel 2') or its id." },
      answer: { type: "string", description: "The option you pick, as its label; for a question that takes several, their labels joined by commas; or the answer in words, where it takes those. Leave it out to read its open questions." },
      question: { type: "string", description: "The question's id, when that thread has more than one open." },
      pass: { type: "boolean", description: "Only when you lead that thread (you have a goal) and its question came to you first: true passes it on to your person, who answers it on Needs you." },
    },
    required: ["thread"],
  },
  async run(args, { call, who }) {
    const r = await call("POST", "/thread/answer", { thread: args.thread, question: args.question, answer: args.answer, ...(args.pass === true ? { pass: true } : {}), ...(who.sub ? { sub: who.sub } : {}) });
    if (r.asked) return text(`Not answered yet: ${askedFirst(r.asked, !!who.sub)} Once it's allowed, call ab_answer again with the same thread, question and answer: that gives it. If they answer that thread themselves first, yours isn't needed.`);
    return text(r.text || "Answered.");
  },
});
