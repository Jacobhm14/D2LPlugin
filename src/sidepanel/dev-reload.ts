// Development only (`npm run dev`): picks up new builds without a trip to chrome://extensions.
// Chrome serves an unpacked extension's pages from disk, so UI changes only need the panel to
// refresh. The manifest and background script are read once, so those need a full extension
// reload, which also closes the panel.
import { claudeCallsInFlight } from "../lib/claude";

const POLL_MS = 1000;
// How long Claude must be idle first, so results are saved before the panel refreshes.
const IDLE_MS = 3000;

async function readFromDisk(): Promise<{ page: string; runtime: string | undefined }> {
  const [page, manifest] = await Promise.all([
    fetch(location.href, { cache: "no-store" }).then((r) => r.text()),
    fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" }).then((r) => r.json()),
  ]);
  return { page, runtime: manifest.version_name };
}

export function startDevReload(): void {
  const loadedRuntime = chrome.runtime.getManifest().version_name;
  let loadedPage: string | undefined;
  let previous = "";
  let lastBusy = 0;

  const check = async () => {
    if (claudeCallsInFlight() > 0) lastBusy = Date.now();
    try {
      const disk = await readFromDisk();
      loadedPage ??= disk.page;
      // Act only once two reads agree, so a half-written build is never loaded.
      const current = JSON.stringify(disk);
      const settled = current === previous;
      previous = current;
      if (settled && Date.now() - lastBusy > IDLE_MS) {
        if (disk.runtime !== loadedRuntime) return chrome.runtime.reload();
        if (disk.page !== loadedPage) return location.reload();
      }
    } catch {
      // The build is replacing files; try again on the next tick.
    }
    setTimeout(check, POLL_MS);
  };
  void check();
}
