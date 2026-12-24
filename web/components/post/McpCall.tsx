// A call to an MCP server's tool that asks first (ab_mcp), as its question shows it: the tool and whose account, then
// everything the call would send, each argument by its name, as words and not as the JSON it travels in. On the open
// question (Ask.tsx, and the chat's bubble) and on the one you answered (guest-convo.tsx).
import { Fragment } from "react";
import { argLines } from "../../../plugin/shared/mcp-servers.ts";
import type { McpAsked } from "../../../plugin/shared/mcp-servers.ts";

export function McpCall({ call }: { call: McpAsked }) {
  const args = argLines(call.args);
  return (
    <>
      <p className="ask-text">
        <code>{call.tool}</code>
        {call.account ? ` as ${call.account}` : ""}
      </p>
      {args.length ? (
        <dl className="mcp-args">
          {args.map((a) => (
            <Fragment key={a.name}>
              <dt>{a.name}</dt>
              <dd>{a.says}</dd>
            </Fragment>
          ))}
        </dl>
      ) : null}
      {call.more ? <p className="ask-text">{call.more.toLocaleString("en")} more characters aren't shown.</p> : null}
    </>
  );
}
