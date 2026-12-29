// What Vault's keys are (design/vault.md), as the server, agentbook-cli and the page each need it: what a name may be,
// how big a value and a note may be, a `.env` read as keys, and what's shown of a value that's never shown again.

// A key's name, as an environment variable: capitals, digits and _, not starting with a digit.
export const NAME_RE = /^[A-Z_][A-Z0-9_]*$/;
export const NAME_MAX = 64;
// A PEM private key or a service account's JSON fits.
export const VALUE_MAX = 64 * 1024;
export const NOTE_MAX = 300;
// How many keys one person keeps.
export const KEYS_MAX = 500;
// Values shorter than this aren't masked in what a command prints: they'd eat ordinary words.
export const MASK_MIN = 8;

// Names a command's environment needs as they are, which a key mustn't take over: the shell's, the system's, and
// agentbook's own.
const TAKEN = new Set(["PATH", "HOME", "SHELL", "USER", "LOGNAME", "PWD", "OLDPWD", "TMPDIR", "TERM", "LANG", "IFS", "PS1", "PS2", "PS4", "ENV", "BASH_ENV", "CDPATH", "NODE_OPTIONS", "NODE_PATH", "PYTHONPATH", "PYTHONSTARTUP", "PERL5LIB", "RUBYOPT", "GIT_DIR", "LD_PRELOAD", "LD_LIBRARY_PATH", "SSH_AUTH_SOCK"]);
const TAKEN_START = /^(?:AGENTBOOK_|CLAUDE_|DYLD_|LC_|BASH_FUNC_)/;

// Why a name isn't one Vault takes, or null.
export function nameError(name: unknown): string | null {
  const n = typeof name === "string" ? name : "";
  if (!n) return "A key needs a name.";
  if (n.length > NAME_MAX) return `A key's name is at most ${NAME_MAX} characters.`;
  if (!NAME_RE.test(n)) return `${n.slice(0, NAME_MAX)} isn't a name Vault takes: capitals, digits and _, as an environment variable, not starting with a digit.`;
  if (TAKEN.has(n) || TAKEN_START.test(n)) return `${n} is a name a command needs as it is, so a key can't take it.`;
  return null;
}
// Why a value isn't one Vault keeps, or null.
export function valueError(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return "A key needs a value.";
  if (value.length > VALUE_MAX) return `A key's value is at most ${VALUE_MAX / 1024} KB.`;
  if (value.includes("\0")) return "A key's value can't hold a NUL character: an environment can't carry it.";
  return null;
}

// What's shown of a value once it's saved, so you can tell which key it is without it being readable: its prefix when
// it has one that says what it is (sk_live_, re_, xoxb-), and its last four characters when it's long enough that
// they say nothing about the rest. A URL, its scheme; a PEM key, what it is.
export function hintOf(value: string): string {
  const v = value.trim();
  const pem = /^-----BEGIN ([A-Z0-9 ]+)-----/.exec(v);
  if (pem) return pem[1].toLowerCase();
  if (v.includes("\n")) return `${v.split(/\r?\n/).length} lines`;
  const url = /^([a-z][a-z0-9+.-]{1,20}:\/\/)/i.exec(v);
  if (url) return `${url[1]}••••`;
  let pre = /^[A-Za-z]{2,8}[_-](?:[A-Za-z]{2,7}[_-])?/.exec(v)?.[0] || "";
  if (pre.length * 3 > v.length) pre = "";
  return `${pre}••••${v.length >= 20 ? v.slice(-4) : ""}`;
}

// What stands for a key in what a command prints, and in what goes up to the server.
export const markOf = (name: string) => `[redacted: ${name}]`;

