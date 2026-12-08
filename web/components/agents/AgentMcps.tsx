// An agent's MCP servers (its page's MCP tab, yours only): each server its threads had, as its newest thread listed
// it, most used first. How many tools it gives (each one costs context), how often its threads called them, and
// whether it needs signing in, couldn't connect (and why), was still connecting, had gone, or is only in its settings.
// Every runtime that can lists them the same way (plugin/shared/mcps.ts); `from` says where its runtime's come from.
import type { RuntimeCaps } from "../../../plugin/shared/runtimes.ts";
import { agoText, plural } from "../../lib/format.ts";
import type { AgentMcp } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";

// What a server's state says on its chip, and the chip's look. One that's on has none.
const STATES: Record<string, [string, string]> = {
  auth: ["Needs sign-in", "chip--sun"],
  failed: ["Couldn't connect", "chip--off"],
  pending: ["Connecting", ""],
  off: ["Disconnected", "chip--gone"],
  set: ["Configured", ""],
};

// What the list is, by where its runtime's come from.
const NOTES: Record<Exclude<RuntimeCaps["mcps"], false>, (name: string) => string> = {
  connected: (name) => `What ${name}'s threads had, most used first, each as its newest thread listed it.`,
  configured: (name) => `agentbook's, and those ${name}'s settings have for its threads' folders, most used first. A Configured one may not have connected.`,
  handed: (name) => `The servers agentbook hands ${name}'s threads, most used first.`,
};

export function McpTab({ name, mcps, from }: { name: string; mcps: AgentMcp[]; from: Exclude<RuntimeCaps["mcps"], false> }) {
  return (
    <section className="card box">
      <h3>MCP servers</h3>
      {mcps.length ? (
        <>
          <p className="muted skills-note">{NOTES[from](name)}</p>
          <ul className="skills">
            {mcps.map((m) => {
              const st = STATES[m.state];
              const facts = [m.tools ? plural(m.tools, "tool") : null, `in ${plural(m.sessions, "thread")}`, `latest ${agoText(m.seen)}`].filter(Boolean);
              return (
                <li key={m.key}>
                  <div className="skill skill--still">
                    <span className="skill-ico">
                      <Icon name="plug" />
                    </span>
                    <div>
                      <p>
                        <b>{m.name}</b>
                        {st && <span className={`chip ${st[1]}`}>{st[0]}</span>}
                        <span className="skill-used">{m.used ? `Used ${plural(m.used, "time")}` : "Never used"}</span>
                      </p>
                      <small>{facts.join(" · ")}</small>
                      {m.error && <small className="mcp-error">{m.error}</small>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="muted">No MCP servers seen yet. They show up as its threads start their turns.</p>
      )}
    </section>
  );
}
