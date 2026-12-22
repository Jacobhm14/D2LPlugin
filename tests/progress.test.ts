import { beforeEach, describe, expect, it, vi } from "vitest";
import { deleteSet, saveSet, type SavedSet } from "../src/lib/library";
import {
  answerSaver, checkAnswer, inOrder, isPartDone, loadQuiz, loadWritten, nextQuestion, pickOption, PROGRESS, quizScore,
  restoreQuiz, restoreWritten, saveQuiz, startQuiz, type QuizState,
} from "../src/lib/progress";
import type { Grade, StudySet } from "../src/lib/schemas";

const questions: StudySet["multipleChoice"] = [0, 1, 2].map((answerIndex) => ({
  question: `Q${answerIndex}`, options: ["a", "b", "c", "d"], answerIndex, explanation: "", difficulty: "easy",
}));
const fresh = startQuiz([0, 1, 2]);
/** Answers question 0 right, then question 1 wrong. */
const partDone = pickOption(nextQuestion(pickOption(fresh, 0, questions)), 3, questions);

const savedSet = (revision?: SavedSet["revision"], id = "s1") => ({ id, revision }) as SavedSet;
const grade = (score: number): Grade => ({ verdict: "correct", score, feedback: `f${score}` });

/** A grader that answers when told to. */
function slowGrader() {
  let finish!: (g: Grade) => void;
  let fail!: (e: Error) => void;
  const result = new Promise<Grade>((res, rej) => ((finish = res), (fail = rej)));
  return { grader: () => result, finish, fail };
}

describe("quiz steps", () => {
  it("scores answers and keeps the missed ones", () => {
    expect(partDone).toEqual({ order: [0, 1, 2], idx: 1, picked: 3, missed: [1] });
    expect(quizScore(partDone)).toBe(1);
  });

  it("ignores a second pick", () => {
    expect(pickOption(partDone, 1, questions)).toBe(partDone);
  });

  it("knows when a quiz is part done", () => {
    expect(isPartDone(fresh, 3)).toBe(false);
    expect(isPartDone(pickOption(fresh, 0, questions), 3)).toBe(true);
    expect(isPartDone(startQuiz([1]), 3)).toBe(true);
    expect(isPartDone({ ...fresh, idx: 3 }, 3)).toBe(false);
  });
});

describe("restoring a quiz", () => {
  it("restores part-done, finished and retry runs exactly", () => {
    const finished = nextQuestion(pickOption(nextQuestion(partDone), 2, questions));
    for (const s of [fresh, partDone, nextQuestion(partDone), finished, startQuiz([1])]) {
      expect(restoreQuiz(s, questions)).toEqual(s);
    }
    expect(quizScore(finished)).toBe(2);
  });

  it("starts fresh for other questions", () => {
    expect(restoreQuiz({ ...partDone, revision: "a" }, questions, "a")).toEqual(partDone);
    expect(restoreQuiz({ ...partDone, revision: "a" }, questions, "b")).toEqual(fresh);
    expect(restoreQuiz({ ...partDone, revision: "a" }, questions)).toEqual(fresh);
    expect(restoreQuiz(partDone, questions, "b")).toEqual(fresh);
  });

  it.each<[string, unknown]>([
    ["nothing", undefined],
    ["junk", "junk"],
    ["an empty order", { ...fresh, order: [] }],
    ["a question that doesn't exist", { ...fresh, order: [0, 3] }],
    ["a negative question", { ...fresh, order: [-1] }],
    ["a repeated question", { ...fresh, order: [0, 0] }],
    ["a position past the results", { ...fresh, idx: 4 }],
    ["a fractional position", { ...fresh, idx: 0.5 }],
    ["an option that doesn't exist", { ...fresh, picked: 4, missed: [0] }],
    ["a pick on the results screen", { ...fresh, idx: 3, picked: 0 }],
    ["a missed question not asked yet", { ...fresh, missed: [2] }],
    ["a wrong pick that isn't missed", { ...fresh, picked: 1 }],
    ["a missing list", { order: [0], idx: 0, picked: null }],
  ])("starts fresh given %s", (_name, stored) => {
    expect(restoreQuiz(stored, questions)).toEqual(fresh);
  });
});

describe("restoring written answers", () => {
  it("drops other questions and anything damaged, but keeps the typed text", () => {
    const checked = { answer: "x", grade: grade(90) };
    const stored = {
      revision: "a",
      answers: { 0: { answer: "x", checked }, 1: { answer: "y", checked: { answer: "y", grade: { score: "?" } } }, 2: 5, 9: { answer: "z" } },
    };
    expect(restoreWritten(stored, 3, "a")).toEqual({ 0: { answer: "x", checked }, 1: { answer: "y" } });
    expect(restoreWritten(stored, 3, "b")).toEqual({});
    expect(restoreWritten(null, 3)).toEqual({});
  });
});

