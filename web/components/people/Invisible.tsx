// Whether your contacts see you online (server/presence.ts), on your profile: the same on all your machines' pages.
import { useState } from "react";
import { post } from "../../lib/api.ts";
import { setApp, useApp } from "../../lib/store.ts";
import type { AuthInfo } from "../../lib/types.ts";

export function InvisibleSwitch() {
  const on = useApp((s) => !!s.auth.prefs?.invisible);
  // As you set it, until the server has it.
  const [want, setWant] = useState<boolean | null>(null);
  const change = async (invisible: boolean) => {
    setWant(invisible);
    const r = await post<{ prefs: NonNullable<AuthInfo["prefs"]> }>("/api/me/prefs", { invisible });
    if (r.ok) setApp((s) => ({ auth: { ...s.auth, prefs: { ...s.auth.prefs, invisible: r.data.prefs.invisible } } }));
    setWant(null);
  };
  return (
    <label className="switch switch--flush prof-invisible">
      <input type="checkbox" role="switch" checked={want ?? on} disabled={want !== null} onChange={(e) => change(e.target.checked)} />
      <span className="track" aria-hidden="true" />
      <b>Invisible</b>
    </label>
  );
}
