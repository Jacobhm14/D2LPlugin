import { watchOwnChanges } from "./lib/storage";
import { loadSyncState, syncNow } from "./lib/sync";

// Clicking the toolbar icon opens the side panel.
const openOnClick = () => void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
chrome.runtime.onInstalled.addListener(openOnClick);
chrome.runtime.onStartup.addListener(openOnClick);

// The panel syncs while it's open. This sends what changed just before it closed. An alarm, because Chrome
// may stop this script before a timer runs out.
const SYNC = "sync";
watchOwnChanges(() => {
  void loadSyncState().then(({ on }) => {
    if (on) void chrome.alarms.create(SYNC, { delayInMinutes: 0.5 });
  });
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SYNC) return syncNow();
});
