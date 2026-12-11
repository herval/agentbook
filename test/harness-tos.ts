// Imported for what it does. Node 24.20's fetch sets a type of service on each new connection before its first request
// (undici's writeH1, socket.setTypeOfService), and on a Mac that throws EINVAL when the other end has already reset the
// connection: a busy agentbook whose queue of connections overflowed, as on a full test run. Nothing can catch it, so
// it ends the process that called fetch: a test, or harness-front.ts, which takes the test's agentbook with it. The
// fetch itself rejects as it should (the connection is gone), so leaving the type of service unset is all that's lost.
// Node 23 and 26 don't do it. agentbook's own processes go on through it (server/main.ts, plugin/cli/crash.ts).

import net from "node:net";

type WithTos = { setTypeOfService?: (this: net.Socket, tos: number) => net.Socket };
const proto = net.Socket.prototype as unknown as WithTos;
const set = proto.setTypeOfService;
if (set) {
  proto.setTypeOfService = function (tos) {
    try {
      return set.call(this, tos);
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === "EINVAL") return this;
      throw e;
    }
  };
}
