// Where the student is in each saved set's quiz and written questions, so they can leave and come back.
import { z } from "zod";
import type { SavedSet } from "./library";
import { GradeSchema, type Grade, type StudySet } from "./schemas";
import { changeCollection, loadCollection, removeFromCollection } from "./storage";

export const PROGRESS = "studyProgress";
/** Typed text the panel was closed on before it reached PROGRESS. */
const UNSAVED = "unsavedAnswers";

type Questions = StudySet["multipleChoice"];
type SetRef = Pick<SavedSet, "id" | "revision">;

export interface QuizState {
  /** Question indices in the order asked. Only the missed ones during a retry. */
  order: number[];
  /** Position in `order`. Past the end means the results are showing. */
  idx: number;
  /** Option chosen for the current question, or null if it isn't answered yet. */
  picked: number | null;
  /** Question indices answered wrong in this run. */
  missed: number[];
}

/** A grade, with the answer it was given for: the student may have edited the box since. */
export interface CheckedAnswer {
  answer: string;
  grade: Grade;
}

export interface WrittenAnswer {
  answer: string;
  checked?: CheckedAnswer;
}

/** `revision` says which questions the progress is for. Missing means the set's original ones. */
interface StudyProgress {
  quiz?: QuizState & { revision?: string };
  written?: { revision?: string; answers: Record<number, WrittenAnswer> };
}

// ---- Quiz steps ----

export const inOrder = (count: number): number[] => Array.from({ length: count }, (_, i) => i);
export const startQuiz = (order: number[]): QuizState => ({ order, idx: 0, picked: null, missed: [] });

export function pickOption(s: QuizState, option: number, questions: Questions): QuizState {
  if (s.picked !== null) return s;
  const qi = s.order[s.idx];
  const right = option === questions[qi].answerIndex;
  return { ...s, picked: option, missed: right ? s.missed : [...s.missed, qi] };
}

export const nextQuestion = (s: QuizState): QuizState => ({ ...s, idx: s.idx + 1, picked: null });

const answered = (s: QuizState): number[] => s.order.slice(0, s.picked === null ? s.idx : s.idx + 1);
export const quizScore = (s: QuizState): number => answered(s).length - s.missed.length;

/** Part-way through: something is answered, or this is a retry of only the missed questions. */
export const isPartDone = (s: QuizState, count: number): boolean =>
  s.idx < s.order.length && (answered(s).length > 0 || s.order.length < count);

// ---- Restoring ----

const StoredQuiz = z.object({
  revision: z.string().optional(),
  order: z.array(z.int()).min(1),
  idx: z.int(),
  picked: z.int().nullable(),
  missed: z.array(z.int()),
});
const StoredWritten = z.object({ revision: z.string().optional(), answers: z.record(z.string(), z.unknown()) });
const StoredAnswer = z.object({
  answer: z.string(),
  // A damaged grade shouldn't cost the student what they typed.
  checked: z.object({ answer: z.string(), grade: GradeSchema }).optional().catch(undefined),
});

const inRange = (i: number, count: number) => i >= 0 && i < count;
const isUnique = (xs: number[]) => new Set(xs).size === xs.length;

function fits(s: QuizState, questions: Questions): boolean {
  if (!isUnique(s.order) || !s.order.every((i) => inRange(i, questions.length))) return false;
  if (!inRange(s.idx, s.order.length + 1)) return false;
  if (!isUnique(s.missed) || !s.missed.every((i) => answered(s).includes(i))) return false;
  if (s.picked === null) return true;
  const q = questions[s.order[s.idx]];
  return !!q && inRange(s.picked, q.options.length) && (s.picked !== q.answerIndex) === s.missed.includes(s.order[s.idx]);
}

/** The stored quiz if it belongs to these questions and makes sense, otherwise a fresh one. */
export function restoreQuiz(stored: unknown, questions: Questions, revision?: string): QuizState {
  const parsed = StoredQuiz.safeParse(stored);
  if (parsed.success && parsed.data.revision === revision) {
    const { order, idx, picked, missed } = parsed.data;
    const state = { order, idx, picked, missed };
    if (fits(state, questions)) return state;
  }
  return startQuiz(inOrder(questions.length));
}

export function restoreWritten(stored: unknown, count: number, revision?: string): Record<number, WrittenAnswer> {
  const parsed = StoredWritten.safeParse(stored);
  const out: Record<number, WrittenAnswer> = {};
  if (!parsed.success || parsed.data.revision !== revision) return out;
  for (const i of inOrder(count)) {
    const answer = StoredAnswer.safeParse(parsed.data.answers[i]);
    if (answer.success) out[i] = answer.data;
  }
  return out;
}

// ---- Storage ----

// Reads wait for the last write, so leaving and coming straight back shows the last step.
let lastChange: Promise<unknown> = Promise.resolve();

function changeProgress(id: string, edit: (c: Record<string, StudyProgress>) => void): Promise<void> {
  const done = changeCollection<StudyProgress>(PROGRESS, id, edit);
  lastChange = done.catch(() => {});
  return done;
}

async function loadProgress(id: string): Promise<StudyProgress | undefined> {
  await lastChange;
  return (await loadCollection<StudyProgress>(PROGRESS))[id];
}

