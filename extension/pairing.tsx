import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { BrowserHome } from "../plugin/shared/browser.ts";
import type { ChromeAccount, PairProgress } from "../plugin/shared/chrome.ts";
import { qrCode, qrPath } from "../web/lib/qr.ts";
import { accountAt, activeHub, begin, bookOrigin, finish, forget, grant, hostAccess, onHub, pairing, profileFrom, result, saved, showHub } from "./account.ts";
import type { Credential, Profile } from "./account.ts";
import { Book, BookError } from "./connection.ts";
import { homeTab, lastThread } from "./home.ts";
import { Brand, Icon } from "./parts.tsx";
import { Edition, useEdition, watchAppearance } from "./theme.ts";
import { useShown } from "./use-tabs.ts";

// `tab`: the panel's own, in `windowId`. `last`: the thread a panel had there before.
export interface Connection { book: Book; home: BrowserHome; tab: number; windowId: number; last?: string }
type Pair = Awaited<ReturnType<typeof begin>>;
type Gate = (session: Connection, disconnect: (e?: Error) => void) => ReactNode;
const local = "http://127.0.0.1:4310";

// All tabs share the same profile. A local disconnect or remote removal
// ends active panels (and the worker) even while a different tab is in front.
export function Pairing({ children }: { children: Gate }) {
  const [windowId, setWindow] = useState<number>();
  const [session, setSession] = useState<Connection>();
  const [retry, setRetry] = useState<Book>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const version = useRef(0);
  // The window the tab is in now: the person can move a tab to another.
  const at = useRef<number>(undefined);

  async function restore(profile: Profile, ask = false) {
    const own = ++version.current;
    const book = new Book(profile, at.current!);
    const tab = homeTab();
    setBusy(true);
    setRetry(book);
    setError("");
    try {
      if (ask ? !await grant(book.origin) : !await chrome.permissions.contains(hostAccess(book.origin))) {
        throw new Error("Agentbook site access removed.");
      }
      const [home, last] = await Promise.all([book.home(), lastThread(tab, profile.id)]);
      if (own === version.current) {
        const windowId = at.current!;
        setSession({ book: new Book(profile, windowId), home, tab, windowId, last });
        setRetry(undefined);
      }
    } catch (e) {
      if (own === version.current) setError(e.message);
    } finally {
      if (own === version.current) setBusy(false);
    }
  }
  useEffect(() => {
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== "local" || !changes.connection || !at.current) return;
      version.current++;
      setSession(undefined);
      setRetry(undefined);
      setBusy(false);
      setError("");
      const next = profileFrom(changes.connection.newValue);
      if (next) void restore(next);
    };
    const moved = (tab: number, { newWindowId }: chrome.tabs.OnAttachedInfo) => {
      if (tab !== homeTab()) return;
      at.current = newWindowId;
      setWindow(newWindowId);
      setRetry(b => b && new Book(b, newWindowId));
      setSession(s => s && { ...s, book: new Book(s.book, newWindowId), windowId: newWindowId });
    };
    chrome.storage.onChanged.addListener(changed);
    chrome.tabs.onAttached.addListener(moved);
    void (async () => {
      at.current = (await chrome.tabs.get(homeTab())).windowId;
      setWindow(at.current);
      const profile = await saved();
      if (profile) await restore(profile);
      else setBusy(false);
    })().catch(e => { setError(e.message); setBusy(false); });
    return () => {
      chrome.storage.onChanged.removeListener(changed);
      chrome.tabs.onAttached.removeListener(moved);
    };
  }, []);

  const disconnect = (e?: Error) => {
    if (!session) return;
    const { book } = session;
    if (e) {
      setSession(undefined);
      setError(e.message);
      if (!(e instanceof BookError && e.status === 401)) setRetry(book);
      return;
    }
    setBusy(true);
    void book.disconnect().catch(e => {
      setSession(undefined);
      setRetry(book);
      setError(e.message);
    }).finally(() => setBusy(false));
  };
  const book = session?.book;
  const theme = useEdition(session?.home.theme);
  useEffect(() => {
    if (!book) return;
    let closed = false;
    let checking = false;
    let changed = false;
    let timer: ReturnType<typeof setTimeout>;
    function schedule(ms: number) {
      clearTimeout(timer);
      timer = setTimeout(check, ms);
    }
    async function check() {
      checking = true;
      changed = false;
      try {
        const { theme } = await book!.request<Pick<BrowserHome, "theme">>({ op: "check" });
        if (!closed) setSession(s => !s || s.book !== book || s.home.theme === theme ? s :
          { ...s, home: { ...s.home, theme } });
      } catch (e) { if (!closed && e.status === 401) disconnect(e); }
      checking = false;
      if (!closed) schedule(changed ? 150 : 10000);
    }
    const stop = watchAppearance(book, () => {
      // Coalesce hints from multiple tabs without postponing the account check.
      if (changed) return;
      changed = true;
      if (!checking) schedule(150);
    });
    schedule(10000);
    return () => { closed = true; clearTimeout(timer); stop(); };
  }, [book]);

  if (session) return <Edition.Provider value={theme}>{children(session, disconnect)}</Edition.Provider>;
  return <>
    <Brand />
    <main className="pairing">
      {busy || !windowId ? <div className="connect" role="status">{error || "Connecting…"}</div> : retry ?
        <div className="connect">
          <h1>{new URL(retry.origin).host}</h1>
          <div role="alert">{error}</div>
          <button className="primary" onClick={() => restore(retry, true)}>Reconnect</button>
          <button onClick={() => forget(retry.id)}>Forget on Chrome</button>
        </div> : <Connect windowId={windowId} />}
    </main>
  </>;
}

