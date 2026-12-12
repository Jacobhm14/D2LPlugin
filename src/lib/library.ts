// Saved study sets, missed questions, syllabus digests and plans (all local).
import type { StudySet, SyllabusDigest, WeekPlan } from "./schemas";
import { loadCollection, putInCollection, removeFromCollection } from "./storage";

export interface SavedSet {
  id: string;
  courseId: number;
  courseName: string;
  topicIds: number[];
  sourceTitles: string[];
  createdAt: string;
  set: StudySet;
}

export interface MissedQuestion {
  id: string;
  setId: string;
  courseName: string;
  question: StudySet["multipleChoice"][number];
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
export const deleteSet = (id: string) => removeFromCollection(SETS, id);

export async function recordMiss(setId: string, courseName: string, q: MissedQuestion["question"]): Promise<void> {
  const c = await loadCollection<MissedQuestion>(MISSED);
  const id = `${setId}:${q.question.slice(0, 80)}`;
  const prev = c[id];
  await putInCollection<MissedQuestion>(MISSED, id, {
    id,
    setId,
    courseName,
    question: q,
    missedCount: (prev?.missedCount ?? 0) + 1,
    lastMissed: new Date().toISOString(),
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
