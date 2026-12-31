// A goal whose rounds agentbook runs itself, for an agent with no /goal of its own, or with one that can't be held
// (Antigravity's goes on until its agent says it's met, and nothing pauses it). As each of the thread's turns ends,
// agentbook asks whether the goal is met (askMet), and that's the next round too: its agent shows the proof, or goes on
// with the work in the same turn. So a round costs what it does with any other agent, and only the last is short.
//
// Its agent answers with the last line of each reply: "Goal met: …", "Goal not met: …" or "Goal blocked: …" (wordIn).
// Met counts only in a round that asked for it, part by part, or in one that news for the goal set off: a turn that was
// about something else, or that only just did the work, is asked first.
//
// Held is not being asked. There's nothing to pause in the agent, and nothing is kept here that a restart would lose: the
// goal is the thread's record (session.goal), and cli/goals.ts says when it goes on.

import { GOAL_HEAD, goalAsk, goalNow, goalOpen, goalSpent, goalWord, sameGoal } from "../../../shared/goals.ts";
import type { Goal, GoalCheck } from "../../../shared/goals.ts";
import { plainWords } from "../../../shared/text.ts";
import type { Iso, Session } from "../../../shared/types.ts";
import type { GoalDriver } from "../../goals.ts";
import type { Going, RuntimeContext, SlashCommand } from "../runtime.ts";

export const GOAL_COMMAND: SlashCommand = { name: "goal", hint: "[<goal>|clear|pause|resume]", description: "Keep going until the goal is met", takes: "opt", from: "built-in" };

// How many turns in a row may fail before that's what the goal is stuck on.
const FAILS = 2;

const LINES = `"Goal met: <the proof, in one sentence>", "Goal not met: <what's left>", or "Goal blocked: <what you need>" when nothing you can do gets it further`;
// What sets one going: the goal, and how its rounds go.
export const openGoal = (text: string): string =>
  `Your goal: ${text}

Work toward it now. Each time your turn ends, agentbook asks whether the goal is met, so it needn't all be done in one turn. End every reply with one line, by itself, on how it stands: ${LINES}. When there's nothing to do but wait, end your turn: you're woken when there's news.`;
// What starts each round after that.
export const askMet = (text: string): string =>
  `[Goal check, from agentbook and not from your person.]
The goal: ${text}

Is all of it met? Take each part and find its proof in this conversation: a command and what it printed, a file, a link. What you only said, or mean to do, is no proof.
- All of it has proof: change nothing more, and end your reply with the line "Goal met: <the proof, in one sentence>".
- Something is missing: go on with the work now, in this turn, and end your reply with the line "Goal not met: <what's left>".
- Nothing you can do gets it further: end your reply with the line "Goal blocked: <what you need>".`;
// What's sent beside a message of its person's, once a goal is over or on hold (`beside`).
const aside = (why: string, until: string): string => `[agentbook: ${why}. Don't work toward it ${until}, and end no reply with a line on how it stands.]`;
const ASIDE = /\s*\[agentbook: [^\]\n]*\. Don't work toward it [^\]\n]*\]\s*$/;
// Of a message as its agent has it, for a runtime that reads its history back: what its person wrote, without what went
// beside that. Null when it's a round's, or news for the goal: agentbook's own.
export const ownWords = (text: string): string | null =>
  GOAL_HEAD.test(text) || text.startsWith("[Goal check, from agentbook ") || (text.startsWith("Your goal: ") && text.includes("agentbook asks whether the goal is met")) ? null : text.replace(ASIDE, "");

