import { useState } from "preact/hooks";
import type { Course } from "../lib/d2l";
import { currentCourses, useApp } from "./hooks";

export function CourseSelect({ value, onChange }: { value: Course | null; onChange: (c: Course | null) => void }) {
  const { courses, coursesError, reloadCourses, settings } = useApp();
  const [showAll, setShowAll] = useState(false);

  if (coursesError) {
    return (
      <div class="error">
        <p>{coursesError}</p>
        <p class="small">
          Open <a href={settings.d2lOrigin + "/d2l/home"} target="_blank" rel="noreferrer">D2L</a> in a tab and sign in,
          then{" "}
          <button class="link" onClick={reloadCourses}>
            try again
          </button>
          .
        </p>
      </div>
    );
  }
  if (!courses) return <p class="muted">Loading your courses…</p>;

  const list = showAll ? [...courses].sort((a, b) => a.name.localeCompare(b.name)) : currentCourses(courses);
  // Missed questions can lead back to a past course, which would otherwise show as blank.
  if (value && !list.some((c) => c.id === value.id)) list.push(value);
  return (
    <div>
      <label class="field">
        <span>Course</span>
        <select
          value={value?.id ?? ""}
          onChange={(e) => onChange(courses.find((c) => c.id === Number(e.currentTarget.value)) ?? null)}
        >
          <option value="">Choose a course</option>
          {list.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label class="check small">
        <input type="checkbox" checked={showAll} onChange={() => setShowAll(!showAll)} />
        Show past courses
      </label>
    </div>
  );
}
