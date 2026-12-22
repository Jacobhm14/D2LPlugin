import { useEffect, useRef, useState } from "preact/hooks";
import { flattenTopics, type ContentModule, type Course, type Topic } from "../lib/d2l";
import { extractSource, type ExtractedSource } from "../lib/extract";
import type { AddedSource } from "../lib/library";
import { cleanTitle, pageKey, readOpenPage } from "../lib/open-page";
import { CourseSelect } from "./CourseSelect";
import { errorMessage, useApp } from "./hooks";
import { OpenPageCard, topicFileKind } from "./OpenPageCard";
import { Disclosure, FileButton, Icon } from "./parts";
import { TextbookPanel } from "./TextbookPanel";

const FILE_TYPES = ".pdf,.pptx,.docx,.txt,.md,.html,.vtt,.srt,.png,.jpg,.jpeg";

/** The course, files, pages and textbooks chosen in one place. Study and the tutor each have their own. */
export function useSourcePicker() {
  const { d2l, settings, pageContext, openTab, courses } = useApp();
  const [course, setCourse] = useState<Course | null>(null);
  const [toc, setToc] = useState<ContentModule[] | null>(null);
  const [tocError, setTocError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [books, setBooks] = useState<string[]>([]);
  const [added, setAdded] = useState<AddedSource[]>([]);
  /** D2L topics whose page was checked for videos. */
  const [checkedTopics, setCheckedTopics] = useState<Set<number>>(new Set());
  const [readingPage, setReadingPage] = useState(false);
  const [pageProblem, setPageProblem] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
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
        const open = pageContext?.courseId === course.id && pageContext.topicId ? [pageContext.topicId] : [];
        const tick = wanted.current ?? open;
        wanted.current = null;
        setSelected(new Set(flattenTopics(t).filter((x) => tick.includes(x.id) && readable(x)).map((x) => x.id)));
      })
      .catch((e) => current && setTocError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [course?.id]);

  const openKey = openTab && pageKey(openTab.url);
  useEffect(() => setPageProblem(null), [openKey]);

  const toggle = (id: number) => {
    const s = new Set(selected);
    s.has(id) ? s.delete(id) : s.add(id);
    setSelected(s);
  };

  /** Sets everything but the textbooks from code, e.g. to what a missed question came from. */
  const preset = (courseId: number, topicIds: number[], from: AddedSource[]) => {
    const c = courses?.find((x) => x.id === courseId);
    if (!c) return;
    setAdded(from);
    if (c.id === course?.id && toc) {
      setSelected(new Set(topicIds));
    } else {
      wanted.current = topicIds;
      setCourse(c);
    }
  };

  const topics = toc ? flattenTopics(toc) : [];
  const chosen = topics.filter((t) => selected.has(t.id));
  const openTopic = (pageContext?.courseId === course?.id && topics.find((t) => t.id === pageContext?.topicId)) || null;

  const add = (key: string, sources: ExtractedSource[]) =>
    setAdded((prev) => [...prev.filter((a) => a.key !== key), ...sources.map((source) => ({ key, source }))]);

  /** Selects the page open in the browser. D2L files are ticked in the list; anything else is read now. */
  async function takeOpenPage() {
    if (!openTab || !openKey) return;
    const tab = openTab;
    setReadingPage(true);
    setPageProblem(null);
    let ticked = false;
    try {
      let topic = openTopic;
      if (pageContext?.topicId && !topic) {
        const { courseId, topicId } = pageContext;
        topic = flattenTopics(await d2l.getToc(courseId)).find((t) => t.id === topicId) ?? null;
        const c = courses?.find((x) => x.id === courseId);
        if (c && c.id !== course?.id) {
          wanted.current = [topicId];
          setCourse(c);
        }
      }
      if (topic && readable(topic)) {
        const { id } = topic;
        ticked = true;
        setSelected((prev) => new Set(prev).add(id));
        if (!mayHoldVideo(topic)) return;
        // The page's text comes from its file, but its videos are only on the open page.
        setCheckedTopics((prev) => new Set(prev).add(id));
      }
      const title = topic?.title ?? cleanTitle(tab.title);
      const sources = await readOpenPage(tab, { title, d2lOrigin: settings.d2lOrigin, videosOnly: ticked });
      if (sources.length) add(openKey, sources);
    } catch (e) {
      const text = errorMessage(e);
      setPageProblem(ticked ? `The page's text was added, but not its video. ${text}` : text);
    } finally {
      setReadingPage(false);
    }
  }

  async function addFiles(files: File[]) {
    setFileError(null);
    const problems: string[] = [];
    for (const f of files) {
      try {
        add(f.name, [await extractSource(f.name, { blob: f, contentType: f.type, fileName: f.name }, null)]);
      } catch (e) {
        problems.push(errorMessage(e));
      }
    }
    setFileError(problems.join(" ") || null);
  }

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
    added,
    removeAdded: (a: AddedSource) => setAdded(added.filter((x) => x !== a)),
    itemCount: chosen.length + added.length,
    addFiles,
    fileError,
    openTopic,
    /** The open page is already among what's selected. */
    openPageAdded:
      added.some((a) => a.key === openKey) ||
      (!!openTopic && selected.has(openTopic.id) && (!mayHoldVideo(openTopic) || checkedTopics.has(openTopic.id))),
    takeOpenPage,
    readingPage,
    pageProblem,
  };
}
export type Picker = ReturnType<typeof useSourcePicker>;

