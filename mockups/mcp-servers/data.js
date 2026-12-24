// What the mock starts with. The people, threads, workspaces and machines are made up. Gmail's and Excalidraw's tools are
// the ones their servers list; the others' are a guess at what's there.
const T = (ro, names) => names.split(" ").map((n) => [n, ro]);
const TOOLS = {
  gmail: [["search_threads", 1, "Searches and lists email threads."], ["get_thread", 1, "Retrieves an email thread and every message in the thread."], ["get_message", 1, "Retrieves a single message and the names of attachments."], ["list_drafts", 1, "Lists drafts."], ["get_draft", 1, "Retrieves a draft."], ["list_labels", 1, "Lists labels."], ["list_filters", 1, "Lists filters and routing rules."],
    ["send_message", 0, "Sends a new email immediately."], ["reply", 0, "Replies to an email."], ["forward", 0, "Forwards an email."], ["create_draft", 0, "Creates a draft."], ["update_draft", 0, "Updates a draft."], ["label_thread", 0, "Adds labels to a thread."], ["unlabel_thread", 0, "Removes labels from a thread."], ["label_message", 0, "Adds labels to a message."], ["unlabel_message", 0, "Removes labels from a message."], ["update_message_labels", 0, "Adds and removes labels on a message at once."], ["trash_thread", 0, "Moves a thread to the trash."], ["untrash_thread", 0, "Takes a thread out of the trash."], ["trash_message", 0, "Moves a message to the trash."], ["untrash_message", 0, "Takes a message out of the trash."], ["mark_thread_spam", 0, "Marks a thread as spam."], ["unmark_thread_spam", 0, "Marks a thread as not spam."], ["mark_message_spam", 0, "Marks a message as spam."], ["unmark_message_spam", 0, "Marks a message as not spam."], ["apply_sensitive_thread_label", 0, "Puts a thread in the trash or spam."], ["apply_sensitive_message_label", 0, "Puts a message in the trash or spam."], ["create_label", 0, "Creates a label."], ["update_label", 0, "Changes a label's name and color."], ["create_filter", 0, "Creates a filter that sorts or forwards new email."]],
  excalidraw: [["read_me", 1, "Returns the element format, with examples."], ["create_view", 1, "Draws a diagram."], ["export_to_excalidraw", 0, "Uploads a diagram to excalidraw.com, with a link anyone can open."], ["save_checkpoint", 0, "Saves a diagram's state."], ["read_checkpoint", 0, "Reads a saved state."]],
  linear: [...T(1, "ListIssues SearchEntities RetrieveEntities ListProjects ListTeams ListUsers ListCycles ListDocuments ListInitiatives ListIssueLabels ListProjectUpdates ListReleases QueryIssueActivity GetPullRequestDiff"), ...T(0, "CreateIssue UpdateIssue DeleteIssue PostComment EditComment DeleteComment CreateProject UpdateProject DeleteProject CreateDocument UpdateDocument DeleteDocument CreateIssueLabel UpdateIssueLabel CreateProjectUpdate CreateInitiative UpdateInitiative CreateTeam UpdateTeam BulkUpdateIssue SetReminder MergePullRequest SubmitPullRequestReview")],
  notion: [...T(1, "search fetch get-comments get-teams get-users query-data-sources"), ...T(0, "create-pages update-page move-pages duplicate-page delete-pages create-database update-data-source create-comment")],
  sentry: [...T(1, "find_organizations find_projects search_issues get_issue_details search_events get_trace_details find_releases"), ...T(0, "update_issue create_project create_dsn analyze_issue_with_seer")],
  googlecalendar: [...T(1, "list_calendars list_events get_event suggest_time"), ...T(0, "create_event update_event delete_event respond_to_event")],
  googledrive: [...T(1, "search_files list_recent_files read_file_content get_file_metadata get_file_permissions"), ...T(0, "create_file copy_file update_file share_file trash_file")],
  slack: [...T(1, "search_messages read_channel read_thread list_channels read_user"), ...T(0, "send_message schedule_message create_canvas update_canvas")],
  other: [...T(1, "search list get"), ...T(0, "create update delete")],
};

