// Keeps study sets, progress, tutoring sessions, plans and uploads the same on all of the student's devices.
//
// Each item is one file in Google Drive (see google.ts), marked with the time it last changed. Devices
// compare those times with their own, and the latest change to an item wins. Deleting counts as a change:
// the file stays, empty, so a device that still has the item knows to delete it too.
import { Drive, DriveError, forgetToken, requestToken, SignInNeededError, type DriveFile } from "./google";
import {
  addedKey, ARRIVED, listAdded, loadCollection, locked, stampsKey, SYNCED,
  type Arrived, type Stamps, type SyncedName,
} from "./storage";
import { getInfo, getText, listTextbooks, putBook, removeBook, type StoredBook } from "./textbook-store";

// ---------------- Connection ----------------

export interface SyncState {
  on: boolean;
  /** Kept when syncing is turned off, so turning it back on is one click. */
  clientId: string;
  email?: string;
  /** When everything was last the same here and in Drive. */
  lastSynced?: string;
  error?: string;
  needsSignIn?: boolean;
}

const STATE = "sync";
const OFF: SyncState = { on: false, clientId: "" };

export async function loadSyncState(): Promise<SyncState> {
  return ((await chrome.storage.local.get(STATE))[STATE] as SyncState | undefined) ?? OFF;
}

const patchState = (patch: Partial<SyncState>): Promise<void> =>
  locked(async () => chrome.storage.local.set({ [STATE]: { ...(await loadSyncState()), ...patch } }));

/** Calls back when the connection or the last result changes, in any window. Returns a function that stops it. */
export function watchSyncState(onChange: (state: SyncState) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
    if (changes[STATE]) onChange((changes[STATE].newValue as SyncState | undefined) ?? OFF);
  };
  chrome.storage.local.onChanged.addListener(listener);
  return () => chrome.storage.local.onChanged.removeListener(listener);
}

/**
 * Opens Google's sign-in and turns syncing on. What's already on this device is added to
 * what's in Drive. Rejects with something to show the student if signing in fails.
 */
export async function connect(clientId: string): Promise<void> {
  const { email: last } = await loadSyncState();
  let email: string;
  try {
    await requestToken({ clientId, email: last }, true);
    email = await new Drive({ clientId, email: last }).email();
  } catch (e) {
    throw new Error(describe(e));
  }
  await patchState({ on: true, clientId, email, error: undefined, needsSignIn: false });
  await syncNow();
}

/** Stops syncing here. Nothing is deleted, on this device or any other. */
export async function disconnect(): Promise<void> {
  await patchState({ on: false, email: undefined, lastSynced: undefined, error: undefined, needsSignIn: false });
  await forgetToken();
}

// ---------------- Running ----------------

export interface SyncProgress {
  done: number;
  total: number;
}

let progress: SyncProgress | null = null;
const watchers = new Set<(p: SyncProgress | null) => void>();
function setProgress(p: SyncProgress | null): void {
  progress = p;
  watchers.forEach((w) => w(p));
}

/** Null when nothing is syncing in this window. Until the work is known, the total is 0. */
export const getSyncProgress = (): SyncProgress | null => progress;
export function watchSyncProgress(onChange: (p: SyncProgress | null) => void): () => void {
  watchers.add(onChange);
  return () => void watchers.delete(onChange);
}

/** Syncing was turned off part-way, here or in another window. */
class StoppedError extends Error {}
async function checkStillOn(): Promise<void> {
  if (!(await loadSyncState()).on) throw new StoppedError();
}

let waiting: Promise<void> | null = null;

