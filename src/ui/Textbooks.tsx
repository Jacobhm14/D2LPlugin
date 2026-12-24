import type { Ref } from "preact";
import { useEffect, useId, useReducer, useRef, useState } from "preact/hooks";
import type { Course } from "../lib/d2l";
import { deleteTextbook, listTextbooks, type TextbookInfo } from "../lib/textbook-store";
import { addTextbook } from "../lib/textbooks";
import { CourseSelect } from "./CourseSelect";
import { errorMessage, useApp, useArrivals } from "./hooks";
import { ConfirmDelete, FileButton, Icon } from "./parts";
import "./textbooks.css";

// Reading a book takes a while, so uploads live outside the components and carry on whatever is showing.
interface Upload {
  courseName: string;
  fileName: string;
  page: number;
  /** 0 until the PDF is open. */
  total: number;
  /** Files still to read after this one. */
  waiting: number;
  cancel: () => void;
}
let upload: Upload | null = null;
/** What came of the last upload, for files that weren't simply added. */
let results: { text: string; failed: boolean }[] = [];
/** Called on progress, and with true when the stored books changed. */
const listeners = new Set<(changed: boolean) => void>();
const notify = (changed = false) => listeners.forEach((l) => l(changed));

async function uploadAll(course: Course, files: File[]) {
  const ac = new AbortController();
  results = [];
  for (const [i, file] of files.entries()) {
    const current: Upload = {
      courseName: course.name,
      fileName: file.name,
      page: 0,
      total: 0,
      waiting: files.length - i - 1,
      cancel: () => ac.abort(),
    };
    upload = current;
    notify();
    const started = new Date().toISOString();
    try {
      const book = await addTextbook(
        course,
        file,
        (page, total) => {
          Object.assign(current, { page, total });
          notify();
        },
        ac.signal,
      );
      if (book.addedAt < started) results.push({ text: `"${file.name}" was already added as "${book.title}".`, failed: false });
      notify(true);
    } catch (e) {
      if (ac.signal.aborted) break;
      results.push({ text: errorMessage(e), failed: true });
    }
  }
  upload = null;
  notify();
}

/** Every stored textbook, kept up to date, and redrawn while one is being read. null while loading. */
function useTextbooks() {
  const [books, setBooks] = useState<TextbookInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [arrivals, reload] = useReducer((n: number) => n + 1, 0);
  useArrivals("textbooks", () => reload(0));
  useEffect(() => {
    let latest = 0;
    const load = async () => {
      const mine = ++latest;
      const list = await listTextbooks().catch(() => null);
      if (mine !== latest) return;
      setFailed(!list);
      if (list) setBooks(list);
    };
    const listener = (changed: boolean) => {
      redraw(0);
      if (changed) void load();
    };
    listeners.add(listener);
    void load();
    return () => {
      latest = -1;
      listeners.delete(listener);
    };
  }, [arrivals]);
  return { books, failed };
}

/** Where material is chosen: says which textbooks will be used. There's nothing to set. */
export function TextbookNote({ course }: { course: Course }) {
  const { goTo } = useApp();
  const { books } = useTextbooks();
  if (!books) return null;
  const titles = books.filter((b) => b.courseId === course.id).map((b) => b.title);
  if (titles.length) return <p class="muted small wrap-anywhere">Claude also uses the matching chapters of {titles.join(", ")}.</p>;
  return (
    <p class="muted small">
      No textbook for this course yet.{" "}
      <button class="link" onClick={() => goTo("settings", "memory")}>
        Add one in Settings
      </button>
    </p>
  );
}