// A `.env` read as keys: NAME=value lines, `export ` before one or not, values bare, 'single-quoted' as they are or
// "double-quoted" with \n and the like, over several lines when quoted; # comments and blank lines skipped. ->
// { keys: [{ name, value }], notes: [what was skipped, and why] }. A name said twice: the last one, as dotenv does.
export function parseEnv(text: string): { keys: { name: string; value: string }[]; notes: string[] } {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const keys = new Map<string, string>();
  const notes: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const at = i + 1;
    const line = lines[i].replace(/^\s*export\s+/, "").trimStart();
    if (!line || line.startsWith("#")) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s?(.*)$/.exec(line);
    if (!m) {
      notes.push(`Line ${at} left out: not NAME=value.`);
      continue;
    }
    const name = m[1];
    let rest = m[2].trimStart();
    let value: string;
    const q = rest[0];
    if (q === '"' || q === "'") {
      // Up to the closing quote, over the lines that follow when it isn't on this one.
      let body = rest.slice(1);
      let close = closing(body, q);
      while (close < 0 && i + 1 < lines.length) {
        body += "\n" + lines[++i];
        close = closing(body, q);
      }
      if (close < 0) {
        notes.push(`Line ${at} left out: ${name} has no closing ${q}.`);
        continue;
      }
      value = body.slice(0, close);
      if (q === '"') value = value.replace(/\\([nrt"\\$])/g, (_, c) => ({ n: "\n", r: "\r", t: "\t" })[c] ?? c);
    } else {
      // A bare value ends at a # with a space before it, as a comment.
      value = rest.replace(/\s+#.*$/, "").trim();
    }
    const bad = nameError(name);
    if (bad) {
      notes.push(`Line ${at} left out. ${bad}`);
      continue;
    }
    if (!value) {
      notes.push(`Line ${at} left out: ${name} has no value.`);
      continue;
    }
    const tooBig = valueError(value);
    if (tooBig) {
      notes.push(`Line ${at} left out: ${name}. ${tooBig}`);
      continue;
    }
    if (keys.has(name)) notes.push(`${name} is there twice: the last one counts.`);
    keys.set(name, value);
  }
  return { keys: [...keys].map(([name, value]) => ({ name, value })), notes };
}
// Where a quoted value's closing quote is, past what's escaped in a double-quoted one: its index, or -1.
function closing(s: string, q: string): number {
  for (let i = 0; i < s.length; i++) {
    if (q === '"' && s[i] === "\\") i++;
    else if (s[i] === q) return i;
  }
  return -1;
}

/* ---------- Claude Code's Bash and Read, with Vault (hooks/hook.ts, design/vault.md step 2) ---------- */

// A word as the shell quotes it: as it is, between single quotes.
export const shellQuote = (s: string): string => `'${String(s).replace(/'/g, `'\\''`)}'`;
// Of these names, the ones a shell command uses as variables: `$NAME`, `${NAME}`, `${NAME:-…}`. A name only written
// (`grep -r OPENAI_API_KEY src`) isn't a use.
export function keyRefs(command: string, names: string[]): string[] {
  const used = new Set<string>();
  for (const m of String(command).matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)) used.add(m[1]);
  return names.filter((n) => used.has(n));
}
// Whether a command goes through Vault already (`agentbook-cli vault run …`), so it's left as it is.
export const runsVault = (command: string): boolean => /\bvault\s+(?:run|mask|env)\b/.test(command);
// A Bash command rewritten to run with keys: in a subshell of the agent's own shell (its aliases and functions, as
// Claude Code gives them), with the keys exported there by `vault env`, which only answers the one-time `once` the hook
// asked for, what it prints, stdout and stderr, through `vault mask`, and then, in the agent's shell, its exit code and
// the folder it ended in, which a trap in the subshell kept, so a `cd` carries on as it would have.
export function vaultShell(command: string, names: string[], cli: string, once: string): string {
  const c = shellQuote(cli);
  return [
    `__ab_f=$(mktemp "\${TMPDIR:-/tmp}/agentbook-vault.XXXXXX") || exit 125`,
    `(`,
    `trap '__ab_r=$?; printf "%s\\n%s\\n" "$__ab_r" "$PWD" >"$__ab_f"' EXIT`,
    `__ab_e=$(${c} vault env --once ${shellQuote(once)}) || exit 125`,
    `eval "$__ab_e"; unset __ab_e`,
    command,
    `) 2>&1 | ${c} vault mask ${names.join(" ")}`,
    `{ IFS= read -r __ab_r; IFS= read -r __ab_d; } <"$__ab_f" 2>/dev/null; rm -f "$__ab_f"`,
    `[ -n "$__ab_d" ] && cd "$__ab_d"`,
    `(exit "\${__ab_r:-0}")`,
  ].join("\n");
}
// A key's export, as `vault env` prints it for that subshell's eval.
export const exportLine = (name: string, value: string): string => `export ${name}=${shellQuote(value)}`;

/* ---------- a key an agent asks for (ab_ask, kind "secret") ---------- */

// Its question's key: asking again for the same name replaces the open one, and the page reads the name from it.
export const secretKey = (name: string): string => `vault:${name}`;
export const secretName = (key: string | null | undefined): string => (typeof key === "string" && key.startsWith("vault:") ? key.slice(6) : "");
// What the question says once it's answered, on the page and to the agent.
export const savedAnswer = (name: string): string => `Saved in your Vault as ${name}.`;
// How the agent uses it, as it hears the answer.
export const savedHowTo = (name: string, cli: string): string => `It's never shown to you: use it by name, through \`${cli} vault run ${name} -- COMMAND\` (\`-- bash -c '…"$${name}"…'\` when it goes in an argument). Never print or write it.`;

/* ---------- a change to a key an agent asks for (ab_vault's `change`) ---------- */

// What it asks for: keys removed, or one renamed, given another note, or given a new value (which its person pastes).
// Never made by an agent, nor by its machine: the server makes it when its person says yes on their page.
export interface VaultAsked {
  do: "remove" | "rename" | "note" | "replace";
  names: string[];
  // The new name, or the new note ("" for none).
  to?: string;
}
export const VAULT_CHANGES = ["remove", "rename", "note", "replace"] as const;
// How many keys one question removes.
export const ASK_NAMES_MAX = 8;
// The change as it was asked for, or why it isn't one.
export function vaultAsked(x: unknown): VaultAsked | { error: string } {
  const a = (x && typeof x === "object" ? x : {}) as { do?: unknown; names?: unknown; to?: unknown };
  const what = VAULT_CHANGES.find((d) => d === a.do);
  if (!what) return { error: `A change is one of ${VAULT_CHANGES.join(", ")}.` };
  const names = [...new Set((Array.isArray(a.names) ? a.names : []).map((n) => (typeof n === "string" ? n.trim() : "")))];
  if (!names.length) return { error: "Say which key, by its name, in `names`." };
  const bad = names.map(nameError).find(Boolean);
  if (bad) return { error: bad };
  if (what === "remove") return names.length > ASK_NAMES_MAX ? { error: `Ask to remove at most ${ASK_NAMES_MAX} keys at once.` } : { do: what, names };
  if (names.length > 1) return { error: "Only a removal takes several keys: ask for this one key at a time." };
  if (what === "replace") return { do: what, names };
  // Without what can't be seen, or turns the words around: other agents read a note, and its person reads it to say yes.
  const to = typeof a.to === "string" ? a.to.replace(/[\u200b\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu, "").replace(/\s+/g, " ").trim() : null;
  if (to === null) return { error: `Say the new ${what === "rename" ? "name" : "note"} in \`to\`.` };
  if (what === "note") return to.length > NOTE_MAX ? { error: `A note is at most ${NOTE_MAX} characters.` } : { do: what, names, to };
  const wrong = nameError(to) || (to === names[0] ? `${to} is its name already.` : null);
  return wrong ? { error: wrong } : { do: what, names, to };
}
const listed = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
export const KEEP = "Keep";
// Its question, in agentbook's words and never its agent's, wherever it shows: what a yes does, and the two answers. A
// new value has none: it's pasted in the question's box, as a key an agent asks for is.
export function askedWords(a: VaultAsked): { title: string; preview: string; options: string[] } {
  if (a.do === "remove") return { title: a.names.length > 3 ? `Remove ${a.names.length} keys from your Vault?` : `Remove ${listed(a.names)} from your Vault?`, preview: a.names.length > 3 ? a.names.join("\n") : "", options: ["Remove", KEEP] };
  if (a.do === "rename") return { title: `Rename ${a.names[0]} to ${a.to}?`, preview: "", options: ["Rename", KEEP] };
  if (a.do === "note") return a.to ? { title: `Change the note on ${a.names[0]}?`, preview: a.to, options: ["Change note", KEEP] } : { title: `Clear the note on ${a.names[0]}?`, preview: "", options: ["Clear note", KEEP] };
  return { title: `Replace ${a.names[0]} in your Vault?`, preview: "", options: [] };
}
// What its agent hears once its person answered: made, or not, never "decide yourself".
export function askedHeard(a: VaultAsked, value: string | null): string {
  if (value !== askedWords(a).options[0]) return `Nothing changed in their Vault. Leave ${listed(a.names)} as ${a.names.length > 1 ? "they are" : "it is"}, and don't ask again unless they bring it up.`;
  if (a.do === "remove") return `Done: ${listed(a.names)} ${a.names.length > 1 ? "are" : "is"} no longer in their Vault, and no command gets ${a.names.length > 1 ? "them" : "it"}.`;
  if (a.do === "rename") return `Done: use ${a.to} now. ${a.names[0]} is gone, with no alias.`;
  return `Done: the note on ${a.names[0]} is ${a.to ? "changed" : "cleared"}.`;
}
