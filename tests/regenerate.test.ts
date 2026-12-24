import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanRequest, PlanResult } from "../src/lib/claude-code";

const runOnPlan = vi.hoisted(() => vi.fn<(req: PlanRequest, signal?: AbortSignal) => Promise<PlanResult>>());
vi.mock("../src/lib/claude-code", async (original) => ({
  ...(await original<typeof import("../src/lib/claude-code")>()),
  runOnPlan,
}));
const listTextbooks = vi.hoisted(() => vi.fn<(courseId?: number) => Promise<TextbookInfo[]>>());
const findPassages = vi.hoisted(() => vi.fn<typeof import("../src/lib/textbooks").findPassages>());
vi.mock("../src/lib/textbooks", () => ({ findPassages }));
vi.mock("../src/lib/textbook-store", () => ({ listTextbooks })); // There's no IndexedDB here.

import { generateStudySet, type QuestionSection } from "../src/lib/claude";
import { D2LClient, type Topic } from "../src/lib/d2l";
import type { ExtractedSource } from "../src/lib/extract";
import { deleteSet, listSets, loadAdded, saveAdded, saveSet, type Difficulty, type SavedSet } from "../src/lib/library";
import { getRegeneration, loadBaseDifficulty, regenerateQuestions, saveBaseDifficulty, watchRegenerations } from "../src/lib/regenerate";
import type { StudySet } from "../src/lib/schemas";
import { DEFAULT_SETTINGS } from "../src/lib/storage";
import type { TextbookInfo } from "../src/lib/textbook-store";

const mc = (question: string): StudySet["multipleChoice"][number] => ({
  question, options: ["right", "b", "c", "d"], answerIndex: 0, explanation: "", difficulty: "easy",
});
const sa = (question: string): StudySet["shortAnswer"][number] => ({ question, modelAnswer: "model", rubric: "rubric" });

const savedSet = (more: Partial<SavedSet> = {}): SavedSet => ({
  id: "s1", courseId: 7, courseName: "BIO 101", topicIds: [1, 2], sourceTitles: ["Notes 1", "Notes 2"], createdAt: "2026-01-01",
  set: {
    title: "Cells", summary: "Summary", keyTerms: [], flashcards: [{ front: "f", back: "b" }],
    multipleChoice: [mc("Old quiz question?")], shortAnswer: [sa("Old written question?")],
  },
  ...more,
});

const topic = (id: number): Topic => ({
  id, title: `Notes ${id}`, url: `/notes${id}.txt`, type: "File", path: [],
});
/** A D2L course holding only the given files. */
function course(ids: number[]): D2LClient {
  const d2l = new D2LClient("https://d2l.test");
  vi.spyOn(d2l, "getToc").mockResolvedValue([{ id: 1, title: "Week 1", modules: [], topics: ids.map(topic) }]);
  vi.spyOn(d2l, "getTopicFile").mockImplementation(async (_course, id) => ({
    blob: new Blob([`Contents of file ${id}. `.repeat(10)], { type: "text/plain" }), contentType: "text/plain", fileName: `notes${id}.txt`,
  }));
  return d2l;
}

const answer = (output: unknown): PlanResult => ({ output, stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } });
const promptOf = (req: PlanRequest) => {
  const last = req.content[req.content.length - 1];
  return last.type === "text" ? last.text : "";
};
const isQuiz = (req: PlanRequest) => JSON.stringify(req.schema).includes("multipleChoice");
/** Claude answering each kind of request with one new question. */
const answerBoth = async (req: PlanRequest) =>
  answer(isQuiz(req) ? { multipleChoice: [mc("New quiz question?")] } : { shortAnswer: [sa("New written question?")] });

const regenerate = (section: QuestionSection, d2l = course([1, 2]), options: { difficulty: Difficulty; count: number } = { difficulty: "hard", count: 5 }) =>
  regenerateQuestions(DEFAULT_SETTINGS, d2l, "s1", section, options);
const stored = async () => (await listSets())[0];

let data: Record<string, unknown>;
beforeEach(() => {
  getRegeneration("s1", "quiz")?.cancel();
  getRegeneration("s1", "written")?.cancel();
  data = {};
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: async (key: string) => structuredClone({ [key]: data[key] }),
        set: async (x: Record<string, unknown>) => void Object.assign(data, structuredClone(x)),
        remove: async (key: string) => void delete data[key],
      },
    },
  });
  runOnPlan.mockReset().mockImplementation(answerBoth);
  listTextbooks.mockReset().mockResolvedValue([]);
  findPassages.mockReset();
});