export interface GoalWord {
  is: "met" | "not met" | "blocked";
  why: string | null;
}
const WORD = /^[\s>*_#`-]*goal[\s*_`:]+(?:is\s+)?(not(?:\s+yet)?\s+met|met|blocked)[\s*_`]*(?:[:–—-]|\.?$)\s*(.*)$/i;
// What a line's own marks leave at its end, once those at its start are off: a "**" or a "`" with no other.
const closed = (s: string, mark: string): string => (s.endsWith(mark) && s.split(mark).length % 2 === 0 ? s.slice(0, -mark.length).trim() : s);
// What a reply says of the goal in its last such line, and what follows on that line or right under it. Null when it
// says nothing of it.
export function wordIn(said: string): GoalWord | null {
  const lines = said.trim().split("\n");
  const at = lines.findLastIndex((l) => WORD.test(l));
  if (at < 0) return null;
  const [, is, first] = WORD.exec(lines[at])!;
  const why = [first.replace(/^\*\*\s*/, "").trim()].filter(Boolean);
  for (const l of lines.slice(at + 1)) {
    if (l.trim()) why.push(l.trim());
    else if (why.length) break;
  }
  return { is: /^not/i.test(is) ? "not met" : (is.toLowerCase() as "met" | "blocked"), why: closed(closed(why.join(" "), "**"), "`") || null };
}
// The goal a typed `/goal …` sets, or null when that's not what it does.
export const goalSet = (text: string): string | null => {
  const ask = goalAsk(text);
  return ask?.do === "set" ? ask.text : null;
};

// What a turn is of a goal: the words it goes toward, and whether it was asked if they're met.
export interface GoalTurn {
  goal: string;
  asks?: boolean;
}
// A turn agentbook sets off for a goal.
export interface GoalRound {
  text: string;
  turn: GoalTurn;
}
export interface LoopHost {
  goal: (id: string) => Goal | null;
  // Whether it's in a turn, or something is on its way to it; and whether something waits for its turn to end.
  busy: (id: string) => boolean;
  waits: (id: string) => boolean;
  // What it left running that still does, and wakes it as it ends: commands, and subagents.
  left: (id: string) => Going[];
  run: (id: string, round: GoalRound) => unknown;
  over: NonNullable<RuntimeContext["goalRound"]>;
}
// A turn that's over: what it said and did since it began, the tokens it used, and whether it was stopped, or failed.
// `stuck`: what only its person can get it past.
export interface TurnOver {
  said: string;
  did: GoalCheck["did"];
  since: Iso;
  tokens?: number;
  cut?: boolean;
  error?: string | null;
  stuck?: string | null;
}

export type GoalLoop = ReturnType<typeof goalLoop>;
export function goalLoop(h: LoopHost) {
  // The turn each thread with a goal is in.
  const turns = new Map<string, GoalTurn>();
  const fails = new Map<string, number>();
  // Those whose agent goes toward its goal, as far as it was told, and those it was told not to any more.
  const toward = new Set<string>();
  const quiet = new Set<string>();
  const asking = (g: Goal): GoalRound => ({ text: askMet(g.text), turn: { goal: g.text, asks: true } });

  const driver: GoalDriver = {
    tells: true,
    met: 'end your reply with the line "Goal met: <the proof, in one sentence>"',
    // Its rounds stop by themselves, as each asks first whether another follows. (That there is a `hold` says that they
    // can: goals.ts's stopping.)
    hold: () => {},
    left: (s) => h.left(s.id),
    // In a turn, it asks as that ends. With a command still running, one asked at once would only say so, again and again:
    // it's left to that, and to the message that goes in when that takes long (goals.ts's nudge).
    go: (s) => {
      if (h.busy(s.id)) return true;
      if (!s.goal || h.left(s.id).length) return false;
      h.run(s.id, asking(s.goal));
      return true;
    },
  };

  return {
    driver,
    // A turn starts: one that goes toward its goal in words of agentbook's (`turn`), or any other.
    began(id: string, turn?: GoalTurn): void {
      const g = h.goal(id);
      if (turn) {
        toward.add(id);
        quiet.delete(id);
      }
      if (turn || g) turns.set(id, turn || { goal: g!.text });
      else turns.delete(id);
    },
    // Whether the turn it's in is one to ask about as it ends.
    has: (id: string): boolean => turns.has(id),
    // What a message to it is of its goal: news for it asks whether it's met, as a round does.
    message(id: string, text: string): GoalTurn | undefined {
      const g = h.goal(id);
      return g?.state === "on" && text.split("\n").some((l) => GOAL_HEAD.test(l)) ? { goal: g.text, asks: true } : undefined;
    },
    // What its agent is told once, beside the next message, when its goal is met, on hold or off it. (One on hold is told
    // again after a restart, which forgets who was.)
    beside(id: string): string | undefined {
      const g = h.goal(id);
      if (g?.state === "on") return undefined;
      const goes = !!g && g.state !== "done";
      if (!toward.delete(id) && !(goes && g.checks?.length && !quiet.has(id))) return undefined;
      quiet.add(id);
      return aside(!g ? "The goal was taken off this thread" : goes ? "Your goal is on hold" : "Your goal is met", goes ? "until you're asked about it again" : "any more");
    },
    // Its turn is over: the round that follows, or null when none does.
    async over(id: string, t: TurnOver): Promise<GoalRound | null> {
      const turn = turns.get(id);
      turns.delete(id);
      const g = h.goal(id);
      // One that was stopped is no round, nor is one that went toward other words than the goal has by now.
      if (!turn || !g || t.cut || !sameGoal(turn.goal, g.text)) return null;
      const word = t.error ? null : wordIn(t.said);
      const met = word?.is === "met" && !!turn.asks;
      // While its person holds it, or once it's over, a turn only counts when it's the one that got it met.
      if (g.state !== "on" && !(met && goalOpen(g))) return null;
      const seen = { text: g.text, set: g.set || g.at, ...(t.tokens ? { tokens: (g.tokens || 0) + t.tokens } : {}) };
      if (t.stuck) {
        await h.over(id, { ...seen, state: "blocked", why: t.stuck }, t);
        return null;
      }
      if (t.error) {
        const n = (fails.get(id) || 0) + 1;
        // The first is tried again, as any goal that's idle with nothing to wait for is.
        if (n < FAILS) {
          fails.set(id, n);
          return null;
        }
        fails.delete(id);
        await h.over(id, { ...seen, state: "blocked", why: t.error }, t);
        return null;
      }
      fails.delete(id);
      // Said to be met by a turn that wasn't asked: no check yet, the next round is.
      const early = word?.is === "met" && !met;
      // In plain words: the bar over its thread draws no markdown.
      const why = plainWords(word?.why || t.said.trim().split(/\n\s*\n/)[0]).trim() || null;
      const held = await h.over(id, { ...seen, state: word?.is === "blocked" ? "blocked" : "on", checks: early ? [] : [{ at: new Date().toISOString(), met, why }] }, t);
      const now = h.goal(id);
      return held || !now || h.waits(id) ? null : asking(now);
    },
    // What a bare /goal says.
    show(s: Session): string {
      const g = s.goal;
      if (!g) return "No goal set. `/goal <goal>` sets one.";
      return `**Goal:** ${g.text}\n\n${[goalWord(g, goalNow(g, s)), goalSpent(g)].filter(Boolean).join(" · ")}`;
    },
  };
}
