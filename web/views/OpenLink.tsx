// Resolving a canonical shared link (#<kind>/<acct>/<id>[?q]) via GET /api/open/:kind/:acct/:id.
// Redirects in-place (location.replace) when allowed so Back skips the trampoline, or shows a uniform 404 screen.
import { useEffect, useState } from "react";
import { ShellMsg } from "../components/Shell.tsx";
import { followHash, useRoute } from "../lib/route.ts";

const enc = encodeURIComponent;

export function OpenLink() {
  const route = useRoute();
  const [state, setState] = useState<"loading" | "missing">("loading");
  const { kind, acct, id, w, msg, changes } = route;

  useEffect(() => {
    if (!kind || !acct || !id) {
      setState("missing");
      return;
    }
    let cancelled = false;
    setState("loading");
    fetch(`/api/open/${enc(kind)}/${enc(acct)}/${enc(id)}`)
      .then(async (r) => {
        if (cancelled) return;
        if (!r.ok) return setState("missing");
        const body = (await r.json().catch(() => null)) as { href?: string } | null;
        if (cancelled) return;
        if (!body?.href || !body.href.startsWith("#/")) return setState("missing");
        const q = new URLSearchParams();
        if (kind === "page" && w) q.set("w", w);
        if (kind === "thread") {
          if (msg) q.set("msg", msg);
          if (changes) q.set("changes", changes);
        }
        const qs = q.toString();
        const target = qs ? `${body.href}${body.href.includes("?") ? "&" : "?"}${qs}` : body.href;
        history.replaceState(null, "", location.pathname + target);
        followHash();
      })
      .catch(() => {
        if (!cancelled) setState("missing");
      });
    return () => {
      cancelled = true;
    };
  }, [kind, acct, id, w, msg, changes]);

  if (state === "missing") {
    return (
      <ShellMsg>
        <p>Nothing here, or it isn't yours to see.</p>
      </ShellMsg>
    );
  }
  return <ShellMsg back={false}>Opening link…</ShellMsg>;
}
