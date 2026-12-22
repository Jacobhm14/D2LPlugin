import { useState } from "preact/hooks";

interface FromCourse {
  courseId: number;
  courseName: string;
}

/** The courses these came from, by name, with how many came from each. A renamed course goes by its first name in the list. */
export function countByCourse(items: FromCourse[]): { id: number; name: string; count: number }[] {
  const courses = new Map<number, { id: number; name: string; count: number }>();
  for (const { courseId: id, courseName: name } of items) {
    const c = courses.get(id);
    if (c) c.count++;
    else courses.set(id, { id, name, count: 1 });
  }
  return [...courses.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Narrows a saved list to one course. `picker` is null while there's only one course to choose from. */
export function useCourseFilter<T extends FromCourse>(items: T[]) {
  const [chosen, setChosen] = useState<number | null>(null);
  const courses = countByCourse(items);
  // Deleting a course's last item takes the course off the menu, so the list goes back to showing everything.
  const courseId = courses.length > 1 && courses.some((c) => c.id === chosen) ? chosen : null;

  const picker = courses.length > 1 && (
    <label class="field">
      <span>Course</span>
      <select value={courseId ?? ""} onChange={(e) => setChosen(e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
        <option value="">All courses ({items.length})</option>
        {courses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name} ({c.count})
          </option>
        ))}
      </select>
    </label>
  );
  return {
    shown: courseId === null ? items : items.filter((x) => x.courseId === courseId),
    picker: picker || null,
    showAll: () => setChosen(null),
  };
}
