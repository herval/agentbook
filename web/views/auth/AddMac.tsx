// The page an app on a computer signs in with, on this computer's page: #/add-mac/<hash> in agentbook for Mac's sign-in
// sheet (mac/App/Sources/AddMac.swift), #/add-pc/<hash> in the browser for the app on Windows and Linux
// (desktop/src/signin.rs). Signed out, the page signs in first and comes back here. Then the same pairing as Add this Mac
// in Settings, but the app collects the link with its secret, so nothing opens. Once you've said yes, the Mac's sheet
// closes on agentbook://added; a browser's tab stays, and the PC's app comes to the front.
import { useState } from "react";
import { Pair } from "../../components/people/Phones.tsx";

const AT = /^#\/add-(?:mac|pc)\/([\w-]{43})$/;
export const addMacHash = (hash: string = location.hash): string | null => AT.exec(hash)?.[1] || null;

export function AddMac({ app }: { app: string }) {
  const pc = location.hash.startsWith("#/add-pc/");
  const [added, setAdded] = useState(false);
  return (
    <div className="auth">
      <div className="card auth-card" data-auth={pc ? "pc" : "mac"}>
        <h1>{added ? "PC added" : pc ? "Add this PC" : "Add this Mac"}</h1>
        {added ? <p>Close this tab and go back to the app.</p> : <Pair mac app={app} done={() => (pc ? setAdded(true) : void (location.href = "agentbook://added"))} />}
      </div>
    </div>
  );
}
