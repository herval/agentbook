// First in each test of Agentbook for Chrome. Google Chrome takes no unpacked extension from its command line any more,
// so these need a Chrome that does, Chrome for Testing or Chromium: AGENTBOOK_TEST_EXTENSION=<its path>, as CI has it, or
// AGENTBOOK_TEST_EXTENSION=1 with that path in CHROME. Without one they're skipped. The other tests stay in CHROME.
// On Linux it has a window, as people's has, on a screen of the test's own (Xvfb): with none, it takes 3 seconds and more
// to draw a tab that's behind another, which is where the extension works, and at times never does.

import type { Socket } from "node:net";
import { spawnTied } from "./harness-tied.ts";

const given = process.env.AGENTBOOK_TEST_EXTENSION;
if (!given) {
  console.log("SKIP  Set AGENTBOOK_TEST_EXTENSION to the path of Chrome for Testing, or of Chromium.");
  process.exit(0);
}
if (given !== "1") process.env.CHROME = given; // before harness-chrome.ts reads it
if (process.platform === "linux" && !process.env.DISPLAY) {
  // It takes a number that's free, and says which.
  const screen = spawnTied("Xvfb", ["-displayfd", "1", "-screen", "0", "1600x1200x24", "-nolisten", "tcp"], { stdio: ["ignore", "pipe", "ignore"] });
  const number = await new Promise<string>((resolve, reject) => {
    let said = "";
    screen.once("exit", () => reject(new Error("Xvfb didn't start, which these tests need on Linux: apt-get install xvfb")));
    screen.stdout!.on("data", (b) => (said += b).includes("\n") && resolve(said.trim()));
  });
  screen.unref();
  (screen.stdout as Socket).unref();
  Object.assign(process.env, { DISPLAY: `:${number}`, AGENTBOOK_TEST_HEADED: "1" });
}