export async function loadQuiz(saved: SetRef, questions: Questions): Promise<QuizState> {
  const stored = await loadProgress(saved.id).catch(() => undefined);
  return restoreQuiz(stored?.quiz, questions, saved.revision?.quiz);
}

export const saveQuiz = (saved: SetRef, state: QuizState): Promise<void> =>
  changeProgress(saved.id, (c) => void (c[saved.id] = { ...c[saved.id], quiz: { ...state, revision: saved.revision?.quiz } }));

/** Saves only the answers given, so it can't undo a change to another question. */
function saveAnswers(saved: SetRef, typed: Record<number, string>): Promise<void> {
  const revision = saved.revision?.written;
  return changeProgress(saved.id, (c) => {
    const old = c[saved.id]?.written;
    const answers = old?.answers && old.revision === revision ? old.answers : {};
    for (const [i, answer] of Object.entries(typed)) answers[Number(i)] = { ...answers[Number(i)], answer };
    c[saved.id] = { ...c[saved.id], written: { revision, answers } };
  });
}

/**
 * The answer was saved when checking began. If it's gone, the set was deleted or its questions were
 * regenerated, and the grade is dropped.
 */
function saveChecked(saved: SetRef, i: number, checked: CheckedAnswer): Promise<void> {
  return changeProgress(saved.id, (c) => {
    const written = c[saved.id]?.written;
    if (!written || written.revision !== saved.revision?.written) return;
    const entry = written.answers[i];
    if (entry) entry.checked = checked;
  });
}

export interface WrittenStart {
  answers: Record<number, WrittenAnswer>;
  /** Checks still running from before the student left. */
  running: Map<number, Promise<CheckedAnswer>>;
}

export async function loadWritten(saved: SetRef, count: number): Promise<WrittenStart> {
  // Look before reading: a check that finishes meanwhile is either here or already in storage.
  const running = new Map<number, Promise<CheckedAnswer>>();
  for (const i of inOrder(count)) {
    const check = checks.get(checkKey(saved, i));
    if (check) running.set(i, check);
  }
  await recoverUnsaved().catch(() => {});
  const stored = await loadProgress(saved.id).catch(() => undefined);
  return { answers: restoreWritten(stored?.written, count, saved.revision?.written), running };
}

export async function deleteProgress(id: string): Promise<void> {
  const done = removeFromCollection(PROGRESS, id);
  lastChange = done.catch(() => {});
  await done;
  if ((await readUnsaved())?.set.id === id) await writeUnsaved(null);
}

// ---- Checking written answers ----

const checkKey = (saved: SetRef, i: number) => `${saved.id}:${saved.revision?.written ?? ""}:${i}`;

// Outlives the view, so a check finishes and is saved even if the student leaves.
const checks = new Map<string, Promise<CheckedAnswer>>();

/** Grades an answer and saves the result. Joins the check already running for that question, if any. */
export function checkAnswer(saved: SetRef, i: number, answer: string, grade: () => Promise<Grade>): Promise<CheckedAnswer> {
  const key = checkKey(saved, i);
  const running = checks.get(key);
  if (running) return running;
  saveAnswers(saved, { [i]: answer }).catch(() => {});
  const check = Promise.resolve()
    .then(grade)
    .then((g) => {
      const checked = { answer, grade: g };
      saveChecked(saved, i, checked).catch(() => {});
      return checked;
    })
    .finally(() => checks.delete(key));
  checks.set(key, check);
  return check;
}

// ---- Saving while typing ----

interface Unsaved {
  set: SetRef;
  answers: Record<number, string>;
}

const readUnsaved = async () => (await chrome.storage.local.get(UNSAVED))[UNSAVED] as Unsaved | null | undefined;
const writeUnsaved = (u: Unsaved | null): Promise<void> => chrome.storage.local.set({ [UNSAVED]: u });

async function recoverUnsaved(): Promise<void> {
  const left = await readUnsaved();
  if (!left) return;
  await saveAnswers(left.set, left.answers);
  await writeUnsaved(null);
}

/** Saves answers shortly after the student stops typing. */
export function answerSaver(saved: SetRef) {
  // Kept until storage confirms, so a failed or interrupted save is tried again.
  const unsaved = new Map<number, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function flush(): Promise<void> {
    clearTimeout(timer);
    if (!unsaved.size) return;
    const batch = [...unsaved];
    await saveAnswers(saved, Object.fromEntries(batch));
    for (const [i, text] of batch) if (unsaved.get(i) === text) unsaved.delete(i);
  }

  return {
    type(i: number, text: string): void {
      unsaved.set(i, text);
      clearTimeout(timer);
      timer = setTimeout(() => void flush().catch(() => {}), 300);
    },
    flush,
    /**
     * For when the panel closes. A normal save reads before it writes, and the page may be gone before
     * the read comes back, so the text is first written on its own for the next visit to pick up.
     */
    async leave(): Promise<void> {
      if (!unsaved.size) return;
      const copied = writeUnsaved({ set: { id: saved.id, revision: saved.revision }, answers: Object.fromEntries(unsaved) });
      await flush();
      await copied;
      await writeUnsaved(null);
    },
  };
}
