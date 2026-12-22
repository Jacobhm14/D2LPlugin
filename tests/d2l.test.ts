import { describe, expect, it } from "vitest";
import { findSyllabusTopics, flattenTopics, parseContentUrl, parseToc, pickVersion } from "../src/lib/d2l";

const raw = {
  Modules: [
    {
      ModuleId: 1,
      Title: "Start Here",
      Modules: [],
      Topics: [
        { TopicId: 10, Title: "Course Syllabus Fall 2026", Url: "/content/syllabus.pdf", TypeIdentifier: "File" },
        { TopicId: 11, Title: "Welcome video", Url: "https://youtube.com/x", TypeIdentifier: "Link" },
      ],
    },
    {
      ModuleId: 2,
      Title: "Week 1",
      Modules: [
        {
          ModuleId: 3,
          Title: "Readings",
          Modules: [],
          Topics: [{ TopicId: 12, Title: "Chapter 1 slides", Url: "/content/ch1.pptx", TypeIdentifier: "File" }],
        },
      ],
      Topics: [{ TopicId: 13, Title: "Tentative schedule", Url: "/content/sched.docx", TypeIdentifier: "File" }],
    },
    { ModuleId: 4, Title: "Hidden", Modules: [], Topics: [], IsHidden: true },
  ],
};

describe("d2l", () => {
  it("parses the table of contents with paths and hides hidden modules", () => {
    const toc = parseToc(raw);
    expect(toc.map((m) => m.title)).toEqual(["Start Here", "Week 1"]);
    const topics = flattenTopics(toc);
    expect(topics.map((t) => t.id)).toEqual([10, 11, 13, 12]);
    expect(topics.find((t) => t.id === 12)!.path).toEqual(["Week 1", "Readings"]);
  });

  it("finds syllabus-like files, best first, and skips links", () => {
    const found = findSyllabusTopics(parseToc(raw));
    expect(found[0].id).toBe(10);
    expect(found.map((t) => t.id)).toContain(13);
    expect(found.map((t) => t.id)).not.toContain(11);
  });

  it("reads course and topic ids from D2L URLs", () => {
    expect(parseContentUrl("https://x/d2l/le/content/12345/viewContent/678/View")).toEqual({ courseId: 12345, topicId: 678 });
    expect(parseContentUrl("https://x/d2l/le/content/12345/fullscreen/678/View")).toEqual({ courseId: 12345, topicId: 678 });
    expect(parseContentUrl("https://x/d2l/le/lessons/12345/topics/678")).toEqual({ courseId: 12345, topicId: 678 });
    expect(parseContentUrl("https://x/d2l/le/lessons/12345/units/9")).toEqual({ courseId: 12345, topicId: null });
    expect(parseContentUrl("https://x/d2l/home/12345")).toEqual({ courseId: 12345, topicId: null });
    expect(parseContentUrl("https://x/d2l/home")).toBeNull();
  });

  it("picks API versions with a fallback", () => {
    const v = [{ ProductCode: "le", LatestVersion: "1.80" }];
    expect(pickVersion(v, "le", "1.0")).toBe("1.80");
    expect(pickVersion(v, "lp", "1.46")).toBe("1.46");
  });
});
