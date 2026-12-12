// iCalendar (RFC 5545) export. Outlook (desktop, web and mobile) imports .ics files.
import type { WeekPlan } from "./schemas";
import { localDateTime, pad } from "./dates";

function utcStamp(d: Date): string {
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

function dateOnly(date: string): string {
  return date.replace(/-/g, "");
}

export function escapeText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Folds a content line to 75 octets per RFC 5545 §3.1. */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  let curBytes = 0;
  const limitFor = () => (out.length === 0 ? 75 : 74); // continuation lines start with a space
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (curBytes + b > limitFor()) {
      out.push(cur);
      cur = "";
      curBytes = 0;
    }
    cur += ch;
    curBytes += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export interface IcsOptions {
  includeDeadlines: boolean;
  /** Minutes before a study block to remind; 0 for none. */
  reminderMinutes: number;
  now?: Date;
  uidSeed?: string;
}

export function planToIcs(plan: WeekPlan, opts: IcsOptions): string {
  const now = opts.now ?? new Date();
  const seed = opts.uidSeed ?? String(now.getTime());
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//D2L Study Planner//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Study plan",
  ];

  plan.blocks.forEach((b, i) => {
    const start = localDateTime(b.date, b.start);
    const end = localDateTime(b.date, b.end);
    lines.push(
      "BEGIN:VEVENT",
      `UID:block-${seed}-${i}@d2l-study-planner`,
      `DTSTAMP:${utcStamp(now)}`,
      `DTSTART:${utcStamp(start)}`,
      `DTEND:${utcStamp(end)}`,
      `SUMMARY:${escapeText(`${b.course}: ${b.title}`)}`,
      `DESCRIPTION:${escapeText(b.details)}`,
      `CATEGORIES:${escapeText(b.kind.replace("_", " "))}`,
      "TRANSP:OPAQUE",
    );
    if (opts.reminderMinutes > 0) {
      lines.push(
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        `DESCRIPTION:${escapeText(b.title)}`,
        `TRIGGER:-PT${opts.reminderMinutes}M`,
        "END:VALARM",
      );
    }
    lines.push("END:VEVENT");
  });

  if (opts.includeDeadlines) {
    plan.deadlines.forEach((d, i) => {
      lines.push("BEGIN:VEVENT", `UID:due-${seed}-${i}@d2l-study-planner`, `DTSTAMP:${utcStamp(now)}`);
      if (d.time) {
        const due = localDateTime(d.date, d.time);
        const start = new Date(due.getTime() - 15 * 60_000);
        lines.push(`DTSTART:${utcStamp(start)}`, `DTEND:${utcStamp(due)}`);
      } else {
        const [y, m, day] = d.date.split("-").map(Number);
        const next = new Date(y, m - 1, day + 1);
        const nextStr = `${next.getFullYear()}${pad(next.getMonth() + 1)}${pad(next.getDate())}`;
        lines.push(`DTSTART;VALUE=DATE:${dateOnly(d.date)}`, `DTEND;VALUE=DATE:${nextStr}`);
      }
      lines.push(
        `SUMMARY:${escapeText(`DUE ${d.course}: ${d.title}`)}`,
        "TRANSP:TRANSPARENT",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        `DESCRIPTION:${escapeText(`Due: ${d.title}`)}`,
        "TRIGGER:-P1D",
        "END:VALARM",
        "END:VEVENT",
      );
    });
  }

  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
