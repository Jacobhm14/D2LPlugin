import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { digestSyllabus, generateWeekPlan, type PlanInput } from "../lib/claude";
import { addDays, dayLabel, localStamp, minutesBetween, showDate, showTime, startOfWeek, ymd } from "../lib/dates";
import { findSyllabusTopics, type Course, type Topic } from "../lib/d2l";
import { extractSource } from "../lib/extract";
import { planToIcs } from "../lib/ics";
import { deletePlan, getDigest, listPlans, saveDigest, savePlan, type SavedPlan } from "../lib/library";
import type { WeekPlan } from "../lib/schemas";
import { CoursesPending } from "./CourseSelect";
import { currentCourses, errorMessage, useApp, useArrivals } from "./hooks";
import { ActionBar, BackButton, Disclosure, Icon, SavedRow } from "./parts";

interface CourseRow {
  course: Course;
  include: boolean;
  candidates: Topic[] | null; // null while loading
  syllabusTopicId: number | null; // null = none
  error?: string;
}

function defaultWeek(): Date {
  const now = new Date();
  const mon = startOfWeek(now);
  // From Friday on, plan the coming week.
  return now.getDay() === 0 || now.getDay() >= 5 ? addDays(mon, 7) : mon;
}

export function PlannerTab() {
  const { d2l, settings, courses, goTo } = useApp();
  const [weekStart, setWeekStart] = useState<Date>(defaultWeek);
  const [rows, setRows] = useState<CourseRow[]>([]);
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<SavedPlan | null>(null);
  const [plans, setPlans] = useState<SavedPlan[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const refreshPlans = () => listPlans().then(setPlans);
  useEffect(() => void refreshPlans(), []);
  useArrivals("plans", async (ids) => {
    const list = await listPlans();
    setPlans(list);
    // Removing a block saves the whole open plan, so an old one would undo what arrived.
    setPlan((open) => (open && ids.includes(open.id) ? (list.find((p) => p.id === open.id) ?? null) : open));
  });

  // Build course rows and look for syllabus files in each course.
  useEffect(() => {
    if (!courses) return;
    const cur = currentCourses(courses);
    setRows(cur.map((c) => ({ course: c, include: true, candidates: null, syllabusTopicId: null })));
    cur.forEach(async (c) => {
      try {
        const toc = await d2l.getToc(c.id);
        const cands = findSyllabusTopics(toc);
        let chosen = cands[0]?.id ?? null;
        for (const t of cands) {
          if (await getDigest(c.id, t.id)) {
            chosen = t.id;
            break;
          }
        }
        update(c.id, { candidates: cands, syllabusTopicId: chosen });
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
              digest,
            };
            await saveDigest(d);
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
        plan: weekPlan,
      };
      await savePlan(rec);
      await refreshPlans();
      setPlan(rec);
    } catch (e) {
      if (!ac.signal.aborted) setError(errorMessage(e));
    } finally {
      setStatus(null);
      abortRef.current = null;
    }
  }

  if (plan) {
    return (
      <PlanView
        saved={plan}
        onBack={() => {
          setPlan(null);
          void refreshPlans(); // Blocks may have been removed. Reopening the old plan would bring them back.
        }}
        onChange={async (p) => {
          const rec = { ...plan, plan: p };
          setPlan(rec);
          await savePlan(rec);
        }}
      />
    );
  }

  const thisMon = startOfWeek(new Date());
  const included = rows.filter((r) => r.include).length;
  const isCurrent = (p: SavedPlan) => p.id >= ymd(thisMon);
  const planList = (list: SavedPlan[]) => (
    <ul class="list">
      {list.map((p) => (
        <SavedRow
          key={p.id}
          title={weekName(p.id)}
          detail={`${p.plan.blocks.length} study block${p.plan.blocks.length === 1 ? "" : "s"}`}
          side={p.id === ymd(thisMon) ? "This week" : undefined}
          question={`Delete the plan for ${showDate(p.id, { month: "short", day: "numeric" })}?`}
          onOpen={() => setPlan(p)}
          onDelete={async () => {
            await deletePlan(p.id);
            void refreshPlans();
          }}
        />
      ))}
    </ul>
  );
  const current = plans.filter(isCurrent).reverse(); // Soonest first
  const earlier = plans.filter((p) => !isCurrent(p));

  return (
    <div class="page gap">
      {current.length > 0 && (
        <section class="section">
          <h2>Your plans</h2>
          {planList(current)}
        </section>
      )}

      <section class="section">
        <h2>Plan a week</h2>
        <label class="field">
          <span>Week</span>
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
                  {label} (from {d.toLocaleDateString(undefined, { month: "short", day: "numeric" })})
                </option>
              );
            })}
          </select>
        </label>

        {courses ? (
          <fieldset class="courses">
            <legend>Courses, and the syllabus to use for each</legend>
            {rows.length === 0 && <p class="muted">No current courses found.</p>}
            {rows.map((r) => (
              <CourseChoice key={r.course.id} row={r} disabled={!!status} update={(patch) => update(r.course.id, patch)} />
            ))}
          </fieldset>
        ) : (
          <CoursesPending />
        )}

        <label class="field">
          <span>
            Anything special this week? <span class="optional">(optional)</span>
          </span>
          <textarea
            rows={2}
            value={notes}
            placeholder="e.g. away Saturday, exam in Bio on Thursday"
            onInput={(e) => setNotes(e.currentTarget.value)}
          />
        </label>
        <p class="small muted">
          Plans {settings.planner.weekdayHours} h of study on weekdays and {settings.planner.weekendHours} h on weekend days,
          between {showTime(settings.planner.dayStart)} and {showTime(settings.planner.dayEnd)}.{" "}
          <button class="link" onClick={() => goTo("settings")}>
            Change study hours
          </button>
        </p>
      </section>

      {earlier.length > 0 && (
        <Disclosure title="Earlier plans" summary={String(earlier.length)}>
          {planList(earlier)}
        </Disclosure>
      )}

      <ActionBar
        status={status}
        onCancel={() => abortRef.current?.abort()}
        error={error}
        hint={
          !included
            ? "Select at least one course"
            : plans.some((p) => p.id === ymd(weekStart))
              ? "Replaces your plan for this week"
              : `${included} course${included === 1 ? "" : "s"} selected`
        }
      >
        <button class="primary" disabled={!included} onClick={build}>
          Build weekly plan
        </button>
      </ActionBar>
    </div>
  );
}

