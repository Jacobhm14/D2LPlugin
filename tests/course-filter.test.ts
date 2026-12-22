import { describe, expect, it } from "vitest";
import { countByCourse } from "../src/ui/CourseFilter";

describe("course filter", () => {
  it("lists each course once, by name, with its count", () => {
    const from = (courseId: number, courseName: string) => ({ courseId, courseName });
    expect(countByCourse([from(2, "CHEM 1212"), from(1, "ACCT 2101"), from(2, "CHEM 1212 (old name)")])).toEqual([
      { id: 1, name: "ACCT 2101", count: 1 },
      { id: 2, name: "CHEM 1212", count: 2 },
    ]);
    expect(countByCourse([])).toEqual([]);
  });
});
