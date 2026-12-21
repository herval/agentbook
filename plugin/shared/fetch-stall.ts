// Imported first by every entry point that calls fetch: the server, agentbook-cli, the MCP servers, the hooks.
//
// undici 8.8 and 8.9 (Node 26.7 has 8.9) write a request on a kept-alive connection from an unref'd setImmediate. An
// event loop with nothing else to do reaches that only once its poll times out, so on an idle process each call to an
// address fetch already used waited 0.5 to 3 s before it went out (nodejs/undici#5600, fixed in undici 8.10, which
// Node 26.15 has). Every call between agentbook's own processes is such a call. A ref'd no-op immediate, queued as
// the call starts, keeps poll from waiting. Only on the undici that has the stall.

const [major, minor] = (process.versions.undici || "0.0").split(".").map(Number);
export const FETCH_STALLS = major === 8 && minor >= 8 && minor < 10;

if (FETCH_STALLS && !(globalThis.fetch as { unstalled?: boolean }).unstalled) {
  const fetch = globalThis.fetch;
  const unstalled = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    setImmediate(() => {});
    return fetch(input, init);
  }) as typeof fetch & { unstalled?: boolean };
  unstalled.unstalled = true;
  globalThis.fetch = unstalled;
}
