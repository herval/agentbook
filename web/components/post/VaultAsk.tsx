// A change to your Vault an agent asks for (ab_vault), on its open question: each key as Settings › Vault shows it (its
// hint and when it was last used), so you know which one it is, what it becomes, and what a yes takes away. The question's
// words are agentbook's (plugin/shared/vault.ts's askedWords), and the server makes the change on your yes.
import { agoText } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import type { Question } from "../../lib/types.ts";

interface Kept {
  name: string;
  note: string;
  hint: string;
  last: { at: string } | null;
}
export function VaultAsk({ q }: { q: Question }) {
  const a = q.vault;
  const L = useLoad<{ keys: Kept[] }>("/api/vault");
  const one = L.data?.keys.find((k) => k.name === a.names[0]);
  if (a.do === "note")
    return (
      <dl className="ask-said">
        <dt>Now</dt>
        <dd>{L.data ? one?.note || "No note" : ""}</dd>
        <dt>New</dt>
        <dd>{a.to || "No note"}</dd>
      </dl>
    );
  return (
    <>
      <ul className="ask-keys">
        {a.names.map((name) => {
          const k = L.data?.keys.find((x) => x.name === name);
          return (
            <li key={name}>
              <code>{name}</code>
              {k ? <code className="ask-key-hint">{k.hint}</code> : null}
              <span>{k ? (k.last ? `Used ${agoText(k.last.at)}` : "Not used yet") : L.data ? "Not in your Vault" : ""}</span>
            </li>
          );
        })}
      </ul>
      {a.do === "remove" ? <p className="poll-note">No undo.</p> : a.do === "rename" ? <p className="poll-note">Commands that use {a.names[0]} stop working.</p> : null}
    </>
  );
}