/** Settings > Memory: what Claude can draw on in every study set and tutoring session. */
export function MemorySettings() {
  const { courses, pageContext } = useApp();
  const { books, failed } = useTextbooks();
  const [course, setCourse] = useState<Course | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  /** Book whose delete button gets the focus back when its confirmation closes. */
  const refocus = useRef<string | null>(null);

  // Preselect the course of the D2L page in the active tab.
  useEffect(() => {
    if (!course) setCourse(courses?.find((c) => c.id === pageContext?.courseId) ?? null);
  }, [pageContext, courses]);

  // Adding and cancelling swap places; keep keyboard users where they were.
  const uploading = upload !== null;
  const wasUploading = useRef(uploading);
  useEffect(() => {
    if (wasUploading.current === uploading) return;
    wasUploading.current = uploading;
    if (document.activeElement === document.body) (cancelButton.current ?? fileInput.current)?.focus({ preventScroll: true });
  }, [uploading]);

  async function remove(book: TextbookInfo) {
    setError(null);
    try {
      await deleteTextbook(book.id);
      setConfirming(null);
      notify(true);
      fileInput.current?.focus();
    } catch {
      setError(`"${book.title}" couldn't be deleted. Try again.`);
    }
  }

  const nameOf = (b: TextbookInfo) => courses?.find((c) => c.id === b.courseId)?.name ?? b.courseName ?? "Another course";
  const byCourse = new Map<number, TextbookInfo[]>();
  for (const b of books ?? []) byCourse.set(b.courseId, [...(byCourse.get(b.courseId) ?? []), b]);
  const groups = [...byCourse.values()].sort((a, b) => nameOf(a[0]).localeCompare(nameOf(b[0])));

  return (
    <div class="stack">
      <div class="intro">
        <h3>Textbooks</h3>
        <p class="muted">
          Add a book once. Every study set and tutoring session in its course then uses the chapters that go with the topic, and
          cites the pages.
        </p>
      </div>
      <CourseSelect value={course} onChange={setCourse} />
      {upload ? (
        <UploadProgress upload={upload} cancelRef={cancelButton} />
      ) : (
        <div class="row">
          <FileButton
            label="Add textbook PDF"
            accept="application/pdf,.pdf"
            disabled={!course}
            inputRef={fileInput}
            onFiles={(files) => course && void uploadAll(course, files)}
          />
          {!course && <span class="muted small grow">Choose the book's course first</span>}
        </div>
      )}
      <div role="alert" class="textbook-messages">
        {failed && <p class="error small">Your textbooks couldn't be loaded. Close and reopen the panel to try again.</p>}
        {error && <p class="error small">{error}</p>}
        {results.map((m) => (
          <p key={m.text} class={`${m.failed ? "error" : "muted"} small`}>
            {m.text}
          </p>
        ))}
      </div>
      {groups.map((group) => (
        <section key={group[0].courseId} class="section">
          <h4 class="textbook-course">{nameOf(group[0])}</h4>
          <ul class="list">
            {group.map((b) => (
              <li key={b.id} class="row">
                {confirming === b.id ? (
                  <ConfirmDelete
                    question={`Delete "${b.title}"?`}
                    onDelete={() => remove(b)}
                    onKeep={() => {
                      refocus.current = b.id;
                      setConfirming(null);
                    }}
                  />
                ) : (
                  <BookRow
                    book={b}
                    onDelete={() => setConfirming(b.id)}
                    deleteRef={(el) => {
                      if (!el || refocus.current !== b.id) return;
                      refocus.current = null;
                      el.focus();
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p class="muted small">
        A book's text stays in this browser, and in your Google Drive if you sync. Only the pages used for a study set or session
        are sent to Claude.
      </p>
    </div>
  );
}

const counted = (n: number, thing: string) => `${n.toLocaleString()} ${thing}${n === 1 ? "" : "s"}`;

function BookRow(props: { book: TextbookInfo; onDelete: () => void; deleteRef: (el: HTMLButtonElement | null) => void }) {
  const { title, fileName, pageCount, chapterCount } = props.book;
  return (
    <>
      <span class="grow wrap-anywhere" title={fileName}>
        {title}
        <span class="muted small block">
          {counted(pageCount, "page")}
          {chapterCount !== undefined && `, ${chapterCount ? counted(chapterCount, "chapter") : "matched page by page (no chapters found)"}`}
        </span>
      </span>
      <button ref={props.deleteRef} class="icon" title="Delete textbook" aria-label={`Delete ${title}`} onClick={props.onDelete}>
        <Icon name="trash" />
      </button>
    </>
  );
}

function UploadProgress(props: { upload: Upload; cancelRef: Ref<HTMLButtonElement> }) {
  const { upload: u, cancelRef } = props;
  const id = useId();
  return (
    <div class="stack textbook-progress">
      <div class="row">
        <span class="grow small wrap-anywhere" id={id}>
          Reading "{u.fileName}" for {u.courseName}
          <span class="muted block">
            {u.total ? `Page ${u.page.toLocaleString()} of ${u.total.toLocaleString()}` : "Opening the file…"}
            {u.waiting > 0 && ` · ${u.waiting} more to read`}
          </span>
        </span>
        <button ref={cancelRef} class="secondary" onClick={u.cancel}>
          Cancel
        </button>
      </div>
      {/* Without a value the bar shows that work is under way but not how much is left. */}
      <progress aria-labelledby={id} max={u.total || 1} value={u.total ? u.page : undefined} />
    </div>
  );
}
