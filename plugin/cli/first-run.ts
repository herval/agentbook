// agentbook on a machine that isn't on anyone's account yet (plugin/shared/machine-login.ts onNoAccount): what its
// page's port serves, in place of the page. Its one button is `agentbook login` (relay-login.ts), run from the
// browser: the relay's page opens, its person signs in and says yes to the code, and this process gets the machine's
// certificate and makes the account's folder; then `onLinked` hands over to agentbook running in it, which serves the
// real page at the same address. Nothing of the account is written until then, so a machine is never half someone's.
// The machine's own port stays agentbook-cli's (main.ts), which tells its sessions it isn't logged in.

import http from "node:http";
import { hostOk } from "../shared/hosts.ts";
import { relayUrl } from "../shared/machine-login.ts";
import { relayLogin } from "./relay-login.ts";

type Log = (line: string) => void;
interface Waiting {
  url: string;
  code: string;
}

const PAGE = (relayHost: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>agentbook</title>
<style>
  :root { color-scheme: light; font: 15px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #1d1d1f; background: #f6f6f4; }
  main { max-width: 380px; margin: 14vh auto 0; padding: 28px; background: #fff; border: 1px solid #e4e4e0; border-radius: 10px; }
  h1 { font-size: 20px; margin: 0 0 6px; }
  p { margin: 8px 0; color: #55554f; }
  button { margin-top: 14px; width: 100%; padding: 10px 14px; font: inherit; font-weight: 600; color: #fff; background: #1d1d1f; border: 0; border-radius: 7px; cursor: pointer; }
  button:disabled { opacity: .6; cursor: default; }
  code { font: 600 17px ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .06em; }
  .err { color: #b3261e; }
  .muted { color: #8a8a82; }
</style>
</head>
<body>
<main>
  <h1>agentbook</h1>
  <p id="say">This machine isn't on your agentbook yet. Sign in to add it: its page opens here once you have.</p>
  <button id="go" type="button">Sign in</button>
  <p class="muted"><small>Through ${relayHost}, which keeps your account and your machines, and nothing else.</small></p>
</main>
<script>
const say = document.getElementById("say"), go = document.getElementById("go"), first = say.textContent;
const get = (path) => fetch(path).then((r) => r.json()).catch(() => null);
let next, since = 0;
async function look() {
  // One at a time, however often the button is pressed.
  clearTimeout(next);
  // Signed in, agentbook starts again on the account, and for some seconds nothing answers here. The page loads again
  // only once the account's does: too early, an app's web view keeps this page and never tries again.
  const up = await get("/api/health");
  if (up && !up.firstRun) return location.reload();
  const s = up && (await get("/api/first-run/status"));
  if (!s || s.state === "done") {
    since = since || Date.now();
    const late = Date.now() - since > 90e3;
    say.textContent = late ? "agentbook didn't start within 90 seconds." : "Starting agentbook…";
    say.className = late ? "err" : "";
    go.hidden = true;
  } else if (since) {
    // Started again on no account all the same.
    since = 0;
    say.textContent = first;
    say.className = "";
    go.textContent = "Sign in";
    go.hidden = go.disabled = false;
  }
  if (s && s.state === "failed") { say.textContent = s.error; say.className = "err"; go.textContent = "Sign in"; go.disabled = false; return; }
  if (s && s.state === "waiting") {
    // The tab may be closed by now: the button opens the same sign-in again.
    go.textContent = "Reopen sign-in page";
    go.disabled = false;
    say.innerHTML = "Sign in on the page that opened, and add this machine if the code there is <code></code>.";
    say.querySelector("code").textContent = s.code;
  }
  clearTimeout(next);
  next = setTimeout(look, 800);
}
go.onclick = async () => {
  go.disabled = true;
  const r = await fetch("/api/first-run/start", { method: "POST" }).then((r) => r.json()).catch(() => ({ error: "agentbook didn't answer. Try again." }));
  if (r.error) { say.textContent = r.error; say.className = "err"; go.disabled = false; return; }
  say.className = "";
  // The account's page goes on signing in here (web/views/auth/SignIn.tsx), whoever signed in to it first elsewhere.
  try { sessionStorage.setItem("agentbook.first-run", "1"); } catch {}
  // agentbook for Mac opens both a new window and an address that isn't its page's in the browser, and gives back no
  // window: asked for both, it opened two tabs. An address is opened however long the code took.
  if (/\\bagentbook-app\\//.test(navigator.userAgent) || !window.open(r.url, "_blank")) location.href = r.url;
  look();
};
look();
</script>
</body>
</html>
`;

export function serveFirstRun({ port, host = "127.0.0.1", home, root, log, onLinked }: { port: number; host?: string; home: string; root: string; log: Log; onLinked: (home: string) => void }) {
  let state: "idle" | "starting" | "waiting" | "done" | "failed" = "idle";
  let waiting: Waiting | null = null;
  let pending: Promise<Waiting> | null = null;
  let error = "";
  const json = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  const relayHost = new URL(relayUrl()).host;
  // What the browser asked for began here: its own origin, or none (a form a page elsewhere posts has one).
  const sameOrigin = (req: http.IncomingMessage) => (!req.headers.origin || req.headers.origin === `http://${req.headers.host}`) && [undefined, "same-origin", "none"].includes(req.headers["sec-fetch-site"] as string | undefined);
  // Asked by this machine's own name (hostOk): a site whose own name it pointed here (DNS rebinding) is its own origin
  // too, and would get the login's code, for its account.
  const named = [process.env.AGENTBOOK_SERVER_URL];

  // One login at a time: a second click while one waits is the same one.
  function start(): Promise<Waiting> {
    if (pending && (state === "starting" || state === "waiting")) return pending;
    state = "starting";
    error = "";
    return (pending = new Promise((resolve, reject) => {
      relayLogin(["--no-open"], {
        print: () => {},
        home,
        root,
        onCode: (d) => {
          waiting = { url: d.url, code: d.code };
          state = "waiting";
          resolve(waiting);
        },
      }).then(
        (done) => {
          state = "done";
          log(`first run: ${done.login.name} is on its person's account now; agentbook starts again in ${done.home}`);
          // A moment for the page to hear it, then the port goes to agentbook itself.
          setTimeout(() => onLinked(done.home), 600);
        },
        (e) => {
          state = "failed";
          error = e.message;
          waiting = null;
          log(`first run: ${e.message}`);
          reject(e);
        },
      );
    }));
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://x");
    if (!hostOk(req.headers.host, named)) return json(res, 421, { error: "Open this machine's page by its own address: http://127.0.0.1, or localhost." });
    if (url.pathname === "/api/health") return json(res, 200, { ok: true, name: "agentbook", firstRun: true });
    if (url.pathname === "/api/first-run/status") return json(res, 200, { state, ...(waiting ? { code: waiting.code } : {}), ...(error ? { error } : {}) });
    if (url.pathname === "/api/first-run/start") {
      if (req.method !== "POST" || !sameOrigin(req)) return json(res, 403, { error: "Start from this machine's page." });
      return void start().then(
        (w) => json(res, 200, w),
        (e) => json(res, 502, { error: e.message }),
      );
    }
    if (url.pathname.startsWith("/api/")) return json(res, 503, { error: "This machine isn't on an agentbook account yet: sign in on its page, or run agentbook login." });
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'", "x-frame-options": "DENY" });
    res.end(PAGE(relayHost));
  });
  const url = `http://127.0.0.1:${port}`;
  return {
    url,
    listen: () =>
      new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          log(`first run: this machine isn't on an account yet; sign in at ${url}`);
          resolve();
        });
      }),
  };
}
