import { useEffect, useState } from "preact/hooks";
import { watchOwnChanges } from "../lib/storage";
import { getSyncProgress, loadSyncState, syncNow, watchSyncProgress, watchSyncState, type SyncProgress, type SyncState } from "../lib/sync";

const EVERY_MS = 60_000;
const AFTER_CHANGE_MS = 5_000;

/** Syncs while the panel is open. The background worker sends what changed just before it closed. */
export function useAutoSync(): void {
  useEffect(() => {
    const sync = () => void syncNow();
    const syncIfVisible = () => {
      if (document.visibilityState === "visible") sync();
    };
    // Answers save on every click, so wait for a pause.
    let pause = 0;
    const stopWatching = watchOwnChanges(() => {
      clearTimeout(pause);
      pause = window.setTimeout(sync, AFTER_CHANGE_MS);
    });
    const interval = window.setInterval(syncIfVisible, EVERY_MS);
    document.addEventListener("visibilitychange", syncIfVisible);
    sync();
    return () => {
      stopWatching();
      clearTimeout(pause);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", syncIfVisible);
    };
  }, []);
}

/** The connection to Google Drive, kept up to date. null while loading. */
export function useSyncState(): SyncState | null {
  const [state, setState] = useState<SyncState | null>(null);
  useEffect(() => {
    void loadSyncState().then(setState);
    return watchSyncState(setState);
  }, []);
  return state;
}

/** null when nothing is syncing in this window. */
export function useSyncProgress(): SyncProgress | null {
  const [progress, setProgress] = useState(getSyncProgress);
  useEffect(() => {
    setProgress(getSyncProgress()); // It may have moved on since the first render.
    return watchSyncProgress(setProgress);
  }, []);
  return progress;
}
