import { describe, expect, it } from "vitest";
import type { Chapter } from "../src/lib/chapters";
import { countWords, itemsToText, joinHyphens, usableLabels } from "../src/lib/pdf";
import {
  bookTitle,
  chapterLabel,
  hasReadableText,
  isJunkPage,
  namedChapters,
  pageHeading,
  pickPages,
  splitText,
  stem,
  type Book,
  type Material,
} from "../src/lib/textbooks";

const FILLER =
  "The committee reviewed regional trade records and noted that river transport shaped each town as merchants moved grain, timber and cloth between harbors. ";
const PLANTS =
  "Chlorophyll in the thylakoid absorbs light. Photosystem II splits water, and the electron transport chain pumps protons to make ATP and NADPH. ";
const CALVIN = "In the Calvin cycle, rubisco fixes carbon dioxide to RuBP, and ATP and NADPH reduce it to G3P. ";

function book(size: number, special: Record<number, string> = {}, title = "Biology"): Book {
  const pages = Array.from({ length: size }, (_, i) => special[i] ?? FILLER.repeat(8) + `Ledger entry ${i}.`);
  return { title, pages, labels: null, chapters: [] };
}
const material = (chunks: string[], ...chapters: number[]): Material => ({ chunks, chapters });
const pick = async (books: Book[], chunks: string[], focus: string, maxChars?: number) =>
  (await pickPages(books, [material(chunks)], focus, maxChars)).pages;
const pageNumbers = async (...args: Parameters<typeof pick>) => (await pick(...args)).map((p) => p.page);

describe("PDF text", () => {
  it("rejoins words split at line ends but keeps real hyphens", () => {
    const counts = countWords("a well-known enzyme; self-regulation and regulation");
    expect(joinHyphens("photo-\nsynthesis, which", counts)).toBe("photosynthesis,\nwhich");
    expect(joinHyphens("a well-\nknown fact", counts)).toBe("a well-known\nfact");
    expect(joinHyphens("over-the-\ncounter drugs", counts)).toBe("over-the-counter\ndrugs");
    expect(joinHyphens("self-regu-\nlation of", counts)).toBe("self-regulation\nof");
    expect(joinHyphens("chloro\u00ad\n\nplasts, soft\u00adhyphen", counts)).toBe("chloroplasts,\nsofthyphen");
    expect(joinHyphens("pages 10-\n12 and North-\nSouth", counts)).toBe("pages 10-\n12 and North-\nSouth");
  });

  it("keeps lines and separates paragraphs and columns", () => {
    const line = (str: string, y: number) => ({ str, hasEOL: true, height: 10, transform: [10, 0, 0, 10, 50, y] });
    const items = [line("One", 700), line("two", 688), {}, line("Next", 650), line("Column", 700)];
    expect(itemsToText(items)).toBe("One\ntwo\n\nNext\n\nColumn");
  });

  it("uses page labels only when they help find the page", () => {
    expect(usableLabels(["i", "ii", "1", "2", "3"], 5)).toEqual(["i", "ii", "1", "2", "3"]);
    expect(usableLabels(null, 3)).toBeNull();
    expect(usableLabels(["1", "2", "3"], 3)).toBeNull(); // Just the PDF's own count.
    expect(usableLabels(["1", "2"], 3)).toBeNull();
    expect(usableLabels(["scan_0001.tif", "scan_0002.tif"], 2)).toBeNull();
    const repeated = ["1", "1", ...Array.from({ length: 18 }, (_, i) => String(i + 2))];
    expect(usableLabels(repeated, 20)?.slice(0, 3)).toEqual([null, null, "2"]);
  });
});