describe("base difficulty", () => {
  it("remembers the last choice and ignores a value it doesn't know", async () => {
    expect(await loadBaseDifficulty()).toBe("mixed");
    await saveBaseDifficulty("hard");
    expect(await loadBaseDifficulty()).toBe("hard");
    data.baseDifficulty = "brutal";
    expect(await loadBaseDifficulty()).toBe("mixed");
  });

  it("goes into the request for a new study set", async () => {
    runOnPlan.mockResolvedValue(answer(savedSet().set));
    const source: ExtractedSource = { title: "Notes", kind: "text", approxChars: 1, blocks: [] };
    const make = (difficulty: Difficulty) =>
      generateStudySet(DEFAULT_SETTINGS, "BIO 101", [source], { flashcards: 1, multipleChoice: 2, shortAnswer: 3, focus: "", difficulty });
    await make("hard");
    await make("mixed");
    const [hard, mixed] = runOnPlan.mock.calls.map(([req]) => promptOf(req));
    expect(hard).toContain("Question difficulty: hard.");
    expect(hard).toContain("For multiple-choice questions:");
    expect(hard).toContain("For short-answer questions:");
    expect(mixed).toContain("Spread the questions from easy to hard.");
  });
});

describe("regenerating questions", () => {
  it("asks for the chosen number and difficulty, and lists the questions to avoid", async () => {
    await saveSet(savedSet({ focus: "mitosis" }));
    await regenerate("quiz").finished;
    const req = runOnPlan.mock.calls[0][0];
    const text = promptOf(req);
    expect(text).toContain("Write 5 new multiple-choice questions");
    expect(text).toContain("Question difficulty: hard.");
    expect(text).toContain("Focus on: mitosis");
    expect(text).toContain("- Old quiz question? (answer: right)");
    expect(text).not.toContain("Old written question?");
    expect(JSON.stringify(req.schema)).not.toContain("shortAnswer");
    expect(req.content).toHaveLength(3); // Both files, then the request.
  });

  it("changes only the chosen questions, and marks them as new", async () => {
    const before = savedSet({ difficulty: { quiz: "easy", written: "medium" }, revision: { quiz: "q1", written: "w1" } });
    await saveSet(before);
    await regenerate("written").finished;
    const after = await stored();
    expect(after).toEqual({
      ...before,
      set: { ...before.set, shortAnswer: [sa("New written question?")] },
      difficulty: { quiz: "easy", written: "hard" },
      revision: { quiz: "q1", written: expect.any(String) },
    });
    expect(after.revision?.written).not.toBe("w1");
  });

  it("keeps both results when quiz and written questions are replaced at once", async () => {
    await saveSet(savedSet());
    await Promise.all([regenerate("quiz").finished, regenerate("written").finished]);
    const { set, revision } = await stored();
    expect(set.multipleChoice[0].question).toBe("New quiz question?");
    expect(set.shortAnswer[0].question).toBe("New written question?");
    expect(revision).toEqual({ quiz: expect.any(String), written: expect.any(String) });
  });

  it("doesn't start twice, and reports what it's doing to whoever is watching", async () => {
    await saveSet(savedSet());
    const seen: (string | null)[] = [];
    const stop = watchRegenerations((r) => seen.push(r.status));
    const first = regenerate("quiz");
    expect(regenerate("quiz")).toBe(first);
    expect(getRegeneration("s1", "quiz")).toBe(first);
    await first.finished;
    stop();
    expect(runOnPlan).toHaveBeenCalledTimes(1);
    expect(seen).toContain("Reading 2 of 2: Notes 2");
    expect(seen.at(-1)).toBeNull();
    expect(first.error).toBeNull();
  });

  it("doesn't bring back a set deleted meanwhile", async () => {
    await saveSet(savedSet());
    runOnPlan.mockImplementation(async (req) => {
      await deleteSet("s1");
      return answerBoth(req);
    });
    const r = regenerate("quiz");
    await r.finished;
    expect(r.error).toBe("This study set was deleted.");
    expect(await listSets()).toEqual([]);
  });

  it.each([
    ["Claude fails", async () => Promise.reject(new Error("Rate limited."))],
    ["Claude returns no questions", async () => answer({ multipleChoice: [] })],
  ])("keeps the old questions when %s, and can be tried again", async (_, respond) => {
    await saveSet(savedSet());
    runOnPlan.mockImplementationOnce(respond);
    const failed = regenerate("quiz");
    await failed.finished;
    expect(failed.error).toBeTruthy();
    expect(getRegeneration("s1", "quiz")).toBe(failed);
    expect(await stored()).toEqual(savedSet());
    await regenerate("quiz").finished;
    expect((await stored()).set.multipleChoice[0].question).toBe("New quiz question?");
  });

  it("drops the result of a cancelled request, even after another has started", async () => {
    await saveSet(savedSet());
    let release = () => {};
    runOnPlan.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return answer({ multipleChoice: [mc("Cancelled question?")] });
    });
    const first = regenerate("quiz");
    await vi.waitFor(() => expect(runOnPlan).toHaveBeenCalledTimes(1));
    first.cancel();
    expect(getRegeneration("s1", "quiz")).toBeUndefined();
    expect(await stored()).toEqual(savedSet());
    const second = regenerate("quiz");
    await second.finished;
    release();
    await first.finished;
    expect((await stored()).set.multipleChoice[0].question).toBe("New quiz question?");
    expect(getRegeneration("s1", "quiz")).toBe(second);
    expect(second.error).toBeNull();
  });
});

