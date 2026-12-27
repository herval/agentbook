// Runs before the demo's page: a stand-in for agentbook for Mac, with four tabs.
if (location.protocol === "http:") {
  const tabs = ["Workbench", "Reliability: platform", "Tasks", "Launch plan"].map((title, i) => ({ id: `t${i}`, title, on: !i, at: "/" }));
  window.agentbookShell = { v: 1, platform: "macos", key: "", request: (t) => Promise.resolve(t === "tabs" ? { tabs, closed: [] } : t === "session" ? null : {}) };
  document.addEventListener("DOMContentLoaded", () => document.documentElement.setAttribute("data-mac-bar", ""));
}
