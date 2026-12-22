// Local-time date helpers. D2L returns UTC ISO strings; the plan uses local dates.

export function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Monday 00:00 local of the week containing d. */
export function startOfWeek(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (x.getDay() + 6) % 7; // Mon=0
  x.setDate(x.getDate() - dow);
  return x;
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function dayLabel(d: Date): string {
  return `${DOW[d.getDay()]} ${ymd(d)}`;
}

/** "Tue 2026-12-15 23:59" in local time. */
export function localStamp(iso: string): string {
  const d = new Date(iso);
  return `${dayLabel(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A plan's date for people, e.g. "Mon, Dec 21". Text that isn't a date comes back as it is. */
export function showDate(date: string, options: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }): string {
  const d = localDateTime(date, "00:00");
  return isNaN(d.getTime()) ? date : d.toLocaleDateString(undefined, options);
}

/** A plan's times for people, e.g. "4:00 – 4:50 PM". Text that isn't a time comes back as it is. */
export function showTime(start: string, end?: string): string {
  const format = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  const isTime = (t: string) => /^\d{1,2}:\d{2}$/.test(t);
  if (!isTime(start) || (end !== undefined && !isTime(end))) return end === undefined ? start : `${start}–${end}`;
  const at = (t: string) => localDateTime("2026-01-01", t);
  // Out of order, a range would come out swapped or with dates.
  if (end === undefined || at(end) <= at(start)) return [start, end].filter((t) => t !== undefined).map((t) => format.format(at(t))).join(" – ");
  return format.formatRange(at(start), at(end));
}

/** Parses "YYYY-MM-DD" + "HH:MM" as a local Date. */
export function localDateTime(date: string, time: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  return new Date(y, m - 1, d, hh || 0, mm || 0);
}

export function minutesBetween(start: string, end: string): number {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  return eh * 60 + em - (sh * 60 + sm);
}
