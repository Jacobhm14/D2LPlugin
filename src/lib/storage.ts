// Typed wrappers around chrome.storage.local. Everything stays on this device.

export type ModelId =
  | "claude-opus-5-6"
  | "claude-sonnet-5-6"
  | "claude-haiku-5-5"
  | "claude-opus-5-5"
  | "claude-sonnet-5-5";

/** "system" follows the device's light or dark mode. */
export type Theme = "system" | "light" | "dark";

export interface PlannerPrefs {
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

// A change reads the whole collection and writes it back, so changes run one at a time.
let changes: Promise<unknown> = Promise.resolve();

/** Edits a collection in place. Nothing else can change a collection between the read and the write. */
export function changeCollection<T>(name: string, edit: (c: Record<string, T>) => void): Promise<void> {
  const done = changes.then(async () => {
    const c = await loadCollection<T>(name);
    edit(c);
    await set(name, c);
  });
  changes = done.catch(() => {});
  return done;
}

export const putInCollection = <T>(name: string, id: string, value: T): Promise<void> =>
  changeCollection<T>(name, (c) => void (c[id] = value));

export const removeFromCollection = (name: string, id: string): Promise<void> =>
  changeCollection(name, (c) => void delete c[id]);

export async function clearAllData(): Promise<void> {
  const s = await loadSettings();
  await chrome.storage.local.clear();
  // Keep the key and preferences; wipe generated content and history.
  await saveSettings(s);
}