describe("files that left the course", () => {
  it("uses the ones that remain and says which didn't", async () => {
    await saveSet(savedSet());
    const d2l = course([2]);
    const r = regenerate("quiz", d2l);
    await r.finished;
    expect(d2l.getTopicFile).toHaveBeenCalledTimes(1);
    expect(r.note).toBe('No longer in the course, so not used: "Notes 1".');
    expect((await stored()).set.multipleChoice[0].question).toBe("New quiz question?");
  });

  it("stops before asking Claude when none remain", async () => {
    await saveSet(savedSet());
    const r = regenerate("quiz", course([]));
    await r.finished;
    expect(r.error).toContain("can't be read any more");
    expect(runOnPlan).not.toHaveBeenCalled();
    expect(await stored()).toEqual(savedSet());
  });

  it("says when an older set may have had more than its course files", async () => {
    await saveSet(savedSet({ sourceTitles: ["Notes 1", "Notes 2", "My notes.docx"] }));
    const r = regenerate("quiz");
    await r.finished;
    expect(r.error).toBeNull();
    expect(r.note).toContain("they weren't kept");
  });
});

describe("the course's textbooks", () => {
  const biology: TextbookInfo = { id: "7:abc", courseId: 7, title: "Biology", fileName: "b.pdf", pageCount: 900, addedAt: "2026-01-01" };
  const excerpt: ExtractedSource = {
    title: "Biology (ch. 8)", kind: "text", approxChars: 5,
    blocks: [{ type: "document", title: "Biology", source: { type: "text", media_type: "text/plain", data: "[Biology, p. 214] CHAPTER TEXT" } }],
  };

  it("are used without being chosen", async () => {
    await saveSet(savedSet({ focus: "mitosis" }));
    listTextbooks.mockResolvedValue([biology]);
    findPassages.mockResolvedValue(excerpt);
    const r = regenerate("quiz");
    await r.finished;
    expect(r.note).toBeNull();
    expect(listTextbooks).toHaveBeenCalledWith(7);
    const [books, items, focus] = findPassages.mock.calls[0];
    expect([books, items.map((x) => x.source.title), focus]).toEqual([[biology], ["Notes 1", "Notes 2"], "mitosis"]);
    const req = runOnPlan.mock.calls[0][0];
    expect(promptOf(req)).toContain('Textbook excerpts: "Biology (ch. 8)"');
    expect(JSON.stringify(req.content)).toContain("CHAPTER TEXT");
  });

  it.each<[string, () => void, string]>([
    ["nothing in them matches", () => findPassages.mockResolvedValue(null), "Nothing in your textbooks matched"],
    ["they can't be read", () => findPassages.mockRejectedValue(new Error("Disk error")), "couldn't be read"],
  ])("don't stop the work when %s", async (_, setUp, note) => {
    await saveSet(savedSet());
    listTextbooks.mockResolvedValue([biology]);
    setUp();
    const r = regenerate("quiz");
    await r.finished;
    expect(r.error).toBeNull();
    expect(r.note).toContain(note);
    expect((await stored()).set.multipleChoice[0].question).toBe("New quiz question?");
  });
});

describe("pages, videos and local files added to a set", () => {
  const video: ExtractedSource = {
    title: "Lecture 3 (video transcript)", kind: "text", approxChars: 5,
    blocks: [{ type: "document", title: "Lecture 3", source: { type: "text", media_type: "text/plain", data: "[0:01] MITOSIS TRANSCRIPT" } }],
  };
  const added = [{ key: "https://media.test/3", source: video }];
  const fromVideo = savedSet({ topicIds: [], sourceTitles: [video.title], addedTitles: [video.title] });

  it("uses the kept content, without needing any course file", async () => {
    await saveAdded("s1", added);
    await saveSet(fromVideo);
    const r = regenerate("quiz", course([]));
    await r.finished;
    expect(r.error).toBeNull();
    expect(r.note).toBeNull();
    expect(JSON.stringify(runOnPlan.mock.calls[0][0].content)).toContain("MITOSIS TRANSCRIPT");
  });

  it("says so when the content wasn't kept", async () => {
    await saveSet({ ...fromVideo, topicIds: [1], sourceTitles: ["Notes 1", video.title] });
    const r = regenerate("quiz", course([1]));
    await r.finished;
    expect(r.note).toBe('No longer saved, so not used: "Lecture 3 (video transcript)".');
  });

  it("goes away with its set", async () => {
    await saveAdded("s1", added);
    await saveSet(fromVideo);
    await deleteSet("s1");
    expect(await loadAdded("s1")).toEqual([]);
  });
});
