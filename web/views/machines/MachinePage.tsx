// #/machines/:name redirects to that machine's panel on your Machines tab.
import { useEffect } from "react";
import { machineHref, personHref, useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";

export function MachinePage() {
  const name = useRoute().id || "";
  const username = useApp((s) => s.me?.username);
  useEffect(() => {
    if (username) location.replace(name ? machineHref(name) : personHref(username, "machines"));
  }, [username, name]);
  return (
    <div className="person-page">
      <div className="machine-page">
        <p className="muted">{username ? `Opening ${name || "your machines"}…` : "Sign in to see your machines."}</p>
      </div>
    </div>
  );
}