describe("textbook details", () => {
  it("picks a title worth citing", () => {
    expect(bookTitle("Biology, 12th ed.", "b12.pdf")).toBe("Biology, 12th ed.");
    expect(bookTitle("Microsoft Word - ch1.docx", "Campbell_Biology.PDF")).toBe("Campbell Biology");
    expect(bookTitle(null, "9780135188743.pdf")).toBe("9780135188743");
    expect(bookTitle("Biology", "ch 2.pdf", ["Biology"])).toBe("ch 2");
    expect(bookTitle(null, "ch 2.pdf", ["ch 2", "ch 2 (2)"])).toBe("ch 2 (3)");
  });

  it("tells scans from books with some picture pages", () => {
    expect(hasReadableText(Array(50).fill(""))).toBe(false);
    expect(hasReadableText([FILLER, ...Array(50).fill("12")])).toBe(false);
    expect(hasReadableText([FILLER, FILLER, "", ""])).toBe(true);
  });

  it("cites the printed page number, or says it's the PDF's", () => {
    const b = { ...book(2), labels: ["xii", null] };
    expect(pageHeading(b, 0)).toBe("[Biology, p. xii]");
    expect(pageHeading(b, 1)).toBe("[Biology, PDF p. 2]");
  });

  it("spots contents, index and reference pages", () => {
    const lines = (f: (i: number) => string) => Array.from({ length: 30 }, (_, i) => f(i)).join("\n");
    const contents = lines((i) => `8.${i} Photosynthesis and light ..... ${200 + i}`);
    const index = lines((i) => `chlorophyll ${i}a, ${100 + i}, ${200 + i}-${205 + i}`);
    const references = lines((i) => `Smith, J. K. (20${10 + i}). Photosynthesis in leaves. Plant Journal, 4, 1-9.`);
    expect(isJunkPage(contents, 6, 800)).toBe(true);
    expect(isJunkPage(index, 790, 800)).toBe(true);
    expect(isJunkPage(references, 400, 800)).toBe(true);
    expect(isJunkPage(index, 400, 800)).toBe(false); // More likely a data table.
    expect(isJunkPage(PLANTS.repeat(5), 6, 800)).toBe(false);
    expect(isJunkPage("Unit 3\nPhotosynthesis", 100, 800)).toBe(true);
  });
});

describe("finding passages", () => {
  const light = "Light reactions\nChlorophyll in the thylakoid absorbs light\nPhotosystem II splits water\nElectron transport chain";
  const dark = "Calvin cycle\nRubisco fixes CO2 to RuBP\nReduction to G3P uses ATP and NADPH from the light reactions";

  it("folds word endings", () => {
    expect(stem("cells")).toBe(stem("cell"));
    expect(stem("reducing")).toBe(stem("reduced"));
    expect(stem("splitting")).toBe(stem("split"));
    expect(stem("theories")).toBe(stem("theory"));
    expect(stem("mitosis")).toBe("mitosis");
  });

  it("splits slides and merges ones too short to stand alone", () => {
    const long = "word ".repeat(40).trim();
    const chunks = splitText(`--- Slide 1 ---\n${long}\n\n--- Slide 2 ---\nShort\n\n--- Slide 3 ---\n${long}`);
    expect(chunks.map((c) => c.split(/\s+/).join(" "))).toEqual([long, `Short ${long}`]);
    expect(splitText("A sentence. ".repeat(300)).every((c) => c.length <= 1000)).toBe(true);
  });

  it("finds the pages for each subtopic, in book order", async () => {
    const b = book(300, { 210: CALVIN.repeat(8), 120: PLANTS.repeat(8) });
    expect(await pageNumbers([b], [dark, light], "")).toEqual([120, 210]);
  });

  it("gives every subtopic a page before any gets a second", async () => {
    const special: Record<number, string> = { 250: CALVIN.repeat(8) };
    for (let p = 100; p < 110; p++) special[p] = PLANTS.repeat(8);
    const pages = await pageNumbers([book(300, special)], [light, light + "\nPigments", dark], "", CALVIN.length * 8 + PLANTS.length * 8 + 100);
    expect(pages).toContain(250);
    expect(pages).toHaveLength(2);
  });

  it("returns nothing from a book about something else", async () => {
    expect(await pick([book(300)], [light, dark], "")).toEqual([]);
    expect(await pick([book(300, { 5: "Water and light and carbon in trade. " + FILLER.repeat(8) })], [light, dark], "")).toEqual([]);
    expect(await pick([book(300)], [light, dark], "trade records")).toEqual([]);
  });

  it("only uses the book that fits", async () => {
    const picked = await pick([book(200, {}, "History"), book(200, { 50: PLANTS.repeat(8) })], [light], "");
    expect(picked).toEqual([{ book: 1, page: 50 }]);
  });

  it("looks up the focus as its own topic", async () => {
    const b = book(300, { 120: PLANTS.repeat(8), 200: "Stomata close on hot days and guard cells swell. ".repeat(10) });
    expect(await pageNumbers([b], [light], "")).toEqual([120]);
    expect(await pageNumbers([b], [light], "guard cells, definitions only")).toEqual([120, 200]);
  });

  it("includes the neighbour when a passage runs over the page", async () => {
    const b = book(300, { 120: PLANTS.repeat(8), 121: "continues here with what happens to the electrons afterwards. " + FILLER.repeat(8) });
    expect(await pageNumbers([b], [light], "")).toEqual([120, 121]);
  });

  it("works on a single chapter, where the topic is on every page", async () => {
    const pages = Array.from({ length: 12 }, (_, i) => (i === 7 ? CALVIN : `Photosynthesis feeds plants. ${FILLER}`).repeat(8));
    expect(await pageNumbers([{ title: "Ch 8", pages, labels: null, chapters: [] }], [`Photosynthesis\n${dark}`], "")).toEqual([7]);
  });

  it("stays within the size limit", async () => {
    const special = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [i + 50, PLANTS.repeat(40)]));
    const picked = await pick([book(300, special)], Array(60).fill(light), "", 12_000);
    expect(picked.length).toBeGreaterThan(0);
    expect(picked.length * PLANTS.length * 40).toBeLessThanOrEqual(12_000);
  });
});

