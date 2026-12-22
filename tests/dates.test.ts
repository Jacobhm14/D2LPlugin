import { describe, expect, it } from "vitest";
import { addDays, minutesBetween, showDate, showTime, startOfWeek, ymd } from "../src/lib/dates";
import { currentCourses } from "../src/ui/hooks";

describe("dates", () => {
  it("finds Monday of the week", () => {
    expect(ymd(startOfWeek(new Date(2026, 11, 12)))).toBe("2026-12-07"); // Saturday
    expect(ymd(startOfWeek(new Date(2026, 11, 13)))).toBe("2026-12-07"); // Sunday
    expect(ymd(startOfWeek(new Date(2026, 11, 14)))).toBe("2026-12-14"); // Monday
    expect(ymd(addDays(new Date(2026, 11, 28), 7))).toBe("2027-01-04");
  });
  it("measures block length", () => {
    expect(minutesBetween("09:10", "10:00")).toBe(50);
  });
  it("shows a plan's dates and times, and leaves other text alone", () => {
    expect(showDate("2026-12-21")).toMatch(/21/);
    expect(showDate("next week")).toBe("next week");
    expect(showTime("16:00", "16:50")).toMatch(/00.+50/);
    expect(showTime("23:30", "00:10")).toMatch(/30.+10/);
    expect(showTime("23:30", "00:10")).not.toMatch(/2026/);
    expect(showTime("noon")).toBe("noon");
    expect(showTime("noon", "13:00")).toBe("noon–13:00");
  });
  it("keeps only current-term courses", () => {
    const now = new Date("2026-12-12T12:00:00Z");
    const base = { code: "", lastAccessed: null, isActive: true };
    const list = currentCourses(
      [
        { ...base, id: 1, name: "Now", startDate: "2026-08-15T00:00:00Z", endDate: "2026-12-20T00:00:00Z" },
        { ...base, id: 2, name: "Old", startDate: "2025-08-15T00:00:00Z", endDate: "2025-12-20T00:00:00Z" },
        { ...base, id: 3, name: "Spring", startDate: "2027-01-05T00:00:00Z", endDate: "2027-05-01T00:00:00Z" },
        { ...base, id: 4, name: "Undated", startDate: null, endDate: null },
        { ...base, id: 5, name: "Inactive", startDate: null, endDate: null, isActive: false },
      ],
      now,
    );
    expect(list.map((c) => c.name).sort()).toEqual(["Now", "Spring", "Undated"]);
  });
});