function Connect({ windowId }: { windowId: number }) {
  const [origin, setOrigin] = useState(local);
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [account, setAccount] = useState<ChromeAccount>();
  const [phone, setPhone] = useState<Pair>();
  const [login, setLogin] = useState(false);
  const shown = useShown();
  const looked = useRef(false);

  async function inspect(address: string, ask: boolean) {
    setBusy(true);
    setError("");
    setLogin(false);
    setAccount(undefined);
    try {
      const url = bookOrigin(address.trim());
      if (ask && !await grant(url)) throw new Error("Chrome denied site access.");
      setOrigin(url);
      setEdit(false);
      setAccount(await accountAt(url, windowId));
    } catch (e) {
      setLogin(e.status === 401);
      if (e.status !== 401) setError(e.message);
    } finally { setBusy(false); }
  }
  // Once the person sees the panel: looking for the account can open a tab, and every tab's panel gets here at once
  // when Chrome is disconnected.
  useEffect(() => {
    if (!shown || looked.current) return;
    looked.current = true;
    void (async () => {
      const active = await activeHub(windowId).catch(() => undefined);
      const { origin: previous } = await chrome.storage.local.get("origin");
      if (active) return inspect(active, false);
      if (typeof previous === "string") {
        const address = bookOrigin(previous);
        if (await chrome.permissions.contains(hostAccess(address))) return inspect(address, false);
        setOrigin(address);
      }
      setEdit(true);
      setBusy(false);
    })().catch(() => { setBusy(false); setEdit(true); });
  }, [windowId, shown]);

  async function connect(way: "tab" | "phone") {
    setBusy(true);
    setError("");
    let request: Pair | undefined;
    try {
      const address = bookOrigin(origin.trim());
      if (!await grant(address)) throw new Error("Chrome denied site access.");
      request = await begin(address, way);
      if (way === "phone") {
        if (!request.link) throw new Error("No QR code from Agentbook.");
        setOrigin(address);
        setPhone(request);
        return;
      }
      if (!account) throw new Error("Sign in to Agentbook.");
      const approval = result<ChromeAccount>(await onHub(address, windowId, {
        op: "authorize", origin: address, user: account.user, username: account.username, id: request.id,
      }));
      if (approval.user !== account.user) throw new Error("Account changed. Connect again.");
      await finish(request.credential, account.user);
    } catch (e) {
      if (request) cancel(request.credential);
      if (e.status === 401 || e.status === 403) { setAccount(undefined); setLogin(true); }
      setError(e.message);
    } finally { setBusy(false); }
  }

  if (phone) return <Phone request={phone} back={() => setPhone(undefined)} renew={() => { setPhone(undefined); void connect("phone"); }} />;
  if (busy) return <div className="connect" role="status">Connecting…</div>;
  const mobile = <button type="button" className="outline" onClick={() => connect("phone")}><Icon name="phone" />Use phone</button>;
  return edit ? <form className="connect" onSubmit={event => { event.preventDefault(); void inspect(origin, true); }}>
    <label htmlFor="origin">Agentbook URL</label>
    <input id="origin" type="url" required value={origin} onChange={e => { setOrigin(e.target.value); setError(""); setAccount(undefined); }} autoComplete="off" spellCheck={false} placeholder="https://brick.example" />
    {error && <div role="alert">{error}</div>}
    <button className="primary">Use address</button>
    {mobile}
  </form> : <div className="connect">
    <Icon name="screen" />
    <h1>Connect Chrome</h1>
    <button className="address" aria-label="Edit address" onClick={() => { setEdit(true); setError(""); }}>{new URL(origin).host}<Icon name="edit" /></button>
    {error && <div role="alert">{error}</div>}
    {account && <button className="primary" onClick={() => connect("tab")}>Continue as @{account.username}</button>}
    {login && <button className="primary" onClick={() => showHub(origin, windowId)}>Open Agentbook<Icon name="open" /></button>}
    {!account && <button className={login ? "outline" : "primary"} onClick={() => inspect(origin, true)}>{login ? "Check account" : "Try again"}</button>}
    {mobile}
  </div>;
}

