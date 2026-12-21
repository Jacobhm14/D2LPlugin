import { useEffect, useRef, useState } from "preact/hooks";
import { digestSyllabus, generateWeekPlan, type PlanInput } from "../lib/claude";
import { addDays, dayLabel, localStamp, minutesBetween, startOfWeek, ymd } from "../lib/dates";
import { findSyllabusTopics, type Course, type Topic } from "../lib/d2l";
import { extractSource } from "../lib/extract";
import { planToIcs } from "../lib/ics";
import { deletePlan, getDigest, listPlans, saveDigest, savePlan, type SavedPlan } from "../lib/library";
import type { WeekPlan } from "../lib/schemas";
import { currentCourses, errorMessage, useApp } from "./hooks";

interface CourseRow {
  course: Course;
  include: boolean;
  candidates: Topic[] | null; // null while loading
  syllabusTopicId: number | null; // null = none
  digestReady: boolean;
  error?: string;
}

function defaultWeek(now = new Date()): Date {
  const mon = startOfWeek(now);
  // From Friday on, plan the coming week.
  return now.getDay() === 0 || now.getDay() >= 5 ? addDays(mon, 7) : mon;
}

export function PlannerTab() {
  const { d2l, settings, courses, goTo } = useApp();
  const [weekStart, setWeekStart] = useState<Date>(() => defaultWeek());
  const [rows, setRows] = useState<CourseRow[]>([]);
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<SavedPlan | null>(null);
  const [plans, setPlans] = useState<SavedPlan[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const refreshPlans = () => listPlans().then(setPlans);
  useEffect(() => void refreshPlans(), []);

  // Build course rows and look for syllabus files in each course.
  useEffect(() => {
    if (!courses) return;
    const cur = currentCourses(courses);
    setRows(cur.map((c) => ({ course: c, include: true, candidates: null, syllabusTopicId: null, digestReady: false })));
    cur.forEach(async (c) => {
      try {
        const toc = await d2l.getToc(c.id);
        const cands = findSyllabusTopics(toc);
        let chosen = cands[0]?.id ?? null;
        let ready = false;
        for (const t of cands) {
          if (await getDigest(c.id, t.id)) {
            chosen = t.id;
            ready = true;
            break;
          }
        }
        update(c.id, { candidates: cands, syllabusTopicId: chosen, digestReady: ready });
      } catch (e) {
        update(c.id, { candidates: [], error: errorMessage(e) });
      }
    });
  }, [courses]);

  function update(courseId: number, patch: Partial<CourseRow>) {
    setRows((rs) => rs.map((r) => (r.course.id === courseId ? { ...r, ...patch } : r)));
  }

  async function build() {
    if (settings.connection === "apiKey" && !settings.apiKey) {
      goTo("settings");
      return;
    }
    const included = rows.filter((r) => r.include);
    if (!included.length) return;
    setError(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      // 1. Read syllabi (cached after the first time).
      const digests = new Map<number, Awaited<ReturnType<typeof getDigest>>>();
      for (const r of included) {
        if (r.syllabusTopicId == null) continue;
        let d = await getDigest(r.course.id, r.syllabusTopicId);
        if (!d) {
          const topic = r.candidates?.find((t) => t.id === r.syllabusTopicId);
          setStatus(`Reading the syllabus for ${r.course.name}…`);
          try {
            const file = await d2l.getTopicFile(r.course.id, r.syllabusTopicId);
            const src = await extractSource(topic?.title ?? "Syllabus", file, topic?.url ?? null);
            const digest = await digestSyllabus(settings, r.course.name, src);
            d = {
              courseId: r.course.id,
              topicId: r.syllabusTopicId,
              topicTitle: topic?.title ?? "Syllabus",
              createdAt: new Date().toISOString(),
              digest,
            };
            await saveDigest(d);
            update(r.course.id, { digestReady: true });
          } catch (e) {
            update(r.course.id, { error: `Syllabus skipped: ${errorMessage(e)}` });
          }
        }
        if (ac.signal.aborted) throw new Error("Cancelled.");
        digests.set(r.course.id, d);
      }

      // 2. Dates from D2L: this week plus the next, so upcoming work can be started early.
      setStatus("Collecting due dates from D2L…");
      const ids = included.map((r) => r.course.id);
      const end = addDays(weekStart, 14);
      const [due, events] = await Promise.all([
        d2l.getDueItems(ids, weekStart, end).catch(() => []),
        d2l.getCalendarEvents(ids, weekStart, end).catch(() => []),
      ]);
      const weekEnd = addDays(weekStart, 7);

      const input: PlanInput = {
        weekStart,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        days: Array.from({ length: 7 }, (_, i) => dayLabel(addDays(weekStart, i))),
        prefs: settings.planner,
        extraNotes: notes,
        courses: included.map((r) => ({
          name: r.course.name,
          deadlines: due
            .filter((d) => d.courseId === r.course.id && !d.completed && (d.dueDate || d.endDate))
            .map((d) => {
              const when = (d.dueDate ?? d.endDate)!;
              const after = new Date(when) >= weekEnd ? " (after this week; start early if large)" : "";
              return `${d.name}: due ${localStamp(when)}${after}`;
            }),
          calendar: events
            .filter((e) => e.courseId === r.course.id)
            .map((e) => `${e.title}: ${e.allDay ? dayLabel(new Date(e.start)) + " (all day)" : localStamp(e.start)}`),
          syllabus: digests.get(r.course.id)?.digest ?? null,
        })),
      };

      setStatus("Claude is building your week. This can take a minute.");
      const weekPlan = await generateWeekPlan(settings, input, ac.signal);
      const rec: SavedPlan = {
        id: ymd(weekStart),
        createdAt: new Date().toISOString(),
        courseNames: included.map((r) => r.course.name),
        plan: weekPlan,
      };
      await savePlan(rec);
      await refreshPlans();
      setPlan(rec);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setStatus(null);
      abortRef.current = null;
    }
  }

  if (plan) {
    return (
      <PlanView
        saved={plan}
        onBack={() => setPlan(null)}
        onChange={async (p) => {
          const rec = { ...plan, plan: p };
          setPlan(rec);
          await savePlan(rec);
        }}
      />
    );
  }

  const thisMon = startOfWeek(new Date());
  return (
    <div class="stack">
      <section class="card">
        <h2>Plan a week</h2>
        <label class="field">
          <span>Week starting</span>
          <select
            value={ymd(weekStart)}
            onChange={(e) => {
              const [y, m, d] = e.currentTarget.value.split("-").map(Number);
              setWeekStart(new Date(y, m - 1, d));
            }}
          >
            {[-1, 0, 1, 2, 3].map((n) => {
              const d = addDays(thisMon, n * 7);
              const label = n === 0 ? "This week" : n === 1 ? "Next week" : n === -1 ? "Last week" : `In ${n} weeks`;
              return (
                <option key={n} value={ymd(d)}>
                  {label} · {d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                </option>
              );
            })}
          </select>
        </label>

        <fieldset class="courses">
          <legend>Courses and syllabi</legend>
          {!courses && <p class="muted">Loading your courses…</p>}
          {courses && rows.length === 0 && <p class="muted">No current courses found.</p>}
          {rows.map((r) => (
            <div key={r.course.id} class="course-row">
              <label class="check">
                <input type="checkbox" checked={r.include} onChange={() => update(r.course.id, { include: !r.include })} />
                <span>{r.course.name}</span>
              </label>
              {r.include && (
                <div class="syllabus-pick">
                  {r.candidates === null ? (
                    <span class="muted small">Looking for a syllabus…</span>
                  ) : (
                    <select
                      aria-label={`Syllabus for ${r.course.name}`}
                      value={r.syllabusTopicId ?? ""}
                      onChange={async (e) => {
                        const id = e.currentTarget.value ? Number(e.currentTarget.value) : null;
                        const ready = id != null && !!(await getDigest(r.course.id, id));
                        update(r.course.id, { syllabusTopicId: id, digestReady: ready });
                      }}
                    >
                      <option value="">No syllabus (D2L dates only)</option>
                      {r.candidates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </select>
                  )}
                  {r.digestReady && <span class="small ok-text">Syllabus already read</span>}
                  {r.error && <span class="small error-text">{r.error}</span>}
                </div>
              )}
            </div>
          ))}
        </fieldset>

        <label class="field">
          <span>Anything special this week? (optional)</span>
          <textarea
            rows={2}
            value={notes}
            placeholder="e.g. away Saturday, exam in Bio on Thursday, want extra time for the essay"
            onInput={(e) => setNotes(e.currentTarget.value)}
          />
        </label>
        <p class="small muted">
          Uses your study hours and time window from Settings ({settings.planner.dayStart}–{settings.planner.dayEnd},{" "}
          {settings.planner.weekdayHours}h weekdays, {settings.planner.weekendHours}h weekends).
        </p>
        {status ? (
          <div class="row">
            <span class="spinner" aria-hidden="true" />
            <span class="muted grow">{status}</span>
            <button class="secondary" onClick={() => abortRef.current?.abort()}>
              Cancel
            </button>
          </div>
        ) : (
          <button class="primary" disabled={!rows.some((r) => r.include)} onClick={build}>
            Build weekly plan
          </button>
        )}
        {error && <p class="error">{error}</p>}
      </section>

      {plans.length > 0 && (
        <section class="card">
          <h3>Saved plans</h3>
          <ul class="list">
            {plans.map((p) => (
              <li key={p.id} class="row">
                <button class="link grow left" onClick={() => setPlan(p)}>
                  <strong>Week of {p.id}</strong>
                  <span class="muted small block">{p.plan.blocks.length} study blocks</span>
                </button>
                <button
                  class="icon"
                  title="Delete plan"
                  aria-label={`Delete plan for week of ${p.id}`}
                  onClick={async () => {
                    await deletePlan(p.id);
                    refreshPlans();
                  }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function PlanView({ saved, onBack, onChange }: { saved: SavedPlan; onBack: () => void; onChange: (p: WeekPlan) => void }) {
  const p = saved.plan;
  const [includeDeadlines, setIncludeDeadlines] = useState(true);
  const [reminder, setReminder] = useState(10);

  const days = new Map<string, WeekPlan["blocks"]>();
  for (const b of [...p.blocks].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))) {
    days.set(b.date, [...(days.get(b.date) ?? []), b]);
  }
  const totalMin = p.blocks.reduce((s, b) => s + Math.max(0, minutesBetween(b.start, b.end)), 0);

  const download = () => {
    const ics = planToIcs(p, { includeDeadlines, reminderMinutes: reminder, uidSeed: saved.id });
    const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `study-plan-${saved.id}.ics`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  return (
    <div class="stack">
      <button class="link back" onClick={onBack}>
        ← Back to planner
      </button>
      <section class="card">
        <h2>Week of {saved.id}</h2>
        <p>{p.overview}</p>
        <p class="small muted">
          {p.blocks.length} blocks · {(totalMin / 60).toFixed(1)} hours planned
        </p>
      </section>

      <section class="card">
        <h3>Add to Outlook</h3>
        <label class="check">
          <input type="checkbox" checked={includeDeadlines} onChange={() => setIncludeDeadlines(!includeDeadlines)} />
          Include deadlines
        </label>
        <label class="field">
          <span>Reminder before each block</span>
          <select value={reminder} onChange={(e) => setReminder(Number(e.currentTarget.value))}>
            <option value={0}>None</option>
            <option value={5}>5 minutes</option>
            <option value={10}>10 minutes</option>
            <option value={30}>30 minutes</option>
          </select>
        </label>
        <button class="primary" onClick={download}>
          Download .ics for Outlook
        </button>
        <p class="small muted">
          Outlook desktop: open the downloaded file. Outlook on the web: Calendar → Add calendar → Upload from file.
        </p>
      </section>

      {p.deadlines.length > 0 && (
        <section class="card">
          <h3>Deadlines</h3>
          <ul class="list">
            {[...p.deadlines]
              .sort((a, b) => (a.date + (a.time ?? "")).localeCompare(b.date + (b.time ?? "")))
              .map((d, i) => (
                <li key={i}>
                  <strong>{d.date.slice(5)}{d.time ? ` ${d.time}` : ""}</strong> · {d.course}: {d.title}
                </li>
              ))}
          </ul>
        </section>
      )}

      {[...days.entries()].map(([date, blocks]) => {
        const [y, m, d] = date.split("-").map(Number);
        const label = new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
        return (
          <section key={date} class="card">
            <h3>{label}</h3>
            <ul class="blocks">
              {blocks.map((b) => (
                <li key={b.date + b.start + b.title} class={`plan-block kind-${b.kind}`}>
                  <div class="row">
                    <span class="time">
                      {b.start}–{b.end}
                    </span>
                    <span class="grow">
                      <strong>{b.title}</strong>
                      <span class="small muted block">{b.course}</span>
                    </span>
                    <button
                      class="icon"
                      title="Remove block"
                      aria-label={`Remove ${b.title}`}
                      onClick={() => onChange({ ...p, blocks: p.blocks.filter((x) => x !== b) })}
                    >
                      ×
                    </button>
                  </div>
                  <p class="small">{b.details}</p>
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {p.tips.length > 0 && (
        <section class="card">
          <h3>Tips</h3>
          <ul>
            {p.tips.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