/** Syncs everything, one window at a time. Never rejects: failures are in the state. Does nothing when it's off. */
export function syncNow(): Promise<void> {
  // One that hasn't started yet will include whatever this call is for.
  waiting ??= navigator.locks.request("sync", async () => {
    await null; // So `waiting` is set before it's cleared, even if the lock was free.
    waiting = null;
    const { on, needsSignIn, clientId, email } = await loadSyncState();
    if (!on || needsSignIn) return;
    setProgress({ done: 0, total: 0 });
    try {
      await syncAll(new Drive({ clientId, email }));
      await checkStillOn();
      await patchState({ lastSynced: new Date().toISOString(), error: undefined });
    } catch (e) {
      if (e instanceof StoppedError) return;
      await patchState({ error: describe(e), needsSignIn: e instanceof SignInNeededError });
    } finally {
      setProgress(null);
    }
  }) as Promise<void>;
  return waiting;
}

function describe(e: unknown): string {
  // What fetch throws when there's no connection.
  if (e instanceof TypeError) return "Google Drive can't be reached. Your changes are safe here and will sync when you're back online.";
  return e instanceof Error ? e.message : String(e);
}

// ---------------- What's on this device ----------------

/** What items stored before syncing existed count as: older than any change since. */
const UNSTAMPED = 1;

interface Local {
  stamp: number;
  /** False once deleted. */
  present: boolean;
}

const loadStamps = async (name: SyncedName): Promise<Stamps> =>
  ((await chrome.storage.local.get(stampsKey(name)))[stampsKey(name)] as Stamps | undefined) ?? {};

async function storedIds(name: SyncedName): Promise<string[]> {
  if (name === "addedSources") return listAdded();
  if (name === "textbooks") return (await listTextbooks()).map((b) => b.id);
  return Object.keys(await loadCollection(name));
}

const listLocal = (name: SyncedName): Promise<Map<string, Local>> =>
  locked(async () => {
    const items = new Map<string, Local>();
    for (const [id, stamp] of Object.entries(await loadStamps(name))) items.set(id, { stamp, present: false });
    for (const id of await storedIds(name)) items.set(id, { stamp: items.get(id)?.stamp ?? UNSTAMPED, present: true });
    return items;
  });

/** An item as it is now, with its time. The value is undefined if it was deleted. */
const readLocal = (name: SyncedName, id: string): Promise<{ stamp: number; value: unknown }> =>
  locked(async () => {
    const stamp = (await loadStamps(name))[id] ?? UNSTAMPED;
    if (name === "addedSources") return { stamp, value: (await chrome.storage.local.get(addedKey(id)))[addedKey(id)] };
    if (name !== "textbooks") return { stamp, value: (await loadCollection(name))[id] };
    const [info, text] = [await getInfo(id), await getText(id)];
    return { stamp, value: info && text && ({ info, text } satisfies StoredBook) };
  });

interface Arrival {
  id: string;
  stamp: number;
  /** Undefined if it was deleted. */
  value: unknown;
}

/** Stores items from other devices, except where this device has changed the item since they were compared. */
const applyArrivals = (name: SyncedName, arrivals: Arrival[]): Promise<void> =>
  locked(async () => {
    const stamps = await loadStamps(name);
    const newer = arrivals.filter((a) => a.stamp > (stamps[a.id] ?? 0));
    if (!newer.length) return;
    const write: Record<string, unknown> = {};
    const collection = name === "addedSources" || name === "textbooks" ? null : await loadCollection(name);
    if (collection) write[name] = collection;
    for (const { id, stamp, value } of newer) {
      stamps[id] = stamp;
      if (collection) {
        if (value === undefined) delete collection[id];
        else collection[id] = value;
      } else if (name === "addedSources") {
        if (value === undefined) await chrome.storage.local.remove(addedKey(id));
        else write[addedKey(id)] = value;
      } else {
        if (value === undefined) await removeBook(id);
        else await putBook(value as StoredBook);
      }
    }
    const arrived: Arrived = { name, ids: newer.map((a) => a.id), key: crypto.randomUUID() };
    await chrome.storage.local.set({ ...write, [stampsKey(name)]: stamps, [ARRIVED]: arrived });
  });

// ---------------- What's in Drive ----------------

interface Remote {
  fileId: string;
  stamp: number;
  deleted: boolean;
}

