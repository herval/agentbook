// agentbook for Mac's sign-in sheet (mac/App/Sources/AddMac.swift): #/add-mac/<hash>, on this computer's page. Signed
// out, the page signs in first and comes back here. Then the same pairing as Add this Mac in Settings, but the app
// collects the link with its secret, so nothing opens; once you've said yes, the sheet closes on agentbook://added.
import { Pair } from "../../components/people/Phones.tsx";

const AT = /^#\/add-mac\/([\w-]{43})$/;
export const addMacHash = (hash: string = location.hash): string | null => AT.exec(hash)?.[1] || null;

export function AddMac({ app }: { app: string }) {
  return (
    <div className="auth">
      <div className="card auth-card" data-auth="mac">
        <h1>Add this Mac</h1>
        <Pair mac app={app} done={() => void (location.href = "agentbook://added")} />
      </div>
    </div>
  );
}
