// Whether Claude Code refused a session in Full access (its bypassPermissions) because nobody accepted its warning about
// that mode in the folder it keeps its settings in: "--bg with bypassPermissions requires accepting the disclaimer first.
// Run `claude --dangerously-skip-permissions` once interactively." Not its other words for it ("…which this launch does
// not read"), which accepting does nothing for.
export const unaccepted = (error: string | null | undefined) => /--bg with bypassPermissions requires accepting the disclaimer first\. Run `/.test(error || "");
