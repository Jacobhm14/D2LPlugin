// Typed wrappers around chrome.storage.local. What's in SYNCED is also copied to the student's other devices
// once they turn that on, see sync.ts. Everything else stays on this device.

export type ModelId =
  | "claude-opus-5-6"
  | "claude-sonnet-5-6"
  | "claude-haiku-5-5"
  | "claude-opus-5-5"
  | "claude-sonnet-5-5";

/** "system" follows the device's light or dark mode. */
export type Theme = "system" | "light" | "dark";

interface PlannerPrefs {
  /** Earliest time a study block may start, "HH:MM" (24h). */
  dayStart: string;
  /** Latest time a study block may end, "HH:MM" (24h). */
  dayEnd: string;
  /** Target hours of study per weekday / weekend day. */
  weekdayHours: number;
  weekendHours: number;
  /** Preferred block length in minutes. */
  blockMinutes: number;
  /** Free-form notes for Claude, e.g. "I work Tue/Thu 5-9pm". */
  notes: string;
}

export interface Settings {
  /** "plan" uses the Claude plan Claude Code is signed in to; "apiKey" bills an Anthropic API key. */
  connection: "plan" | "apiKey";
  apiKey: string;
  model: ModelId;
  /** Brightspace origin, e.g. https://kennesaw.view.usg.edu */
  d2lOrigin: string;
  theme: Theme;
  planner: PlannerPrefs;
}

export const DEFAULT_SETTINGS: Settings = {
  connection: "plan",
  apiKey: "",
  model: "claude-opus-5-6",
  d2lOrigin: "https://kennesaw.view.usg.edu",
  theme: "system",
  planner: {
    dayStart: "09:00",
    dayEnd: "22:00",
    weekdayHours: 3,
    weekendHours: 4,
    blockMinutes: 50,
    notes: "",
  },
};

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  requests: number;
}

const EMPTY_USAGE: Usage = { inputTokens: 0, outputTokens: 0, costUsd: 0, requests: 0 };

async function get<T>(key: string, fallback: T): Promise<T> {
  const res = await chrome.storage.local.get(key);
  return (res[key] as T | undefined) ?? fallback;
}

async function set<T>(key: string, value: T): Promise<void> {
  await chrome.storage.local.set({ [key]: value });
}

export async function loadSettings(): Promise<Settings> {
  const s = await get<Partial<Settings>>("settings", {});
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    planner: { ...DEFAULT_SETTINGS.planner, ...(s.planner ?? {}) },
  };
}

export async function saveSettings(s: Settings): Promise<void> {
  await set("settings", s);
}

export async function loadUsage(): Promise<Usage> {
  return get("usage", EMPTY_USAGE);
}

export async function addUsage(delta: Usage): Promise<void> {
  const u = await loadUsage();
  await set("usage", {
    inputTokens: u.inputTokens + delta.inputTokens,
    outputTokens: u.outputTokens + delta.outputTokens,
    costUsd: u.costUsd + delta.costUsd,
    requests: u.requests + delta.requests,
  });
}

export async function resetUsage(): Promise<void> {
  await set("usage", EMPTY_USAGE);
}

/** Generic keyed collections (saved study sets, plans, syllabus digests, missed questions). */
export async function loadCollection<T>(name: string): Promise<Record<string, T>> {
  return get<Record<string, T>>(name, {});
}

// ---------------- What syncs ----------------

/** What's shared between devices, in the order it's synced: the small things first, uploads last. */
export const SYNCED = [
  "studySets",
  "studyProgress",
  "missedQuestions",
  "tutorSessions",
  "plans",
  "syllabusDigests",
  "addedSources",
  "textbooks",
] as const;
export type SyncedName = (typeof SYNCED)[number];

/**
 * When each item last changed, by id, in milliseconds. An id that's listed here but no longer stored was
 * deleted. Items from before syncing existed aren't listed until they change.
 */
export type Stamps = Record<string, number>;

const STAMPS = "changed:";
export const stampsKey = (name: SyncedName) => `${STAMPS}${name}`;

