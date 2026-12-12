import { describe, expect, it } from "vitest";
import { escapeText, foldLine, planToIcs } from "../src/lib/ics";
import type { WeekPlan } from "../src/lib/schemas";

const plan: WeekPlan = {
  overview: "x",
  deadlines: [
    { date: "2026-12-16", time: "23:59", course: "BIOL 1107", title: "Lab report", source: "d2l" },
    { date: "2026-12-18", time: null, course: "ENGL 1101", title: "Essay draft", source: "syllabus" },
  ],
  blocks: [
    {
      date: "2026-12-14",
      start: "09:00",
      end: "09:50",
      course: "BIOL 1107",
      title: "Read Ch. 4; outline, then quiz yourself",
      kind: "reading",
      details: "Line one\nLine two, with comma; and semicolon",
    },
  ],
  tips: [],
};

describe("ics", () => {
  it("escapes special characters", () => {
    expect(escapeText("a,b;c\\d\ne")).toBe("a\\,b\;c\\\\d\\ne");
  });

  it("folds long lines to 75 octets", () => {
    const line = "DESCRIPTION:" + "é".repeat(100);
    const folded = foldLine(line).split("\r\n");
    for (const l of folded) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(folded.slice(1).every((l) => l.startsWith(" "))).toBe(true);
    expect(folded.map((l, i) => (i ? l.slice(1) : l)).join("")).toBe(line);
  });

  it("builds a calendar with blocks, deadlines and alarms", () => {
    const ics = planToIcs(plan, { includeDeadlines: true, reminderMinutes: 10, now: new Date(Date.UTC(2026, 11, 12)), uidSeed: "t" });
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(3);
    const start = new Date(2026, 11, 14, 9, 0);
    const stamp = start.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    expect(ics).toContain(`DTSTART:${stamp}`);
    expect(ics).toContain("TRIGGER:-PT10M");
    expect(ics).toContain("SUMMARY:BIOL 1107: Read Ch. 4\; outline\\, then quiz yourself");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261218");
    expect(ics).toContain("DTEND;VALUE=DATE:20261219");
  });

  it("can leave deadlines and reminders out", () => {
    const ics = planToIcs(plan, { includeDeadlines: false, reminderMinutes: 0 });
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).not.toContain("VALARM");
  });
});