function cancel(credential: Credential) {
  void pairing(credential, { op: "cancel" }).catch(() => {});
}

function Phone({ request, back, renew }: { request: Pair; back: () => void; renew: () => void }) {
  const { credential, link, until } = request;
  const [status, setStatus] = useState<PairProgress>({ state: "waiting" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const finishing = useRef(false);
  const seconds = () => Math.max(0, Math.ceil((Date.parse(until) - Date.now()) / 1000));
  const [left, setLeft] = useState(seconds);
  const qr = useMemo(() => qrPath(qrCode(link!)), [link]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await pairing<PairProgress>(credential, { op: "poll" });
        if (stopped) return;
        setError("");
        setStatus(next);
        if (next.state === "over" || next.state === "approved") return;
      } catch (e) {
        if (stopped) return;
        setError(e.message);
      }
      if (seconds()) timer = setTimeout(poll, 1000);
    }
    void poll();
    const tick = setInterval(() => setLeft(seconds()), 1000);
    const leave = () => { if (!finishing.current) cancel(credential); };
    window.addEventListener("pagehide", leave, { once: true });
    return () => {
      stopped = true;
      clearInterval(tick);
      clearTimeout(timer);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [request]);

  async function confirm(user: string) {
    setBusy(true);
    finishing.current = true;
    try { await finish(credential, user); }
    catch (e) { finishing.current = false; setError(e.message); setBusy(false); }
  }
  const expired = !left || status.state === "over";
  return <div className="connect phone">
    {expired ? <>
      <h1>{left ? "Pairing ended" : "Code expired"}</h1>
      <button className="primary" disabled={busy} onClick={renew}>New code</button>
    </> : <>
      <h1>{status.state === "waiting" ? "Scan with Agentbook" : status.state === "asking" ? "Check the number" : "Connect Chrome"}</h1>
      <div className="address">{new URL(credential.origin).host}</div>
      {status.state === "waiting" && <svg className="qr" viewBox={"0 0 " + qr.size + " " + qr.size} role="img" aria-label="Pairing code">
        <path d={qr.path} />
      </svg>}
      {status.state === "asking" && <output>{status.number.slice(0, 3)} {status.number.slice(3)}</output>}
      {status.state === "approved" && <button disabled={busy} className="primary" onClick={() => confirm(status.user)}>Continue as @{status.username}</button>}
      <div className="expires"><Icon name="clock" />{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</div>
    </>}
    {error && <div role="alert">{error}</div>}
    <button disabled={busy} onClick={back}>{status.state === "waiting" || expired ? "Back" : "Cancel"}</button>
  </div>;
}