describe("storage", () => {
  let store: Record<string, unknown>;
  const progress = () => (store[PROGRESS] ?? {}) as Record<string, unknown>;
  const answers = async (s: SavedSet) => (await loadWritten(s, 3)).answers;

  beforeEach(() => {
    vi.useRealTimers();
    store = {};
    vi.stubGlobal("chrome", {
      storage: { local: {
        get: async (k: string) => structuredClone({ [k]: store[k] }),
        set: async (o: object) => void Object.assign(store, JSON.parse(JSON.stringify(o))),
        remove: async (k: string) => void delete store[k],
      } },
    });
  });

  it("brings a quiz back even when it's reopened before the save finishes", async () => {
    void saveQuiz(savedSet(), partDone);
    expect(await loadQuiz(savedSet(), questions)).toEqual(partDone);
    expect(await loadQuiz(savedSet(undefined, "other"), questions)).toEqual(fresh);
  });

  it("starts fresh when storage can't be read", async () => {
    await saveQuiz(savedSet(), partDone);
    chrome.storage.local.get = async () => Promise.reject(new Error("no"));
    expect(await loadQuiz(savedSet(), questions)).toEqual(fresh);
    expect(await loadWritten(savedSet(), 3)).toEqual({ answers: {}, running: new Map() });
  });

  it("keeps quiz and written progress apart when one is regenerated", async () => {
    const saver = answerSaver(savedSet());
    saver.type(0, "mine");
    await saver.flush();
    await saveQuiz(savedSet(), partDone);
    expect(await loadQuiz(savedSet({ written: "w2" }), questions)).toEqual(partDone);
    expect(await answers(savedSet({ quiz: "q2" }))).toEqual({ 0: { answer: "mine" } });

    const other: QuizState = startQuiz([2, 1, 0]);
    await saveQuiz(savedSet({ quiz: "q2" }), other);
    expect(await answers(savedSet({ quiz: "q2" }))).toEqual({ 0: { answer: "mine" } });
    expect(await loadQuiz(savedSet({ quiz: "q2" }), questions)).toEqual(other);
  });

  it("saves typing after a pause", async () => {
    vi.useFakeTimers();
    const saver = answerSaver(savedSet());
    saver.type(0, "a");
    await vi.advanceTimersByTimeAsync(200);
    saver.type(0, "ab");
    await vi.advanceTimersByTimeAsync(299);
    expect(progress()).toEqual({});
    await vi.advanceTimersByTimeAsync(1);
    expect(await answers(savedSet())).toEqual({ 0: { answer: "ab" } });
  });

  it("recovers text when the panel closes before a save can finish, without losing other answers", async () => {
    const first = answerSaver(savedSet());
    first.type(1, "kept");
    await first.flush();
    // The page is gone before any read comes back.
    const { get } = chrome.storage.local;
    chrome.storage.local.get = async () => Promise.reject(new Error("page closed"));
    const saver = answerSaver(savedSet());
    saver.type(0, "last words");
    await saver.leave().catch(() => {});
    chrome.storage.local.get = get;
    expect(await answers(savedSet())).toEqual({ 0: { answer: "last words" }, 1: { answer: "kept" } });
    expect(store.unsavedAnswers).toBeNull();
  });

  it("saves a grade that arrives after the student left, and shows the check still running on return", async () => {
    const { grader, finish } = slowGrader();
    void checkAnswer(savedSet(), 0, "mine", grader);
    const back = await loadWritten(savedSet(), 3);
    expect(back.answers).toEqual({ 0: { answer: "mine" } });
    finish(grade(80));
    const checked = { answer: "mine", grade: grade(80) };
    expect(await back.running.get(0)).toEqual(checked);
    const later = await loadWritten(savedSet(), 3);
    expect(later.answers).toEqual({ 0: { answer: "mine", checked } });
    expect(later.running.size).toBe(0);
  });

  it("keeps newer text when the grade for an older answer arrives", async () => {
    const { grader, finish } = slowGrader();
    const check = checkAnswer(savedSet(), 0, "old", grader);
    const saver = answerSaver(savedSet());
    saver.type(0, "newer");
    await saver.flush();
    finish(grade(50));
    await check;
    expect(await answers(savedSet())).toEqual({ 0: { answer: "newer", checked: { answer: "old", grade: grade(50) } } });
  });

  it("keeps both grades when two questions are checked at once", async () => {
    await Promise.all([
      checkAnswer(savedSet(), 0, "a", async () => grade(1)),
      checkAnswer(savedSet(), 1, "b", async () => grade(2)),
    ]);
    const all = await answers(savedSet());
    expect(all[0].checked?.grade.score).toBe(1);
    expect(all[1].checked?.grade.score).toBe(2);
  });

  it("allows another try after a failed check, keeping the answer", async () => {
    const { grader, fail } = slowGrader();
    const check = checkAnswer(savedSet(), 0, "a", grader);
    fail(new Error("offline"));
    await expect(check).rejects.toThrow("offline");
    expect(await loadWritten(savedSet(), 3)).toEqual({ answers: { 0: { answer: "a" } }, running: new Map() });
    expect((await checkAnswer(savedSet(), 0, "a", async () => grade(7))).grade.score).toBe(7);
  });

  it("drops a late grade for regenerated questions", async () => {
    const { grader, finish } = slowGrader();
    const check = checkAnswer(savedSet(), 0, "old", grader);
    const now = savedSet({ written: "w2" });
    const saver = answerSaver(now);
    saver.type(0, "new");
    await saver.flush();
    expect((await loadWritten(now, 3)).running.size).toBe(0);
    finish(grade(50));
    await check;
    expect(await answers(now)).toEqual({ 0: { answer: "new" } });
  });

  it("deletes progress with its set, and a late grade doesn't bring it back", async () => {
    await saveSet(savedSet());
    await saveSet(savedSet(undefined, "s2"));
    await saveQuiz(savedSet(), partDone);
    await saveQuiz(savedSet(undefined, "s2"), partDone);
    const { grader, finish } = slowGrader();
    const check = checkAnswer(savedSet(), 0, "mine", grader);
    store.unsavedAnswers = { set: { id: "s1" }, answers: { 0: "mine" } };
    await deleteSet("s1");
    finish(grade(50));
    await check;
    await loadWritten(savedSet(undefined, "s2"), 3);
    expect(Object.keys(progress())).toEqual(["s2"]);
    expect(Object.keys(store.studySets as object)).toEqual(["s2"]);
  });

  it("lists questions in order", () => expect(inOrder(3)).toEqual([0, 1, 2]));
});
