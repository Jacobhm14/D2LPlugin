import { useEffect, useRef, useState } from "preact/hooks";
import { flattenTopics, type ContentModule, type Course, type Topic } from "../lib/d2l";
import { CourseSelect } from "./CourseSelect";
import { errorMessage, useApp } from "./hooks";
import { TextbookPanel } from "./TextbookPanel";

/** The course, files and textbooks chosen in one place. Study and the tutor each have their own. */
export function useSourcePicker() {
  const { d2l, pageContext, courses } = useApp();
  const [course, setCourse] = useState<Course | null>(null);
  const [toc, setToc] = useState<ContentModule[] | null>(null);
  const [tocError, setTocError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [books, setBooks] = useState<string[]>([]);
  /** Files to tick once their course has loaded. */
  const wanted = useRef<number[] | null>(null);

  // Preselect the course of the D2L page in the active tab.
  useEffect(() => {
    if (!course && pageContext && courses) {
      const c = courses.find((x) => x.id === pageContext.courseId);
      if (c) setCourse(c);
    }
  }, [pageContext, courses]);

  useEffect(() => {
    setToc(null);
    setTocError(null);
    setSelected(new Set());
    if (!course) return;
    let current = true;
    d2l
      .getToc(course.id)
      .then((t) => {
        if (!current) return;
        setToc(t);
        if (wanted.current) {
          setSelected(new Set(wanted.current));
          wanted.current = null;
        } else if (pageContext?.courseId === course.id && pageContext.topicId) {
          setSelected(new Set([pageContext.topicId]));
        }
      })
      .catch((e) => current && setTocError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [course?.id]);

  const toggle = (id: number) => {
    const s = new Set(selected);
    s.has(id) ? s.delete(id) : s.add(id);
    setSelected(s);
  };

  /** Chooses a course and ticks files in it from code, e.g. the files a missed question came from. */
  const preset = (courseId: number, topicIds: number[]) => {
    const c = courses?.find((x) => x.id === courseId);
    if (!c) return;
    if (c.id === course?.id && toc) {
      setSelected(new Set(topicIds));
    } else {
      wanted.current = topicIds;
      setCourse(c);
    }
  };

  const chosen = toc ? flattenTopics(toc).filter((t) => selected.has(t.id)) : [];
  return {
    course,
    setCourse: (c: Course | null) => {
      wanted.current = null;
      setCourse(c);
    },
    toc,
    tocError,
    selected,
    toggle,
    preset,
    books,
    setBooks,
    chosen,
  };
}
export type Picker = ReturnType<typeof useSourcePicker>;

/** Course and file choice. Goes inside a card. */
export function SourcePicker({ picker }: { picker: Picker }) {
  const { pageContext } = useApp();
  const { course, setCourse, toc, tocError, selected, toggle } = picker;
  return (
    <>
      <CourseSelect value={course} onChange={setCourse} />
      {course && !toc && !tocError && <p class="muted">Loading content…</p>}
      {tocError && <p class="error">{tocError}</p>}
      {toc && (
        <>
          {pageContext?.courseId === course?.id && pageContext?.topicId && selected.has(pageContext.topicId) && (
            <p class="hint">The topic open in your D2L tab is selected.</p>
          )}
          <div class="tree" role="group" aria-label="Course content">
            {toc.length === 0 && <p class="muted">This course has no content yet.</p>}
            {toc.map((m) => (
              <ModuleNode key={m.id} module={m} selected={selected} toggle={toggle} depth={0} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** The chosen course's textbooks, in their own card. */
export function BookPicker({ picker, disabled }: { picker: Picker; disabled?: boolean }) {
  if (!picker.course) return null;
  return (
    <section class="card">
      <TextbookPanel courseId={picker.course.id} selected={picker.books} onChange={picker.setBooks} disabled={disabled} />
    </section>
  );
}

function ModuleNode(props: {
  module: ContentModule;
  selected: Set<number>;
  toggle: (id: number) => void;
  depth: number;
}) {
  const { module: m, selected, toggle, depth } = props;
  const [open, setOpen] = useState(false);
  const all = flattenTopics([m]).filter(readable);
  const count = all.filter((t) => selected.has(t.id)).length;
  return (
    <div class="module">
      <button class="module-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class="caret">{open ? "▾" : "▸"}</span>
        <span class="grow left">{m.title}</span>
        {count > 0 && <span class="badge">{count}</span>}
      </button>
      {open && (
        <div class="module-body">
          {m.topics.map((t) => (
            <TopicRow key={t.id} topic={t} checked={selected.has(t.id)} toggle={toggle} />
          ))}
          {m.modules.map((c) => (
            <ModuleNode key={c.id} module={c} selected={selected} toggle={toggle} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  );
}

function readable(t: Topic): boolean {
  return t.type === "File";
}

function TopicRow({ topic, checked, toggle }: { topic: Topic; checked: boolean; toggle: (id: number) => void }) {
  const ok = readable(topic);
  return (
    <label class={ok ? "topic" : "topic disabled"} title={ok ? "" : "Links to outside sites can't be read yet"}>
      <input type="checkbox" checked={checked} disabled={!ok} onChange={() => toggle(topic.id)} />
      <span>{topic.title}</span>
    </label>
  );
}
