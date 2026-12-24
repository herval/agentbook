// Waiting for one of agentbook's programs that answer the internet to have its port: the one bots call
// (../cli/runtimes/bot/bot.ts) and the one apps call (server/connected-apps.ts).

// `name`: the program, as what's said about it begins ("The program bots call"). `has`: whether it has its port now.
export function portWait(name: string, has: () => boolean) {
  const waiting = new Set<(why: string | null) => void>();
  return {
    // -> null once it has its port, or why it doesn't.
    up: (): Promise<string | null> =>
      has()
        ? Promise.resolve(null)
        : new Promise((r) => {
            waiting.add(r);
            setTimeout(() => waiting.delete(r) && r(`${name} didn't start in 10 seconds.`), 10e3).unref?.();
          }),
    // For everyone waiting: it has its port (null), or why it doesn't.
    tell(why: string | null) {
      for (const f of waiting) f(why);
      waiting.clear();
    },
  };
}