/** The page open in the browser, offered above the course list. */
function OpenPagePicker({ picker, disabled }: { picker: Picker; disabled: boolean }) {
  return (
    <OpenPageCard
      topic={picker.openTopic}
      added={picker.openPageAdded}
      reading={picker.readingPage}
      disabled={disabled}
      problem={picker.pageProblem}
      onUse={picker.takeOpenPage}
    />
  );
}

/** Everything there is to study from: the open page, course files, local files and textbooks. */
export function SourcePicker({ picker, disabled }: { picker: Picker; disabled: boolean }) {
  const { course, setCourse, toc, tocError, selected, toggle, addFiles, fileError } = picker;
  return (
    <>
      <OpenPagePicker picker={picker} disabled={disabled} />
      <CourseSelect value={course} onChange={setCourse} />
      {course && !toc && !tocError && <p class="muted">Loading content…</p>}
      {tocError && <p class="error">{tocError}</p>}
      {toc && (
        <div class="tree" role="group" aria-label="Course content">
          {toc.length === 0 && <p class="muted">This course has no content yet.</p>}
          {toc.map((m) => (
            <ModuleNode key={m.id} module={m} selected={selected} toggle={toggle} />
          ))}
        </div>
      )}
      <AddedList picker={picker} disabled={disabled} />
      <div class="row">
        <FileButton label="Add a file" accept={FILE_TYPES} disabled={disabled} onFiles={(files) => void addFiles(files)} />
        <span class="muted small grow">Slides, notes or a video transcript from your computer</span>
      </div>
      {fileError && (
        <p class="error" role="alert">
          {fileError}
        </p>
      )}
      <BookPicker picker={picker} disabled={disabled} />
    </>
  );
}

/** The pages, videos and local files that are selected, which aren't in the content list. */
function AddedList({ picker, disabled }: { picker: Picker; disabled: boolean }) {
  if (!picker.added.length) return null;
  return (
    <ul class="list" aria-label="Also selected">
      {picker.added.map((a) => (
        <li key={a.key + a.source.title} class="row">
          <span class="grow wrap-anywhere">
            {a.source.title}
            {a.source.note && <span class="muted small block">{a.source.note}</span>}
          </span>
          <button
            class="icon"
            title="Remove"
            aria-label={`Remove ${a.source.title}`}
            disabled={disabled}
            onClick={() => picker.removeAdded(a)}
          >
            <Icon name="close" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The chosen course's textbooks. The panel is there even while folded: it decides which books are used. */
function BookPicker({ picker, disabled }: { picker: Picker; disabled?: boolean }) {
  if (!picker.course) return null;
  return (
    <Disclosure title="Textbooks" summary={picker.books.length ? `${picker.books.length} in use` : "None in use"}>
      <TextbookPanel courseId={picker.course.id} selected={picker.books} onChange={picker.setBooks} disabled={disabled} />
    </Disclosure>
  );
}

function ModuleNode(props: {
  module: ContentModule;
  selected: Set<number>;
  toggle: (id: number) => void;
}) {
  const { module: m, selected, toggle } = props;
  const [open, setOpen] = useState(false);
  const all = flattenTopics([m]).filter(readable);
  const count = all.filter((t) => selected.has(t.id)).length;
  return (
    <div class="module">
      <button class="module-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chevron" />
        <span class="grow left">{m.title}</span>
        {count > 0 && (
          <span class="badge">
            {count}
            <span class="visually-hidden"> selected</span>
          </span>
        )}
      </button>
      {open && (
        <div class="module-body">
          {m.topics.map((t) => (
            <TopicRow key={t.id} topic={t} checked={selected.has(t.id)} toggle={toggle} />
          ))}
          {m.modules.map((c) => (
            <ModuleNode key={c.id} module={c} selected={selected} toggle={toggle} />
          ))}
        </div>
      )}
    </div>
  );
}

/** D2L can hand over the file. Videos and links have to be open in the browser to be read. */
function readable(t: Topic): boolean {
  return t.type === "File" && topicFileKind(t) !== "video";
}

/** Pages written in D2L often have a video in them; slides and documents don't. */
function mayHoldVideo(t: Topic): boolean {
  return ["html", "unknown"].includes(topicFileKind(t));
}

function TopicRow({ topic, checked, toggle }: { topic: Topic; checked: boolean; toggle: (id: number) => void }) {
  const ok = readable(topic);
  return (
    <label class={ok ? "topic" : "topic disabled"} title={ok ? "" : "Open this in your browser, then use the button at the top"}>
      <input type="checkbox" checked={checked} disabled={!ok} onChange={() => toggle(topic.id)} />
      <span>{topic.title}</span>
    </label>
  );
}

/** What the bar at the bottom says about the choice so far. */
export function pickedHint({ itemCount, course, readingPage }: Picker): string {
  if (readingPage) return "Reading the open page…";
  if (!itemCount) return course ? "Select something to study" : "Choose a course to start";
  if (!course) return "Choose a course to save this under";
  return `${itemCount} item${itemCount === 1 ? "" : "s"} selected`;
}
