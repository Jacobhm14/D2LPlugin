import type { Ref } from "preact";
import { useEffect, useId, useReducer, useRef, useState } from "preact/hooks";
import { addTextbook, deleteTextbook, listTextbooks, type TextbookInfo } from "../lib/textbooks";
import { errorMessage } from "./hooks";
import "./textbooks.css";

// Reading a book takes a while, so uploads live outside the component: they carry on when the student
// switches course or opens a study set, and the panel picks them up again when it comes back.
interface Upload {
  courseId: number;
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
let results: { courseId: number; text: string; failed: boolean }[] = [];
/** Books the student unticked, so they stay unticked when the panel comes back. */
const excluded = new Set<string>();
/** Called on progress, and with the course when its books changed. */
const listeners = new Set<(changedCourse?: number) => void>();
const notify = (changedCourse?: number) => listeners.forEach((l) => l(changedCourse));

async function uploadAll(courseId: number, files: File[]) {
  const ac = new AbortController();
  results = [];
  for (const [i, file] of files.entries()) {
    const current: Upload = {
      courseId,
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
        courseId,
        file,
        (page, total) => {
          Object.assign(current, { page, total });
          notify();
        },
        ac.signal,
      );
      if (book.addedAt < started) {
        results.push({ courseId, text: `"${file.name}" was already added as "${book.title}".`, failed: false });
      }
      excluded.delete(book.id);
      notify(courseId);
    } catch (e) {
      if (ac.signal.aborted) break;
      results.push({ courseId, text: errorMessage(e), failed: true });
    }
  }
  upload = null;
  notify();
}

/** Upload, list, include/exclude and delete textbooks for a course. `selected` holds ids of books to use. */
export function TextbookPanel(props: {
  courseId: number;
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const { courseId, selected, disabled } = props;
  const [books, setBooks] = useState<TextbookInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const fileInput = useRef<HTMLInputElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  /** Book whose delete button gets the focus back when its confirmation closes. */
  const refocus = useRef<string | null>(null);
  const onChange = useRef(props.onChange);
  onChange.current = props.onChange;
  const reload = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    // Everything the effect starts is tied to this course; only the newest load may report back.
    let latest = 0;
    const load = async () => {
      const mine = ++latest;
      try {
        const list = await listTextbooks(courseId);
        if (mine !== latest) return;
        setBooks(list);
        onChange.current(list.map((b) => b.id).filter((id) => !excluded.has(id)));
      } catch {
        if (mine === latest) setError("Your textbooks couldn't be loaded. Close and reopen the panel to try again.");
      }
    };
    const listener = (changedCourse?: number) => {
      redraw(0);
      if (changedCourse === courseId) void load();
    };
    reload.current = load;
    listeners.add(listener);
    setBooks([]);
    setError(null);
    setConfirming(null);
    // The last course's books must not be used for this one, not even until the list has loaded.
    if (selected.length) onChange.current([]);
    void load();
    return () => {
      latest = -1;
      listeners.delete(listener);
    };
  }, [courseId]);

  // Adding and cancelling swap places; keep keyboard users where they were.
  const uploading = upload !== null;
  const wasUploading = useRef(uploading);
  useEffect(() => {
    if (wasUploading.current === uploading) return;
    wasUploading.current = uploading;
    if (document.activeElement === document.body) (cancelButton.current ?? fileInput.current)?.focus({ preventScroll: true });
  }, [uploading]);

  function toggle(id: string) {
    const on = selected.includes(id);
    if (on) excluded.add(id);
    else excluded.delete(id);
    props.onChange(on ? selected.filter((x) => x !== id) : [...selected, id]);
  }

  async function remove(book: TextbookInfo) {
    setError(null);
    try {
      await deleteTextbook(book.id);
      excluded.delete(book.id);
      setConfirming(null);
      await reload.current();
      notify(courseId); // Another tab may be showing the same course.
      fileInput.current?.focus();
    } catch {
      setError(`"${book.title}" couldn't be deleted. Try again.`);
    }
  }

  const messages = results.filter((r) => r.courseId === courseId);

  return (
    <div>
      <h3>Textbooks</h3>
      <p class="muted small">
        Claude checks your study material against them. A book's text stays in this browser, except the pages that match your
        lectures, which are sent to Claude.
      </p>
      {books.length > 0 && (
        <ul class="list textbook-list">
          {books.map((b) => (
            <li key={b.id} class="row">
              {confirming === b.id ? (
                <ConfirmDelete
                  book={b}
                  disabled={disabled}
                  onDelete={() => remove(b)}
                  onKeep={() => {
                    refocus.current = b.id;
                    setConfirming(null);
                  }}
                />
              ) : (
                <BookRow
                  book={b}
                  checked={selected.includes(b.id)}
                  disabled={disabled}
                  onToggle={() => toggle(b.id)}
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
      )}
      {upload ? (
        <UploadProgress upload={upload} elsewhere={upload.courseId !== courseId} cancelRef={cancelButton} />
      ) : (
        <label class={disabled ? "secondary textbook-add disabled" : "secondary textbook-add"}>
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            disabled={disabled}
            onChange={(e) => {
              const files = [...(e.currentTarget.files ?? [])];
              e.currentTarget.value = ""; // Lets the same file be picked again after a problem.
              if (files.length) void uploadAll(courseId, files);
            }}
          />
          Add textbook PDF
        </label>
      )}
      <div role="alert">
        {error && <p class="error small textbook-message">{error}</p>}
        {messages.map((m) => (
          <p key={m.text} class={`${m.failed ? "error" : "muted"} small textbook-message`}>
            {m.text}
          </p>
        ))}
      </div>
    </div>
  );
}

function BookRow(props: {
  book: TextbookInfo;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
  onDelete: () => void;
  deleteRef: (el: HTMLButtonElement | null) => void;
}) {
  const { book, checked, disabled } = props;
  return (
    <>
      <label class="check grow" title={book.fileName}>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-label={`Use ${book.title}`}
          onChange={props.onToggle}
        />
        <span class="textbook-title">
          {book.title}
          <span class="muted small block">
            {book.pageCount.toLocaleString()} page{book.pageCount === 1 ? "" : "s"}
          </span>
        </span>
      </label>
      <button
        ref={props.deleteRef}
        class="icon"
        title="Delete textbook"
        aria-label={`Delete ${book.title}`}
        disabled={disabled}
        onClick={props.onDelete}
      >
        ×
      </button>
    </>
  );
}

function ConfirmDelete(props: { book: TextbookInfo; disabled?: boolean; onDelete: () => void; onKeep: () => void }) {
  const { book, disabled, onDelete, onKeep } = props;
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), []);
  return (
    <div
      class="row grow"
      role="group"
      aria-label={`Delete ${book.title}?`}
      onKeyDown={(e) => {
        if (e.key === "Escape") onKeep();
      }}
    >
      <span class="grow textbook-title">Delete "{book.title}"?</span>
      <button ref={keep} class="secondary" onClick={onKeep}>
        Keep
      </button>
      <button class="danger" disabled={disabled} onClick={onDelete}>
        Delete
      </button>
    </div>
  );
}

function UploadProgress(props: { upload: Upload; elsewhere: boolean; cancelRef: Ref<HTMLButtonElement> }) {
  const { upload: u, elsewhere, cancelRef } = props;
  const id = useId();
  return (
    <div class="stack textbook-progress">
      <div class="row">
        <span class="grow small textbook-title" id={id}>
          Reading "{u.fileName}"{elsewhere && " for another course"}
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
