// Saved study sets, missed questions, syllabus digests and plans (all local).
import type { ExtractedSource } from "./extract";
import { deleteProgress } from "./progress";
import type { StudySet, SyllabusDigest, WeekPlan } from "./schemas";
import { changeCollection, loadCollection, putInCollection, removeFromCollection } from "./storage";

/** How hard generated questions should be. "mixed" spreads them from easy to hard. */
export type Difficulty = "easy" | "medium" | "hard" | "mixed";

/** Something to study that isn't in the course's content list: an open page, a video or a local file. */
export interface AddedSource {
  /** The page it came from, or the file's name. */
  key: string;
  source: ExtractedSource;
}

export interface SavedSet {
  id: string;
  courseId: number;
  courseName: string;
  topicIds: number[];
  sourceTitles: string[];
  createdAt: string;
  set: StudySet;
  /** Textbooks and focus the set was made with. Missing on sets saved before questions could be regenerated. */
  bookIds?: string[];
  /** Titles of the pages, videos and local files it was made with. Their content is kept apart, see saveAdded. */
  addedTitles?: string[];
  focus?: string;
  /** What each kind of question was last generated with. Missing means "mixed". */
  difficulty?: { quiz: Difficulty; written: Difficulty };
  /** Changes whenever that kind of question is regenerated, so progress on the old questions is dropped. */
  revision?: { quiz?: string; written?: string };
}

export interface MissedQuestion {
  id: string;
  setId: string;
  courseName: string;
  question: StudySet["multipleChoice"][number];
  /** Missing on questions missed in older versions. */
  courseId?: number;
  /** Index of the wrong option chosen last. */
  picked?: number;
  missedCount: number;
  lastMissed: string;
}

export interface SavedDigest {
  courseId: number;
  topicId: number;
  topicTitle: string;
  createdAt: string;
  digest: SyllabusDigest;
}

export interface SavedPlan {
  id: string; // week start YYYY-MM-DD
  createdAt: string;
  courseNames: string[];
  plan: WeekPlan;
}

export const SETS = "studySets";
export const MISSED = "missedQuestions";
export const DIGESTS = "syllabusDigests";
export const PLANS = "plans";

export function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function listSets(): Promise<SavedSet[]> {
  const c = await loadCollection<SavedSet>(SETS);
  return Object.values(c).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export const saveSet = (s: SavedSet) => putInCollection(SETS, s.id, s);

export async function deleteSet(id: string): Promise<void> {
  await removeFromCollection(SETS, id);
  await deleteProgress(id);
  await chrome.storage.local.remove(addedKey(id));
}

// Added pages, videos and files can't be downloaded again, so they're kept for new questions and the tutor.
// Each set has its own key because they can be large.
const addedKey = (setId: string) => `addedSources:${setId}`;

export async function saveAdded(setId: string, added: AddedSource[]): Promise<void> {
  if (added.length) await chrome.storage.local.set({ [addedKey(setId)]: added });
}

export async function loadAdded(setId: string): Promise<AddedSource[]> {
  const key = addedKey(setId);
  return ((await chrome.storage.local.get(key))[key] as AddedSource[] | undefined) ?? [];
}

export function recordMiss(from: SavedSet, q: MissedQuestion["question"], picked: number): Promise<void> {
  const id = `${from.id}:${q.question.slice(0, 80)}`;
  return changeCollection<MissedQuestion>(MISSED, (c) => {
    c[id] = {
      id,
      setId: from.id,
      courseId: from.courseId,
      courseName: from.courseName,
      question: q,
      picked,
      missedCount: (c[id]?.missedCount ?? 0) + 1,
      lastMissed: new Date().toISOString(),
    };
  });
}

export async function listMissed(): Promise<MissedQuestion[]> {
  const c = await loadCollection<MissedQuestion>(MISSED);
  return Object.values(c).sort((a, b) => b.missedCount - a.missedCount || b.lastMissed.localeCompare(a.lastMissed));
}
export const clearMiss = (id: string) => removeFromCollection(MISSED, id);

const digestKey = (courseId: number, topicId: number) => `${courseId}:${topicId}`;
export async function getDigest(courseId: number, topicId: number): Promise<SavedDigest | null> {
  const c = await loadCollection<SavedDigest>(DIGESTS);
  return c[digestKey(courseId, topicId)] ?? null;
}
export const saveDigest = (d: SavedDigest) => putInCollection(DIGESTS, digestKey(d.courseId, d.topicId), d);

export async function listPlans(): Promise<SavedPlan[]> {
  const c = await loadCollection<SavedPlan>(PLANS);
  return Object.values(c).sort((a, b) => b.id.localeCompare(a.id));
}
export const savePlan = (p: SavedPlan) => putInCollection(PLANS, p.id, p);
export const deletePlan = (id: string) => removeFromCollection(PLANS, id);