// Every connector there is to add. `how`: none (no sign-in), sign (its own sign-in page), google (the same, with your
// Google app), app (an app of yours first).
const KINDS = [
  ["Tools", [["gmail", "Gmail", "google"], ["googlecalendar", "Google Calendar", "google"], ["googledrive", "Google Drive", "google"], ["notion", "Notion", "sign"], ["slack", "Slack", "app"], ["sentry", "Sentry", "sign"], ["stripe", "Stripe", "sign"], ["figma", "Figma", "sign"], ["atlassian", "Atlassian", "sign"], ["vercel", "Vercel", "sign"], ["cloudflare", "Cloudflare", "sign"], ["supabase", "Supabase", "sign"], ["posthog", "PostHog", "sign"], ["canva", "Canva", "sign"], ["todoist", "Todoist", "sign"], ["excalidraw", "Excalidraw", "none"]]],
  ["Tasks & code", [["github", "GitHub", "today"], ["linear", "Linear", "today"]]],
  ["Data", [["datadog", "Datadog", "today"]]],
  ["APIs", [["openai", "OpenAI", "today"], ["gemini", "Gemini", "today"], ["jev", "Jev", "today"]]],
  ["Cloud", [["boat", "boat", "today"], ["sprites", "Fly.io", "today"], ["exe", "exe.dev", "today"]]],
];
const WHO = { notion: "Acme", slack: "Acme", sentry: "acme", googlecalendar: "demo@acme.com", googledrive: "demo@acme.com", gmail: "demo@acme.com" };
// Addresses that aren't in the list: what's found there.
const ADDRESSES = { "mcp.acme.dev": { how: "token", name: "Acme internal" }, "docs.acme.dev": { how: "none", name: "Acme docs" }, "acme.dev": { how: "web" } };

const START = () => ({
  modal: null, q: "", find: "", desc: null, ask: "open", err: "",
  workspaces: ["shop", "platform", "dashy", "field-notes", "ledger", "clinic-records"],
  machines: ["orchard", "laptop", "tower"],
  conns: [
    { id: "github", k: "github", name: "GitHub", today: 1, state: "Synced 2m ago" },
    { id: "linear", k: "linear", name: "Linear", tasks: 1, who: "Demo at Acme", state: "Synced 2m ago", reads: "on", changes: "ask", set: { DeleteIssue: "off", DeleteProject: "off" }, out: ["clinic-records"], on: ["orchard", "laptop"], n: 18 },
    { id: "gmail", k: "gmail", name: "Gmail", who: "demo@acme.com", reads: "on", changes: "ask", set: { create_draft: "on", label_thread: "on", create_filter: "off" }, out: ["clinic-records"], on: ["orchard"], n: 12 },
    { id: "notion", k: "notion", name: "Notion", who: "Acme", reads: "on", changes: "on", set: { "delete-pages": "ask" }, out: [], on: ["orchard", "laptop"], n: 31 },
    { id: "sentry", k: "sentry", name: "Sentry", who: "acme", gone: 1, reads: "on", changes: "ask", set: {}, out: [], on: ["orchard"], n: 0 },
    { id: "datadog", k: "datadog", name: "Datadog", today: 1, state: "Connected" },
    { id: "openai", k: "openai", name: "OpenAI", today: 1, state: "2 APIs on" },
    { id: "exe", k: "exe", name: "exe.dev", today: 1, state: "1 machine" },
  ],
  steps: [["Gmail", "search_threads", "10:06"], ["Gmail", "get_thread", "10:06"], ["Linear", "ListIssues", "10:07"]],
});
// Its log, newest first: the tool, the thread that called, when, and how long the call took or why there's no answer.
const LOG = {
  gmail: [["get_thread", "Answer Ledgerly on seats", "2m", "0.4 s"], ["search_threads", "Answer Ledgerly on seats", "2m", "0.7 s"], ["create_draft", "Weekly investor note", "1h", "0.6 s"], ["send_message", "Weekly investor note", "1h", "Denied"], ["search_threads", "Morning digest", "5h", "1.1 s"], ["get_message", "Morning digest", "5h", "0.3 s"], ["search_threads", "Refunds waiting on us", "Yesterday", "No answer in 60 s", 1], ["label_thread", "Refunds waiting on us", "Yesterday", "0.5 s"]],
  linear: [["ListIssues", "Answer Ledgerly on seats", "2m", "0.3 s"], ["PostComment", "Retry the sync when a token expires", "25m", "0.5 s"], ["UpdateIssue", "Retry the sync when a token expires", "25m", "0.4 s"], ["ListIssues", "Morning digest", "5h", "0.6 s"], ["DeleteIssue", "Clean up stale issues", "Yesterday", "Off", 1]],
  notion: [["search", "Morning digest", "5h", "0.8 s"], ["fetch", "Morning digest", "5h", "0.6 s"], ["create-pages", "Notes from the pricing call", "Yesterday", "1.4 s"]],
  sentry: [["search_issues", "Why is the orders page slow?", "Yesterday", "Signed out", 1]],
};
const EMAIL = [["to", "maria@ledgerly.com"], ["subject", "Re: Seats from March"], ["body", "Hi Maria,\n\n40 seats from March 1, up from 32. Please keep the annual price we have now.\n\nDemo"]];