const weekName = (id: string) => `Week of ${showDate(id, { month: "short", day: "numeric" })}`;

function CourseChoice({ row: r, disabled, update }: { row: CourseRow; disabled: boolean; update: (patch: Partial<CourseRow>) => void }) {
  return (
    <div class="course-row">
      <label class="check">
        <input type="checkbox" checked={r.include} disabled={disabled} onChange={() => update({ include: !r.include })} />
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
              disabled={disabled}
              onChange={(e) => update({ syllabusTopicId: e.currentTarget.value ? Number(e.currentTarget.value) : null })}
            >
              <option value="">No syllabus, only D2L dates</option>
              {r.candidates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          )}
          {r.error && <span class="small error">{r.error}</span>}
        </div>
      )}
    </div>
  );
}

const KIND_LABELS: Record<WeekPlan["blocks"][number]["kind"], string> = {
  reading: "Reading",
  assignment: "Assignment",
  study: "Study",
  exam_prep: "Exam prep",
  review: "Review",
  project: "Project",
};

function PlanView({ saved, onBack, onChange }: { saved: SavedPlan; onBack: () => void; onChange: (p: WeekPlan) => void }) {
  const p = saved.plan;
  const [includeDeadlines, setIncludeDeadlines] = useState(true);
  const [reminder, setReminder] = useState(10);

  const days = new Map<string, WeekPlan["blocks"]>();
  for (const b of [...p.blocks].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))) {
    days.set(b.date, [...(days.get(b.date) ?? []), b]);
  }
  const hours = p.blocks.reduce((s, b) => s + Math.max(0, minutesBetween(b.start, b.end)), 0) / 60;
  const deadlines = [...p.deadlines].sort((a, b) => (a.date + (a.time ?? "")).localeCompare(b.date + (b.time ?? "")));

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
    <div class="page gap">
      <div class="intro">
        <BackButton onClick={onBack}>Planner</BackButton>
        <h2>{weekName(saved.id)}</h2>
        <p>{p.overview}</p>
      </div>

      {deadlines.length > 0 && (
        <section class="section">
          <h3>Deadlines</h3>
          <dl class="deadlines">
            {deadlines.map((d, i) => (
              <Fragment key={i}>
                <dt>
                  {showDate(d.date)}
                  {d.time && <span class="small block">{showTime(d.time)}</span>}
                </dt>
                <dd>
                  {d.title}
                  <span class="small muted block">{d.course}</span>
                </dd>
              </Fragment>
            ))}
          </dl>
        </section>
      )}

      {[...days.entries()].map(([date, blocks]) => (
        <section key={date} class="section">
          <h3>{showDate(date, { weekday: "long", month: "short", day: "numeric" })}</h3>
          <ul class="blocks">
            {blocks.map((b) => (
              <li key={b.date + b.start + b.title} class={`plan-block kind-${b.kind}`}>
                <div class="grow">
                  <p class="block-when">
                    <span>{showTime(b.start, b.end)}</span>
                    <span class="block-kind">{KIND_LABELS[b.kind]}</span>
                  </p>
                  <strong>{b.title}</strong>
                  <p class="block-course">{b.course}</p>
                  <p class="block-details">{b.details}</p>
                </div>
                <button
                  class="icon"
                  title="Remove from plan"
                  aria-label={`Remove ${b.title}`}
                  onClick={() => onChange({ ...p, blocks: p.blocks.filter((x) => x !== b) })}
                >
                  <Icon name="close" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {p.tips.length > 0 && (
        <section class="section">
          <h3>Tips</h3>
          <ul class="tips">
            {p.tips.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </section>
      )}

      <section class="section" aria-label="Calendar file">
        <Disclosure title="Calendar options" summary={reminder ? `Reminds you ${reminder} min before` : "No reminders"}>
          <label class="check">
            <input type="checkbox" checked={includeDeadlines} onChange={() => setIncludeDeadlines(!includeDeadlines)} />
            <span>Include deadlines</span>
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
          <p class="small muted">
            In Outlook on your computer, open the downloaded file. In Outlook on the web, go to Calendar, Add calendar, Upload
            from file.
          </p>
        </Disclosure>
      </section>

      <ActionBar
        status={null}
        onCancel={() => {}}
        error={null}
        hint={`${hours.toFixed(1).replace(/\.0$/, "")} hours in ${p.blocks.length} block${p.blocks.length === 1 ? "" : "s"}`}
      >
        <button class="primary" onClick={download}>
          Download for Outlook
        </button>
      </ActionBar>
    </div>
  );
}
