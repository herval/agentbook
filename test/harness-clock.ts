// A test's agentbook on another day: every process that starts with this one's NODE_OPTIONS, and this one, has a clock that's
// ahead by what the file `at` says (days(1): it's tomorrow; to(date): it's then). Only what they read as the time moves, not
// their timers.
//
// Not from a file of code: agentbook-server, which takes NODE_OPTIONS too, may not read one here.

import fs from "node:fs";

const Real = Date;
const code = (at: string) => `import fs from "node:fs";
const Real = Date;
let ahead = 0;
let read = 0;
const now = () => {
  const t = Real.now();
  if (t - read > 20) {
    read = t;
    try {
      ahead = Number(fs.readFileSync(${JSON.stringify(at)}, "utf8")) || 0;
    } catch {}
  }
  return t + ahead;
};
globalThis.Date = class extends Real {
  constructor(...a) {
    super(...(a.length ? a : [now()]));
  }
  static now() {
    return now();
  }
};`;

export function clock(at: string): { options: string; days: (n: number) => void; to: (when: Date) => void } {
  let ahead = 0;
  const put = () => fs.writeFileSync(at, String(ahead));
  put();
  globalThis.Date = class extends Real {
    constructor(...a: unknown[]) {
      super(...((a.length ? a : [Real.now() + ahead]) as [number]));
    }
    static now() {
      return Real.now() + ahead;
    }
  } as DateConstructor;
  return {
    options: `--import=data:text/javascript,${encodeURIComponent(code(at))}`,
    days(n) {
      ahead += n * 86400e3;
      put();
    },
    // To a time of its own, from which it goes on.
    to(when) {
      ahead = when.getTime() - Real.now();
      put();
    },
  };
}
