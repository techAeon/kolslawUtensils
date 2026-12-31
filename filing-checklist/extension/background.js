chrome.sidePanel.setPanelBehavior({openPanelOnActionClick: true});
// Chrome only opens a side panel in direct answer to a click, so this must not wait for anything first.
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message === "open" && sender.tab) chrome.sidePanel.open({windowId: sender.tab.windowId});
});
