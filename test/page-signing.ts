#!/usr/bin/env node
// What this page goes by to have something signed for another machine of its person's (server/core/commands.ts), in one
// process with a stand-in for that machine: the passkeys that machine says it took for this page's machine, at every
// address the page has now. Asked to take them (keys.fetch), the page waits until the machine has said which it keeps,
// which can come after its answer; and it says why when there are none: the machine is offline, has an older
// agentbook, or what it answered.
// Run: node test/page-signing.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CommandAnswer } from "../server/storage/relay.ts";

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-page-signing-")));
process.env.AGENTBOOK_HOME = BASE;
process.env.AGENTBOOK_PORT = "4998"; // only said, never opened
for (const k of ["AGENTBOOK_SERVER_HOME", "AGENTBOOK_SERVER_PORT", "AGENTBOOK_SERVER_URL", "AGENTBOOK_SERVER_HOST", "AGENTBOOK_HOST", "AGENTBOOK_FILES", "AGENTBOOK_URL", "AGENTBOOK_PLUGIN_DIR"]) delete process.env[k];
const ME = "m-alpha";
fs.writeFileSync(path.join(BASE, "machine.json"), JSON.stringify({ relay: "http://127.0.0.1:9", account: "acct", person: "u1", machine: ME, name: "alpha", certificate: "none", expires_at: new Date(Date.now() + 86400e3).toISOString(), key: { x: "", d: "" }, machines: [] }));
const { relay, storage, whenRelay } = await import("../server/core/state.ts");
const { PeerTables } = await import("../plugin/shared/storage/peers.ts");
const { pageAts, setPublicUrl } = await import("../server/config.ts");
const { askToTake, signingOf, siteHere, takesNot } = await import("../server/core/commands.ts");
whenRelay({ onChange: () => {}, blobOk: () => true, onHeld: () => {}, onPicture: () => {} });

const HERE = pageAts()[0].origin;
const AWAY = "https://alpha.example";
const keys = [{ name: "phone", fingerprint: "f1" }];
storage.use(PeerTables).put({ name: "beta", machine: "m-beta", key: "k-beta", site: "https://beta.example" });
const D = relay.device("d-beta", { name: "beta", user_id: "u1" });
// What beta says of its gate: the pages it takes what's signed on.
const says = (sites: object[]) => relay.ingest(D, { ops: [], epoch: "e1", info: { machine: { name: "beta", gate: { server_here: true, signed: { machine: "g-beta", keys: [], sites } } } } } as never);

try {
  check(/^http:\/\/localhost:\d+$/.test(HERE) && pageAts().length === 1, "a page with no address of its own is at this computer's localhost", pageAts());
  check(!siteHere([]) && !siteHere(undefined) && !siteHere([{ machine: "m-gamma", origin: HERE, also: [], keys }]), "another machine's page at the same address isn't this one");
  check(siteHere([{ machine: "m-gamma", origin: HERE, also: [], keys: [] }, { machine: ME, origin: HERE, also: [], keys }])?.keys.length === 1, "this one is its machine's, by id");
  setPublicUrl(AWAY);
  check(!siteHere([{ machine: ME, origin: HERE, also: [], keys }]) && !siteHere([{ machine: ME, origin: AWAY, also: [], keys }]), "a page with two addresses counts once what's signed at either is taken");
  check(siteHere([{ machine: ME, origin: AWAY, also: [HERE], keys }]) && siteHere([{ machine: ME, origin: HERE, also: [AWAY], keys }]), "whichever it goes by");
  check(siteHere([{ origin: AWAY, keys }]) && !siteHere([{ origin: "https://gamma.example", keys }]), "a machine from before 0.8.3 says pages by their addresses alone");

  // Beta, on, as its agentbook-cli is: `answer` is what it says to keys.fetch.
  let answer: () => CommandAnswer = () => ({ keys: -1 });
  let on = true;
  relay.hello(D, { epoch: "e1", protocol: 1 });
  const loop = (async () => {
    while (on) for (const c of await relay.takeCommands(D, 100, { closed: false })) relay.result(D, c.cid, c.kind === "keys.fetch" ? answer() : { error: `${c.kind}?` });
  })();
  const asked = async () => {
    const t0 = Date.now();
    const r = await askToTake(D, "oscar");
    return { r, ms: Date.now() - t0, signs: !!signingOf(D) };
  };
  says([]);
  answer = () => (setTimeout(() => says([{ machine: ME, origin: AWAY, also: [HERE], keys }]), 700), { keys: 1 });
  const late = await asked();
  check(late.signs && late.ms >= 600 && late.ms < 4000, `what it keeps comes after its answer: the page waits for that (${late.ms} ms)`, late);
  says([]);
  answer = () => ({ keys: -1 });
  const none = await asked();
  check(!none.signs && none.ms < 2000 && takesNot(D, none.r) === "beta hasn't taken your passkeys on this page yet. Try again in a moment.", `one that took none isn't waited for (${none.ms} ms)`, [none, takesNot(D, none.r)]);
  answer = () => ({ error: "beta has none of your passkeys from alpha's page now. Run agentbook login on beta.", status: 409 });
  check(takesNot(D, (await asked()).r) === "beta has none of your passkeys from alpha's page now. Run agentbook login on beta.", "what it says of why is said");
  answer = () => ({ error: "keys.fetch isn't a command agentbook-cli knows", status: 400 });
  const OLD = "Update agentbook on beta: the version there takes nothing you sign on this page.";
  check(takesNot(D, (await asked()).r) === OLD, "one from before it could be asked is to be updated");
  says([{ origin: "http://127.0.0.1:4998", keys }]);
  answer = () => ({ keys: -1 });
  check(takesNot(D, (await asked()).r) === OLD, "and so is one that has this page at an address nobody signs at");
  on = false;
  await loop;
  check(takesNot(D, { queued: "c1" }) === "beta is offline.", "one that's off is offline");
} catch (e) {
  check(false, `it stopped: ${e.stack || e}`);
} finally {
  await sleep(50);
  storage.close?.();
  fs.rmSync(BASE, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
