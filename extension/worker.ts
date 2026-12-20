// One panel per window. Closing the panel ends browser work. No background
// access to pages or agentbook lives in the event worker.
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
