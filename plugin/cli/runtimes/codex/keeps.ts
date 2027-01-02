// What Codex can remember of a yes, on the approvals that offer it: for this session, or always. Each says what it
// covers, which the card shows beside the buttons, and is left out when the card couldn't say it whole.
import { object, type Obj } from "../../../shared/mcp-app-resource.ts";

export interface Keeps {
  always?: string;
  session?: string;
}

const SAID = 120;
const fits = (s: unknown): s is string => typeof s === "string" && !!s.trim() && s.length <= SAID && !/[\r\n]/.test(s);

// The servers Codex's Computer Use asks through. A yes it remembers is for an app of the Mac's, whichever tool asked.
const COMPUTER_USE = new Set(["cua_repl", "node_repl", "computer-use"]);
const APP_ASKED = /^Allow (?:Computer Use|ChatGPT) to use ["“]?(.+?)["”]?\?$/;

// An MCP server's tool (`_meta.persist`): that tool, whatever it's called with, or an app for Computer Use. Nothing for
// what else Computer Use asks (sending someone a message), whose reach its words don't say.
export function toolKeeps(p: Obj, tool: string): Keeps {
  const { persist, connector_name: connector } = object(p._meta);
  const offers = (how: string) => persist === how || (Array.isArray(persist) && persist.includes(how));
  const app = typeof p.message === "string" ? APP_ASKED.exec(p.message.trim())?.[1] : undefined;
  const covers = COMPUTER_USE.has(p.serverName as string) ? app && `Computer Use action in ${app}` : `${tool} call to ${fits(connector) ? connector.trim() : p.serverName}`;
  if (!covers || covers.length > 200) return {}; // as much as the server takes of it (protocol.ts)
  return { ...(offers("always") ? { always: covers } : {}), ...(offers("session") ? { session: covers } : {}) };
}

// A command as it's typed, of its words: a shell's script alone, as the card shows one (unwrap, items.ts).
function typed(words: unknown): string {
  if (!Array.isArray(words) || !words.length || words.some((w) => typeof w !== "string")) return "";
  if (words.length === 3 && /^(?:\S*\/)?(?:ba|z)?sh$/.test(words[0]) && /^-l?c$/.test(words[1])) return words[2];
  return words.map((w) => (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`)).join(" ");
}

// A shell command, or a connection one makes: what Codex says can be answered (`availableDecisions`), or what its own
// terminal offers when it doesn't say. `decision`: the answer itself, for always.
export function commandKeeps(p: Obj): Keeps & { decision?: unknown } {
  const host = object(p.networkApprovalContext).host;
  const allows = (Array.isArray(p.proposedNetworkPolicyAmendments) ? p.proposedNetworkPolicyAmendments : []).find((a) => object(a).action === "allow");
  const offered: unknown[] = Array.isArray(p.availableDecisions)
    ? p.availableDecisions
    : host
      ? ["acceptForSession", ...(allows ? [{ applyNetworkPolicyAmendment: { network_policy_amendment: allows } }] : [])]
      : p.proposedExecpolicyAmendment && !p.additionalPermissions
        ? [{ acceptWithExecpolicyAmendment: { execpolicy_amendment: p.proposedExecpolicyAmendment } }]
        : [];
  const keeps: Keeps & { decision?: unknown } = {};
  for (const d of offered) {
    if (d === "acceptForSession") {
      if (host ? fits(host) : !p.additionalPermissions) keeps.session = host ? `connection to ${host}` : "run of this command";
      continue;
    }
    const start = typed(object(object(d).acceptWithExecpolicyAmendment).execpolicy_amendment);
    const to = object(object(object(d).applyNetworkPolicyAmendment).network_policy_amendment);
    const covers = fits(start) ? `command starting with ${start}` : to.action === "allow" && fits(to.host) ? `connection to ${to.host}` : "";
    if (covers && !keeps.always) Object.assign(keeps, { always: covers, decision: d });
  }
  return keeps;
}