/** Always later than the change it replaces, even if that came from a device whose clock is ahead. */
const nextStamp = (last = 0): number => Math.max(Date.now(), last + 1);

/**
 * Runs one read-then-write of stored data at a time, across every window and the background worker.
 * Never nest it: the inner one would wait for the outer one forever.
 */
export const locked = <T>(run: () => Promise<T>): Promise<T> => navigator.locks.request("storage", run) as Promise<T>;

/** Notes that an item changed, in the same write as `data`. Only call it inside locked(). */
export async function writeStamped(name: SyncedName, id: string, data: Record<string, unknown> = {}): Promise<void> {
  const stamps = await get<Stamps>(stampsKey(name), {});
  await chrome.storage.local.set({ ...data, [stampsKey(name)]: { ...stamps, [id]: nextStamp(stamps[id]) } });
}

/** Written along with items that arrive from another device, so open screens know to show them. */
export const ARRIVED = "arrived";
export interface Arrived {
  name: SyncedName;
  ids: string[];
  /** Makes each one different, since Chrome only reports values that changed. */
  key: string;
}

type Changes = Record<string, chrome.storage.StorageChange>;
function onLocalStorage(listener: (changes: Changes) => void): () => void {
  chrome.storage.local.onChanged.addListener(listener);
  return () => chrome.storage.local.onChanged.removeListener(listener);
}

/** Calls back when items arrive from another device. Returns a function that stops it. */
export const watchArrivals = (onArrive: (arrived: Arrived) => void): (() => void) =>
  onLocalStorage((changes) => {
    const arrived = changes[ARRIVED]?.newValue as Arrived | undefined;
    if (arrived) onArrive(arrived);
  });

/** Calls back when something that syncs was changed on this device. Returns a function that stops it. */
export const watchOwnChanges = (onChange: () => void): (() => void) =>
  onLocalStorage((changes) => {
    if (!changes[ARRIVED] && Object.keys(changes).some((k) => k.startsWith(STAMPS))) onChange();
  });

// ---------------- Collections ----------------

/** Edits one item of a collection in place. Nothing else can change it between the read and the write. */
export function changeCollection<T>(name: string, id: string, edit: (c: Record<string, T>) => void): Promise<void> {
  return locked(async () => {
    const c = await loadCollection<T>(name);
    const before = JSON.stringify(c[id]);
    edit(c);
    const synced = SYNCED.find((n) => n === name);
    if (synced && JSON.stringify(c[id]) !== before) await writeStamped(synced, id, { [name]: c });
    else await set(name, c);
  });
}

export const putInCollection = <T>(name: string, id: string, value: T): Promise<void> =>
  changeCollection<T>(name, id, (c) => void (c[id] = value));

export const removeFromCollection = (name: string, id: string): Promise<void> =>
  changeCollection(name, id, (c) => void delete c[id]);

// Pages, videos and files added to a study set. Each set has its own key because they can be large.
const ADDED = "addedSources:";
export const addedKey = (setId: string) => `${ADDED}${setId}`;

/** The sets that have added sources, without loading the sources. */
export const listAdded = async (): Promise<string[]> =>
  (await chrome.storage.local.getKeys()).filter((k) => k.startsWith(ADDED)).map((k) => k.slice(ADDED.length));

/** Wipes generated content and history, here and on synced devices. Settings, textbooks and the sync connection stay. */
export function clearAllData(): Promise<void> {
  return locked(async () => {
    const kept = new Set(["settings", "sync", stampsKey("textbooks")]);
    const deleted: Record<string, Stamps> = {};
    for (const name of SYNCED) {
      if (name === "textbooks") continue;
      const stamps = await get<Stamps>(stampsKey(name), {});
      const ids = name === "addedSources" ? await listAdded() : Object.keys(await loadCollection(name));
      for (const id of ids) stamps[id] = nextStamp(stamps[id]);
      if (Object.keys(stamps).length) deleted[stampsKey(name)] = stamps;
      kept.add(stampsKey(name));
    }
    await chrome.storage.local.set(deleted);
    await chrome.storage.local.remove((await chrome.storage.local.getKeys()).filter((k) => !kept.has(k)));
  });
}
