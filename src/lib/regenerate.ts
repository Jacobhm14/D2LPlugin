// Replaces a saved study set's quiz or written questions with new ones from the same course files.
import { ClaudeError } from "./claude-code";
import { generateQuestions, type QuestionSection } from "./claude";
import { flattenTopics, type D2LClient } from "./d2l";
import { SETS, loadAdded, newId, type Difficulty, type SavedSet } from "./library";
import { readSources } from "./sources";
import { changeCollection, loadCollection, type Settings } from "./storage";

// ---------------- Base difficulty ----------------

export const DIFFICULTIES: readonly Difficulty[] = ["mixed", "easy", "medium", "hard"];

// Kept out of Settings: the Settings tab saves its whole form, which would put back an older choice.
const BASE_DIFFICULTY = "baseDifficulty";

/** The difficulty the student chose last for a new study set. */
export async function loadBaseDifficulty(): Promise<Difficulty> {
  const stored: unknown = (await chrome.storage.local.get(BASE_DIFFICULTY))[BASE_DIFFICULTY];
  return DIFFICULTIES.find((d) => d === stored) ?? "mixed";
}

export const saveBaseDifficulty = (d: Difficulty): Promise<void> => chrome.storage.local.set({ [BASE_DIFFICULTY]: d });

// ---------------- Regenerating ----------------

export interface RegenerateOptions {
  difficulty: Difficulty;
  count: number;
}

export interface Regeneration {
  setId: string;
  section: QuestionSection;
  options: RegenerateOptions;
  /** What's happening now. Null once it has finished. */
  status: string | null;
  /** Why it failed, if it did. */
  error: string | null;
  /** Anything the student should know about the files that were read. */
  note: string | null;
  /** Stops it if it's running, and forgets it. */
  cancel: () => void;
  /** Settles when the work ends. Never rejects: failures are in `error`. */
  finished: Promise<void>;
}

// Outlives the view, so leaving a study set mid-request and coming back shows the same request and its
// result, and can't start it twice. A finished one stays until the student has seen it.
const regenerations = new Map<string, Regeneration>();
const watchers = new Set<(r: Regeneration) => void>();
const keyOf = (setId: string, section: QuestionSection) => `${setId}:${section}`;

export const getRegeneration = (setId: string, section: QuestionSection): Regeneration | undefined =>
  regenerations.get(keyOf(setId, section));

/** Calls back whenever a regeneration starts, moves on, finishes or is cancelled. Returns a function that stops it. */
export function watchRegenerations(onChange: (r: Regeneration) => void): () => void {
  watchers.add(onChange);
  return () => void watchers.delete(onChange);
}

const notify = (r: Regeneration) => watchers.forEach((w) => w(r));

/** Starts replacing one kind of question, or returns the request already doing that. */
export function regenerateQuestions(
  settings: Settings,
  d2l: D2LClient,
  setId: string,
  section: QuestionSection,
  options: RegenerateOptions,
): Regeneration {
  const key = keyOf(setId, section);
  const running = regenerations.get(key);
  if (running?.status) return running;

  const ac = new AbortController();
  const update = (change: Partial<Regeneration>) => {
    // Once cancelled, it may still be winding down while a new one has taken its place.
    if (regenerations.get(key) === r) Object.assign(r, change);
    notify(r);
  };
  const r: Regeneration = {
    setId,
    section,
    options,
    status: "Finding this set's files…",
    error: null,
    note: null,
    cancel: () => {
      ac.abort();
      if (regenerations.get(key) === r) regenerations.delete(key);
      r.status = null;
      notify(r);
    },
    finished: Promise.resolve(),
  };
  regenerations.set(key, r);
  r.finished = replaceQuestions(settings, d2l, setId, section, options, ac.signal, (status) => update({ status })).then(
    (note) => update({ status: null, note }),
    (e: unknown) => update({ status: null, error: e instanceof Error ? e.message : String(e) }),
  );
  notify(r);
  return r;
}

/** Returns a note for the student, or null. */
async function replaceQuestions(
  settings: Settings,
  d2l: D2LClient,
  setId: string,
  section: QuestionSection,
  { difficulty, count }: RegenerateOptions,
  signal: AbortSignal,
  onStatus: (text: string) => void,
): Promise<string | null> {
  const saved = (await loadCollection<SavedSet>(SETS))[setId];
  if (!saved) throw new ClaudeError("This study set was deleted.");
  const focus = saved.focus ?? "";

  const { topics, added, note: missingNote } = await originalFiles(d2l, saved);
  if (signal.aborted) throw new ClaudeError("Cancelled.");
  const { sources, textbook, note } = await readSources(d2l, {
    courseId: saved.courseId, topics, added, books: saved.bookIds ?? [], about: focus, signal, onStatus,
  });

  onStatus("Claude is writing new questions. This usually takes under a minute.");
  const part = await generateQuestions(
    settings,
    { section, difficulty, count, focus, courseName: saved.courseName, sources, textbook, current: saved.set },
    signal,
  );
  if (!Object.values(part)[0]?.length) throw new ClaudeError("Claude didn't return any questions. Try again.");

  await changeCollection<SavedSet>(SETS, (sets) => {
    if (signal.aborted) throw new ClaudeError("Cancelled.");
    // The other kind of question may have been replaced since, so build on what's stored now.
    const now = sets[setId];
    if (!now) throw new ClaudeError("This study set was deleted.");
    sets[setId] = {
      ...now,
      set: { ...now.set, ...part },
      difficulty: { ...(now.difficulty ?? { quiz: "mixed", written: "mixed" }), [section]: difficulty },
      revision: { ...now.revision, [section]: newId() },
    };
  });
  return [missingNote, note].filter(Boolean).join(" ") || null;
}

/** What the set was made from, as far as it can still be read. */
async function originalFiles(d2l: D2LClient, saved: SavedSet) {
  const added = (await loadAdded(saved.id)).map((a) => a.source);
  const toc = saved.topicIds.length ? await d2l.getToc(saved.courseId) : [];
  const inCourse = new Map(flattenTopics(toc).map((t) => [t.id, t]));
  const topics = saved.topicIds.flatMap((id) => inCourse.get(id) ?? []);
  if (!topics.length && !added.length) {
    throw new ClaudeError("The files this set was made from can't be read any more. Make a new study set from other files.");
  }
  // Source titles start with the course files, in the same order as their ids.
  const missing = saved.topicIds.flatMap((id, i) => (inCourse.has(id) ? [] : [`"${saved.sourceTitles[i] ?? "A file"}"`]));
  const lost = (saved.addedTitles ?? []).filter((title) => !added.some((a) => a.title === title));
  const notes: string[] = [];
  if (missing.length) notes.push(`No longer in the course, so not used: ${missing.join(", ")}.`);
  if (lost.length) notes.push(`No longer saved, so not used: ${lost.map((t) => `"${t}"`).join(", ")}.`);
  if (!saved.bookIds && saved.sourceTitles.length > saved.topicIds.length) {
    notes.push("Only the course files were used. Older study sets don't keep the textbooks, videos or files added to them.");
  }
  return { topics, added, note: notes.join(" ") };
}
