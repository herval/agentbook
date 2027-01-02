// What Codex can remember of a yes, on its cards: for this session and always, with what each covers wherever there's a
// button for it, and the words Codex gets back. With the Codex stand-in of the commands tests.
import fs from "node:fs";
import path from "node:path";
import { check, start, until } from "./harness-chrome.ts";
import { spawnTied } from "./harness.ts";

let log: string;
const t = await start("codex-keeps", 5750, 20, (home) => {
  const sock = path.join(home, "codex.sock");
  log = path.join(home, "codex.jsonl");
  spawnTied(process.execPath, [path.join(import.meta.dirname, "fake-codex.ts"), sock, log, path.join(home, "dev", "app")], { stdio: "ignore" });
  return { AGENTBOOK_CODEX: "1", AGENTBOOK_CODEX_SOCK: sock, AGENTBOOK_CODEX_SYNC_MS: "500", AGENTBOOK_CODEX_HOME: path.join(home, "codex"), AGENTBOOK_CODEX_BIN: path.join(import.meta.dirname, "fake-codex-cli.ts") };
});
const { cookie, req } = t;
const base = "/api/sessions/th-live";
const heard = (answer: string) => fs.readFileSync(log, "utf8").trim().split("\n").map((s) => JSON.parse(s)).filter((r) => r.answer === answer).map((r) => r.result);
const open = async () => (await req("GET", base, { cookie })).questions?.find((q) => q.kind === "permission" && !q.answered);
try {
  await until(async () => (await req("GET", base, { cookie })).id === "th-live");
  const tab = await t.openTab(cookie, 390, 844);
  const CARD = "document.querySelector('.ask:has(.ask-acts)')";
  const fits = () => tab.js("document.documentElement.scrollWidth <= innerWidth");
  const press = (label: string, box: string) => tab.js(`[...${box}.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)}).click()`);
  // Sent, and its card on the thread's page: its buttons, and what it says under them.
  const asks = async (text: string) => {
    await until(async () => !(await open()) && !(await req("GET", base, { cookie })).busy);
    await req("POST", base + "/messages", { cookie, body: { text } });
    await until(open);
    await tab.js("localStorage.setItem('agentbook.feedView', 'cards')");
    await tab.go("#/threads/th-live");
    await until(() => tab.js(`!!${CARD}`));
    await tab.js(`${CARD}.scrollIntoView({ block: "center" })`);
    return { buttons: String(await tab.js(`[...${CARD}.querySelectorAll(".ask-acts button")].map((b) => b.textContent.trim()).filter((x) => x !== "Allow + Auto").join()`)), said: String(await tab.js(`${CARD}.innerText`)) };
  };

  const FINDER = "Allow for this session and Always allow cover every “Computer Use action in Finder” in Codex";
  const mac = await asks("click in Finder");
  check(mac.buttons === "Allow,Allow for this session,Always allow,Deny" && mac.said.includes(FINDER), "Computer Use's card has both, and the app they cover", JSON.stringify(mac));
  check(await fits(), "the card fits a phone");
  await tab.shot("finder");

  // The same buttons elsewhere say the same of what they cover.
  for (const [view, hash, box] of [["compact", "#/", ".row-box"], ["chat", "#/?open=th-live", ".cm-thread"], ["board", "#/", ".bcard-ask"]]) {
    await tab.js(`localStorage.setItem('agentbook.feedView', ${JSON.stringify(view)})`);
    await tab.go(hash);
    const there = `document.querySelector(${JSON.stringify(box)})`;
    const has = await until(() => tab.js(`[...(${there}?.querySelectorAll("button") || [])].some((b) => b.textContent.trim() === "Always allow")`), 8000);
    const words = String(await tab.js(`${there}?.innerText`));
    check(has && words.includes("Allow for this session") && words.includes(FINDER), `so does ${view}`, words.slice(0, 500));
    check(await fits(), `${view} fits a phone`);
    await tab.shot(`finder-${view}`);
  }

  await tab.js("localStorage.setItem('agentbook.feedView', 'cards')");
  await tab.go("#/threads/th-live");
  await until(() => tab.js(`!!${CARD}`));
  await press("Allow for this session", CARD);
  check(await until(async () => heard("finder").at(-1)?._meta?.persist === "session") && heard("finder").at(-1).action === "accept", "for this session is Codex's own", JSON.stringify(heard("finder")));
  await asks("click in Finder");
  await press("Always allow", CARD);
  check(await until(async () => heard("finder").length === 2 && heard("finder")[1]._meta?.persist === "always"), "and so is always", JSON.stringify(heard("finder")));
  await asks("click in Finder");
  await press("Allow", CARD);
  check(await until(async () => heard("finder").length === 3) && heard("finder")[2].action === "accept" && !heard("finder")[2]._meta, "Allow is that one time", JSON.stringify(heard("finder")));

  const plain = await asks("approve the deploy");
  check(plain.buttons === "Allow,Deny" && !/covers?/.test(plain.said), "a command Codex can't keep has neither", JSON.stringify(plain));
  const q = await open();
  await req("POST", `/api/questions/${q.id}/answer`, { cookie, body: { value: "always" } });
  check(await until(async () => heard("approval").length === 1) && heard("approval")[0].decision === "decline", "and always said of one anyway allows nothing", JSON.stringify(heard("approval")));

  const shell = await asks("approve commands like it");
  check(shell.buttons === "Allow,Always allow,Deny" && shell.said.includes("Always allow covers every “command starting with make deploy” in Codex"), "a command's says how the ones it covers start", JSON.stringify(shell));
  await tab.shot("shell");
  await tab.js("localStorage.setItem('agentbook.feedView', 'compact')");
  await tab.go("#/");
  const row = await until(async () => String((await tab.js("document.querySelector('.ask--row')?.innerText")) || ""), 8000);
  check(/Always allow\s/.test(row || "") && !!row?.includes("covers every “command starting with make deploy” in Codex"), "and so does the line a compact row makes of it", String(row));
  await tab.shot("shell-compact");
  await tab.js("localStorage.setItem('agentbook.feedView', 'cards')");
  await tab.go("#/threads/th-live");
  await until(() => tab.js(`!!${CARD}`));
  await press("Always allow", CARD);
  check(await until(async () => heard("approval").length === 2) && JSON.stringify(heard("approval")[1].decision) === '{"acceptWithExecpolicyAmendment":{"execpolicy_amendment":["make","deploy"]}}', "and Codex gets its own rule back", JSON.stringify(heard("approval")));

  const net = await asks("approve the connection");
  check(net.buttons === "Allow,Allow for this session,Always allow,Deny" && net.said.includes("Codex wants to connect to registry.npmjs.org.") && net.said.includes("cover every “connection to registry.npmjs.org” in Codex"), "a connection's names its host", JSON.stringify(net));
  await press("Always allow", CARD);
  check(await until(async () => heard("approval").length === 3) && JSON.stringify(heard("approval")[2].decision) === '{"applyNetworkPolicyAmendment":{"network_policy_amendment":{"host":"registry.npmjs.org","action":"allow"}}}', "and always allows that host", JSON.stringify(heard("approval")));
  await asks("approve the connection");
  await press("Allow for this session", CARD);
  check(await until(async () => heard("approval").length === 4) && heard("approval")[3].decision === "acceptForSession", "or for the session", JSON.stringify(heard("approval")));
  check(!t.errors.length, "no browser errors", JSON.stringify(t.errors));
} catch (e) {
  check(false, "Codex's choices", String(e.stack || e));
} finally {
  await t.end();
}
