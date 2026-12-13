import { shape } from "./shaped.ts";
import { DRAFTS } from "../../shared/shapes.ts";

export default shape({
  name: "ab_draft",
  description: "Something you'd send for the person, shown on the reply that ends your turn as the thing itself (an email as an email, a pull request as one), with a button: their click tells you to go ahead, as their message, so send it only then. A handover is work for another of their agents, one that has what you don't (an account, a connector, a machine): their click starts that agent, in a thread of its own working where this thread does, as a guest here, with your prompt as its first message. So never ask them to copy a prompt, or offer to rerun it from another agent: draft the handover. Up to 3 a turn; one with the same subject or title replaces the last.",
  inputSchema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: DRAFTS },
      to: { description: "email: addresses (a list). message: who or where it goes (\"#releases\", \"Lena on Slack\"). handover: the agent of your person's it goes to, as ab_show lists their agents (agent:<id>), or its name.", anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
      cc: { type: "array", items: { type: "string" }, description: "email: cc addresses." },
      from: { type: "string", description: "email: the address it goes from." },
      subject: { type: "string", description: "email: its subject." },
      title: { type: "string", description: "pull_request or invite: its title. handover: what it's for, in a few words." },
      body: { type: "string", description: "Its text, as it would go: the email's body, the pull request's description, the message, the handover's prompt (whole: that agent knows nothing of this thread but what it says, and can read it with ab_thread_read)." },
      branch: { type: "string", description: "pull_request: its branch." },
      base: { type: "string", description: "pull_request: the branch it goes into." },
      repo: { type: "string", description: "pull_request: owner/repo." },
      when: { type: "string", description: "invite: when it starts, like 2026-10-30T15:00." },
      minutes: { type: "number", description: "invite: how long." },
      attendees: { type: "array", items: { type: "string" }, description: "invite: who's invited." },
      where: { type: "string", description: "invite: where, or the call's link." },
      via: { type: "string", description: "message: what it goes through (Slack, WhatsApp)." },
      action: { type: "string", description: "Optional: the button's words, when the usual ones (Send, Open the pull request, Send the invite) don't fit." },
    },
    required: ["kind"],
  },
  part: ({ kind, to, cc, from, subject, title, body, branch, base, repo, when, minutes, attendees, where, via, action }) => ({ draft: { kind, to, cc, from, subject, title, body, branch, base, repo, when, minutes, attendees, where, via, action } }),
  said: ({ kind }) => (kind === "handover" ? "It shows on the reply that ends your turn, with its button: their click starts that agent with your prompt, in this thread. You don't send it." : "It shows on the reply that ends your turn, with its button. Send it only when their message says to."),
});
