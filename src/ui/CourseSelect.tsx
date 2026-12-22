import type { Course } from "../lib/d2l";
import { currentCourses, useApp } from "./hooks";

export function CourseSelect({ value, onChange }: { value: Course | null; onChange: (c: Course | null) => void }) {
  const { courses } = useApp();
  if (!courses) return <CoursesPending />;

  const current = currentCourses(courses);
  const others = courses.filter((c) => !current.includes(c)).sort((a, b) => a.name.localeCompare(b.name));
  const options = (list: Course[]) =>
    list.map((c) => (
      <option key={c.id} value={c.id}>
        {c.name}
      </option>
    ));
  return (
    <label class="field">
      <span>Course</span>
      <select
        value={value?.id ?? ""}
        onChange={(e) => onChange(courses.find((c) => c.id === Number(e.currentTarget.value)) ?? null)}
      >
        <option value="">Choose a course</option>
        {current.length > 0 && <optgroup label="This term">{options(current)}</optgroup>}
        {others.length > 0 && <optgroup label="Past and other courses">{options(others)}</optgroup>}
      </select>
    </label>
  );
}

/** Shown while there's no course list yet, or instead of it when D2L couldn't be read. */
export function CoursesPending() {
  const { coursesError, reloadCourses, settings } = useApp();
  if (!coursesError) return <p class="muted">Loading your courses…</p>;
  return (
    <div class="stack" role="alert">
      <p class="error">{coursesError}</p>
      <div class="row">
        <a href={settings.d2lOrigin + "/d2l/home"} target="_blank" rel="noreferrer">
          Open D2L to sign in
        </a>
        <button class="secondary" onClick={reloadCourses}>
          Try again
        </button>
      </div>
    </div>
  );
}
