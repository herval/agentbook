// A Hermes home for the channel's tests (hermes-channel.ts, hermes-channel-ui.ts): its database, with the tables and
// columns agentbook reads and one session from its terminal, the environment agentbook runs with, and the stand-in
// gateway (fake-hermes-gateway.py), which logs what it does to gateway.jsonl and what `hermes` was told to calls.jsonl.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));

export function hermesHome(home: string, project: string) {
  const HERMES_HOME = path.join(home, "hermes");
  const FAKE = path.join(home, "fake");
  for (const d of [HERMES_HOME, FAKE, project]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(FAKE, "http"), "");
  fs.writeFileSync(path.join(FAKE, "chart.txt"), "1 2 3\n");
  const db = new DatabaseSync(path.join(HERMES_HOME, "state.db"));
  // (Its stand-in gateway writes there too.)
  db.exec(`PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT, created_source TEXT, chat_id TEXT, title TEXT, title_source TEXT, parent_session_id TEXT, end_reason TEXT,
      started_at REAL, ended_at REAL, last_activity_at REAL, last_activity_description TEXT, cwd TEXT, git_branch TEXT, model TEXT, model_config TEXT,
      message_count INTEGER DEFAULT 0, tool_call_count INTEGER DEFAULT 0, hidden INTEGER DEFAULT 0, archived INTEGER DEFAULT 0, pinned INTEGER DEFAULT 0);
    CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, role TEXT, content TEXT, tool_calls TEXT, tool_call_id TEXT, tool_name TEXT,
      timestamp REAL, finish_reason TEXT, reasoning TEXT, active INTEGER DEFAULT 1, display_kind TEXT, display_metadata TEXT, message_uid TEXT);
    CREATE TABLE session_turn_leases (conversation_id TEXT, holder TEXT, expires_at REAL);
    CREATE TABLE state_meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE session_admissions (seq INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT, principal_id TEXT, target_session_id TEXT);`);
  const ago = Date.now() / 1000 - 600;
  db.prepare("INSERT INTO sessions (id, source, title, started_at, last_activity_at, cwd) VALUES ('cli_1', 'cli', 'Fix the login test', ?, ?, ?)").run(ago, ago, project);
  db.prepare("INSERT INTO messages (session_id, role, content, timestamp) VALUES ('cli_1', 'user', 'Fix the login test', ?)").run(ago);
  const env = { AGENTBOOK_HERMES: "1", AGENTBOOK_HERMES_BIN: path.join(TEST, "fake-hermes.ts"), HERMES_HOME, FAKE_HERMES_DIR: FAKE, AGENTBOOK_HERMES_SYNC_MS: "200", AGENTBOOK_HERMES_GONE_MS: "4000" };
  const lines = (name: string): Json[] => (fs.existsSync(path.join(FAKE, name)) ? fs.readFileSync(path.join(FAKE, name), "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : []);
  const gateway = (stdio: "ignore" | "pipe" = "ignore") => spawn("python3", [path.join(TEST, "fake-hermes-gateway.py")], { env: { ...process.env, ...env, AGENTBOOK_HERMES_SHORT_LIST_S: "1", PYTHONDONTWRITEBYTECODE: "1" }, stdio: ["ignore", stdio, stdio] });
  return { HERMES_HOME, FAKE, PLUGIN: path.join(HERMES_HOME, "plugins", "agentbook"), db, env, lines, gateway };
}
