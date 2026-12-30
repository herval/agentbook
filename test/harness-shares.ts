// The tests as CI splits them over its machines (AGENTBOOK_TEST_SHARE=2/4 is the second of four): each test in one
// share, and the shares about as long as each other. How long a test takes is in timings.json, in seconds beside three
// others on GitHub's runner, for those that take 20 or more; a test that isn't there counts as REST. A number out of
// date makes one share longer than the rest, and nothing worse. `node scripts/test-timings.ts` writes the file again,
// from the latest runs.

import fs from "node:fs";

const REST = 6; // what the tests under 20 seconds take, on average
const timings: Record<string, number> = JSON.parse(fs.readFileSync(new URL("timings.json", import.meta.url), "utf8"));
const secondsOf = (test: string): number => timings[test] ?? REST;

// The longest first, each to the share with the least so far; and each share the longest first, so that none of its
// machine's four is still on a long one when the other three are done.
export function shares(tests: string[], of: number): string[][] {
  const all = Array.from({ length: of }, () => ({ seconds: 0, tests: [] as string[] }));
  for (const test of [...tests].sort((a, b) => secondsOf(b) - secondsOf(a) || (a < b ? -1 : 1))) {
    const least = all.reduce((x, y) => (y.seconds < x.seconds ? y : x));
    least.tests.push(test);
    least.seconds += secondsOf(test);
  }
  return all.map((s) => s.tests);
}

// The share AGENTBOOK_TEST_SHARE names, or every test, in the order they came in.
export function shareOf(tests: string[], said = process.env.AGENTBOOK_TEST_SHARE): string[] {
  if (!said) return tests;
  const [, n, of] = /^(\d+)\/(\d+)$/.exec(said)?.map(Number) || [];
  if (!(n >= 1 && n <= of)) throw new Error(`AGENTBOOK_TEST_SHARE is a share of so many, like 2/4, not ${said}`);
  return shares(tests, of)[n - 1];
}