describe("chapters that go with the material", () => {
  const light = "Light reactions\nChlorophyll in the thylakoid absorbs light\nPhotosystem II splits water\nElectron transport chain";
  const dark = "Calvin cycle\nRubisco fixes CO2 to RuBP\nReduction to G3P uses ATP and NADPH from the light reactions";
  const chapter = (number: number, start: number, end: number): Chapter => ({ number, title: `Chapter ${number}`, start, end });
  const chapters = [chapter(7, 100, 115), chapter(8, 115, 130), chapter(9, 130, 145)];
  /** Photosynthesis is in chapter 8, with a passing mention in chapter 9. */
  const biology = (): Book => ({
    ...book(300, { 120: PLANTS.repeat(8), 122: CALVIN.repeat(8), 140: `Chlorophyll in the thylakoid absorbs light. ${FILLER.repeat(8)}` }),
    chapters,
  });
  const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
  const run = async (b: Book[], m: Material[], focus = "", max?: number) => {
    const picked = await pickPages(b, m, focus, max);
    return { pages: picked.pages.map((p) => p.page), chapters: picked.chapters.map((c) => c.map((x) => x.number)) };
  };

  it("sends the whole chapter the course names", async () => {
    expect(await run([biology()], [material([light, dark], 8)])).toEqual({ pages: range(115, 130), chapters: [[8]] });
  });

  it("starts with the matching pages when the chapter doesn't fit", async () => {
    const { pages } = await run([biology()], [material([light, dark], 8)], "", 4200);
    expect(pages).toEqual(expect.arrayContaining([120, 122]));
    expect(pages.length).toBeLessThan(6);
  });

  it("finds the chapter by its content when none is named", async () => {
    expect(await run([biology()], [material([light, dark])])).toEqual({ pages: range(118, 125), chapters: [[8]] });
  });

  it("goes by the content when the course numbers another edition", async () => {
    expect((await run([biology()], [material([light, dark], 7)])).chapters).toEqual([[8]]);
  });

  it("looks up each file in its own chapter", async () => {
    const b = biology();
    b.pages[105] = "Stomata close on hot days and guard cells swell. ".repeat(10);
    const picked = await run([b], [material([light, dark], 8), material(["Guard cells swell and stomata close"], 7)]);
    expect(picked).toEqual({ pages: range(100, 130), chapters: [[7, 8]] });
  });

  it("follows the chapter the student asks for", async () => {
    expect((await run([biology()], [material([light, dark], 8)], "chapter 9")).chapters).toEqual([[9]]);
  });

  it("uses the name alone for files without text", async () => {
    expect((await run([biology()], [material(["Chapter 8"], 8)])).chapters).toEqual([[8]]);
  });

  it("doesn't take the chapter with that number from a book about something else", async () => {
    const history = { ...book(300, {}, "History"), chapters };
    expect(await run([history], [material([light, dark], 8)])).toEqual({ pages: [], chapters: [[]] });
    expect((await run([history, biology()], [material([light, dark], 8)])).chapters).toEqual([[], [8]]);
  });

  it("takes the chapter from the title, then the opening slides, then the closest module", () => {
    const path = ["Unit 2 (Chapters 4-6)", "Week 5: Ch. 5"];
    expect(namedChapters("Chapter 6 slides", ["Chapter 8\nPhotosynthesis"], path)).toEqual([6]);
    expect(namedChapters("Lecture 9", ["Chapter 8\nPhotosynthesis"], path)).toEqual([8]);
    expect(namedChapters("Lecture 9", ["Welcome\nReading: Campbell ch. 8-9"], path)).toEqual([8, 9]);
    expect(namedChapters("Lecture 9", ["As chapter 2 showed"], path)).toEqual([5]);
    expect(namedChapters("Lecture 9", ["Photosynthesis"], ["Week 5"])).toEqual([]);
  });

  it("says which chapters were used", () => {
    expect(chapterLabel(chapters.slice(0, 2))).toBe(" (ch. 7, 8)");
    expect(chapterLabel([{ ...chapters[0], number: null, title: "Photosynthesis" }])).toBe(" (Photosynthesis)");
    expect(chapterLabel([])).toBe("");
  });
});