const fileName = (name: SyncedName, id: string) => `${name}/${id}`;

function indexFiles(files: DriveFile[]) {
  const remote = new Map<string, Remote>();
  const extra: string[] = [];
  // Two devices can add the same item at once. Sorting makes every device keep the same one.
  for (const f of [...files].sort((a, b) => a.id.localeCompare(b.id))) {
    const r: Remote = { fileId: f.id, stamp: Number(f.appProperties?.stamp) || 0, deleted: f.appProperties?.deleted === "true" };
    const other = remote.get(f.name);
    if (other && other.stamp >= r.stamp) {
      extra.push(f.id);
      continue;
    }
    if (other) extra.push(other.fileId);
    remote.set(f.name, r);
  }
  return { remote, extra };
}

// ---------------- Comparing ----------------

const AT_ONCE = 4;

/** Trouble with one item shouldn't hold up the rest. Anything else would only fail again. */
const onlyThisItem = (e: unknown) => e instanceof SyntaxError || (e instanceof DriveError && [400, 404, 413].includes(e.status));

async function syncAll(drive: Drive): Promise<void> {
  const { remote, extra } = indexFiles(await drive.list());

  const plans: { name: SyncedName; pull: { id: string; from: Remote }[]; push: string[] }[] = [];
  for (const name of SYNCED) {
    const local = await listLocal(name);
    const ids = new Set(local.keys());
    for (const file of remote.keys()) if (file.startsWith(`${name}/`)) ids.add(file.slice(name.length + 1));
    const plan = { name, pull: [] as { id: string; from: Remote }[], push: [] as string[] };
    for (const id of ids) {
      const here = local.get(id);
      const there = remote.get(fileName(name, id));
      if (there && there.stamp > (here?.stamp ?? 0)) plan.pull.push({ id, from: there });
      // Something deleted before it was ever uploaded doesn't need a file to say so.
      else if (here && here.stamp > (there?.stamp ?? 0) && (here.present || there)) plan.push.push(id);
    }
    plans.push(plan);
  }

  const p = { done: 0, total: plans.reduce((n, { pull, push }) => n + pull.length + push.length, 0) };
  setProgress({ ...p });
  let failed: unknown;
  const each = <T>(items: T[], run: (item: T) => Promise<void>) =>
    inParallel(items, async (item) => {
      await checkStillOn();
      try {
        await run(item);
      } catch (e) {
        if (!onlyThisItem(e)) throw e;
        failed ??= e;
      }
      setProgress({ done: ++p.done, total: p.total });
    });

  for (const { name, pull, push } of plans) {
    const big = name === "addedSources" || name === "textbooks";
    const arrivals: Arrival[] = [];
    try {
      await each(pull, async ({ id, from }) => {
        const arrival = { id, stamp: from.stamp, value: from.deleted ? undefined : await drive.read(from.fileId) };
        if (big) await applyArrivals(name, [arrival]);
        else arrivals.push(arrival);
      });
    } finally {
      // A collection is stored as a whole, so its items are added together, even if some didn't make it.
      if (arrivals.length) await applyArrivals(name, arrivals);
    }
    await each(push, async (id) => {
      const { stamp, value } = await readLocal(name, id);
      await drive.write({
        fileId: remote.get(fileName(name, id))?.fileId,
        name: fileName(name, id),
        appProperties: { stamp: String(stamp), deleted: String(value === undefined) },
        content: value ?? null,
      });
    });
  }
  await each(extra, (fileId) => drive.remove(fileId));
  if (failed) throw failed;
}

/** Runs a few at a time. After a failure nothing new starts, and it rejects once the rest have settled. */
async function inParallel<T>(items: T[], run: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const work = async () => {
    try {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
    } catch (e) {
      queue.length = 0;
      throw e;
    }
  };
  const results = await Promise.allSettled(Array.from({ length: AT_ONCE }, work));
  const bad = results.find((r) => r.status === "rejected");
  if (bad) throw bad.reason;
}
