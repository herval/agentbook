// First in each test of Agentbook for Chrome. Google Chrome takes no unpacked extension from its command line any more,
// so these need a Chrome that does, Chrome for Testing or Chromium: AGENTBOOK_TEST_EXTENSION=<its path>, as CI has it, or
// AGENTBOOK_TEST_EXTENSION=1 with that path in CHROME. Without one they're skipped. The other tests stay in CHROME.

const given = process.env.AGENTBOOK_TEST_EXTENSION;
if (!given) {
  console.log("SKIP  Set AGENTBOOK_TEST_EXTENSION to the path of Chrome for Testing, or of Chromium.");
  process.exit(0);
}
if (given !== "1") process.env.CHROME = given; // before harness-chrome.ts reads it
