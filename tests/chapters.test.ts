import { describe, expect, it } from "vitest";
import { chapterHeading, findChapters, mentionedChapters, type OutlineEntry } from "../src/lib/chapters";

const TEXT = "The cell membrane keeps the inside of the cell apart from what surrounds it, and lets some things through.\n".repeat(5);
const pagesWith = (size: number, special: Record<number, string>) => Array.from({ length: size }, (_, i) => special[i] ?? TEXT);
const entry = (title: string, page: number, depth = 0): OutlineEntry => ({ title, page, depth });
const ranges = (pages: string[], outline: OutlineEntry[] = [], names: string[] = ["Biology"]) =>
  findChapters(pages, outline, names).map((c) => [c.number ?? c.title, c.start, c.end]);

describe("chapters named in a title", () => {
  it.each<[string, number[]]>([
    ["Chapter 8", [8]],
    ["Ch. 5 & 6", [5, 6]],
    ["Chapters 3-5: Cells", [3, 4, 5]],
    ["Ch 5, 6 and 7", [5, 6, 7]],
    ["CH08_Lecture_Slides.pptx", [8]],
    ["Chap 3 to 5", [3, 4, 5]],
    ["Chapter Four", [4]],
    ["Chapter IV", [4]],
    ["Ch 5.2 and 5.4", [5]],
    ["Chapter 5-2", [5]],
    ["Ch 5 - 2026 slides", [5]],
    ["Chapter 5, 6th edition", [5]],
    ["Chapter 2026", []],
    ["CHEM 1211 Lecture 5", []],
    ["Week 5: Research chat 3", []],
    ["Chapters in this course", []],
  ])("%s", (title, chapters) => expect(mentionedChapters(title)).toEqual(chapters));
});

describe("chapter headings", () => {
  it.each<[string, number | null]>([
    ["CHAPTER 8", 8],
    ["Chapter 8: Photosynthesis", 8],
    ["214 Chapter 8 | Photosynthesis", 8],
    ["Chapter Eight Photosynthesis", 8],
    ["Chapter 8 explains how plants grow", null],
    ["Chapter 8, we saw that", null],
    ["In Chapter 8", null],
    ["Chapter summary", null],
  ])("%s", (line, number) => expect(chapterHeading(line)).toBe(number));
});

describe("finding a book's chapters", () => {
  it("reads them from numbered bookmarks, up to the next one at that level", () => {
    const outline = [
      entry("Contents", 2), entry("Part One", 4),
      entry("1 Cells", 5, 1), entry("1.1 Membranes", 7, 2), entry("2 Energy", 20, 1),
      entry("Part Two", 40), entry("3. Genes", 41, 1), entry("Index", 90),
    ];
    expect(ranges(pagesWith(100, {}), outline)).toEqual([[1, 5, 20], [2, 20, 40], [3, 41, 90]]);
  });

  it("reads them from the pages when the bookmarks don't help", () => {
    const pages = pagesWith(60, {
      3: "Contents\nChapter 1 Cells\nChapter 2 Energy\nChapter 3 Genes",
      10: "CHAPTER\n1\nCells",
      12: `Chapter 3. Genes are covered later.\n${TEXT}`,
      20: "CHAPTER 2\nEnergy",
      21: `${TEXT}42 Chapter 2 Energy`,
      30: "CHAPTER 3\nGenes",
      31: `Chapter 3 | Genes\n${TEXT}`,
      50: `Appendix A\n${TEXT}`,
    });
    expect(ranges(pages, [entry("Cover", 0), entry("Index", 55)])).toEqual([[1, 10, 20], [2, 20, 30], [3, 30, 50]]);
  });

  it("doesn't take section numbers that start over for chapters", () => {
    const outline = ["Cells", "Energy", "Genes"].flatMap((title, i) => [
      entry(title, i * 20), ...[1, 2, 3].map((n) => entry(`${n}. Section`, i * 20 + n, 1)),
    ]);
    expect(ranges(pagesWith(60, {}), outline)).toEqual([["Cells", 0, 20], ["Energy", 20, 40], ["Genes", 40, 60]]);
  });

  it("treats a PDF named after one chapter as that chapter", () => {
    expect(ranges(pagesWith(20, {}), [entry("1 Intro", 0), entry("2 Methods", 5)], ["", "Campbell_ch08.pdf"])).toEqual([[8, 0, 20]]);
  });

  it("finds none in a book that doesn't mark them", () => {
    expect(ranges(pagesWith(50, {}))).toEqual([]);
  });
});
