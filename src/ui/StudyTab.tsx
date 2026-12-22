import { useEffect, useRef, useState } from "preact/hooks";
import { generateStudySet } from "../lib/claude";
import { flattenTopics, type ContentModule, type Course, type Topic } from "../lib/d2l";
import { extractSource, type ExtractedSource } from "../lib/extract";
import { deleteSet, listSets, newId, saveSet, type SavedSet } from "../lib/library";
import { findPassages } from "../lib/textbooks";
import { deleteTutorSession, LEVEL_NAMES, listTutorSessions, overallProgress, startTutor, type Phase, type TutorSession } from "../lib/tutor";
import { CourseSelect } from "./CourseSelect";
import { errorMessage, useApp } from "./hooks";
import { StudySetView } from "./StudySetView";
import { TextbookPanel } from "./TextbookPanel";
import { TutorView } from "./TutorView";

type Mode = "set" | "tutor";

const PHASE_LABELS: Record<Phase, string> = {
  diagnostic: "Finding your level",
  learning: "Learning",
  final: "Final assessment",
  mastered: "Mastered",
};

export function StudyTab() {
  const { d2l, settings, pageContext, courses, goTo } = useApp();
  const [course, setCourse] = useState<Course | null>(null);
  const [toc, setToc] = useState<ContentModule[] | null>(null);
  const [tocError, setTocError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [counts, setCounts] = useState({ flashcards: 15, multipleChoice: 10, shortAnswer: 3 });
  const [focus, setFocus] = useState("");
  const [mode, setMode] = useState<Mode>("set");
  const [topic, setTopic] = useState("");
  const [target, setTarget] = useState<4 | 5>(4);
  const [books, setBooks] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [active, setActive] = useState<SavedSet | null>(null);
  const [saved, setSaved] = useState<SavedSet[]>([]);
  const [tutoring, setTutoring] = useState<TutorSession | null>(null);
  const [sessions, setSessions] = useState<TutorSession[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const refreshSaved = () => listSets().then(setSaved);
  const refreshSessions = () => listTutorSessions().then(setSessions);
  useEffect(() => {
    void refreshSaved();
    void refreshSessions();
  }, []);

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
    d2l
      .getToc(course.id)
      .then((t) => {
        setToc(t);
        if (pageContext?.courseId === course.id && pageContext.topicId) {
          setSelected(new Set([pageContext.topicId]));
        }
      })
      .catch((e) => setTocError(errorMessage(e)));
  }, [course?.id]);

  const toggle = (id: number) => {
    const s = new Set(selected);
    s.has(id) ? s.delete(id) : s.add(id);
    setSelected(s);
  };

  const topics = toc ? flattenTopics(toc) : [];
  const chosen = topics.filter((t) => selected.has(t.id));

  /** Reads the chosen files, then finds the textbook pages that go with them. */
  async function readSources(courseId: number, about: string, signal: AbortSignal) {
    const sources: ExtractedSource[] = [];
    for (const [i, t] of chosen.entries()) {
      setStatus(`Reading ${i + 1} of ${chosen.length}: ${t.title}`);
      const file = await d2l.getTopicFile(courseId, t.id);
      sources.push(await extractSource(t.title, file, t.url));
      if (signal.aborted) throw new Error("Cancelled.");
    }
    if (books.length) setStatus("Finding matching pages in your textbooks…");
    const textbook = await findPassages(books, sources, about);
    if (signal.aborted) throw new Error("Cancelled.");
    const notes = sources.map((s) => s.note).filter(Boolean);
    if (books.length && !textbook) notes.push("No textbook pages matched this material, so your textbooks weren't used.");
    setNote(notes.join(" ") || null);
    return { sources, textbook };
  }

  async function generate() {
    if (!course || !chosen.length) return;
    if (settings.connection === "apiKey" && !settings.apiKey) {
      goTo("settings");
      return;
    }
    setError(null);
    setNote(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      if (mode === "tutor") {
        const { sources, textbook } = await readSources(course.id, topic, ac.signal);
        setStatus("Claude is planning your session. This can take a minute.");
        const session = await startTutor(
          settings,
          { courseId: course.id, courseName: course.name, topic, target, sources: textbook ? [...sources, textbook] : sources },
          ac.signal,
        );
        await refreshSessions();
        setTutoring(session);
        return;
      }
      const { sources, textbook } = await readSources(course.id, focus, ac.signal);
      setStatus("Claude is writing your study set. This usually takes under a minute.");
      const set = await generateStudySet(settings, course.name, sources, { ...counts, focus }, ac.signal, textbook);
      const rec: SavedSet = {
        id: newId(),
        courseId: course.id,
        courseName: course.name,
        topicIds: chosen.map((t) => t.id),
        sourceTitles: [...chosen.map((t) => t.title), ...(textbook ? [textbook.title] : [])],
        createdAt: new Date().toISOString(),
        set,
      };
      await saveSet(rec);
      await refreshSaved();
      setActive(rec);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setStatus(null);
      abortRef.current = null;
    }
  }

  if (tutoring) {
    return (
      <div>
        <button
          class="link back"
          onClick={() => {
            setTutoring(null);
            setNote(null);
            void refreshSessions();
          }}
        >
          ← Back to content
        </button>
        {note && <p class="hint">{note}</p>}
        <TutorView session={tutoring} />
      </div>
    );
  }

  if (active) {
    return (
      <div>
        <button
          class="link back"
          onClick={() => {
            setActive(null);
            setNote(null);
          }}
        >
          ← Back to content
        </button>
        {note && <p class="hint">{note}</p>}
        <StudySetView saved={active} />
      </div>
    );
  }

  return (
    <div class="stack">
      <section class="card">
        <h2>What do you want to do?</h2>
        <div class="segmented" role="group" aria-label="Study mode">
          <button class={mode === "set" ? "active" : ""} aria-pressed={mode === "set"} disabled={!!status} onClick={() => setMode("set")}>
            Make a study set
          </button>
          <button class={mode === "tutor" ? "active" : ""} aria-pressed={mode === "tutor"} disabled={!!status} onClick={() => setMode("tutor")}>
            Master a topic
          </button>
        </div>
        <p class="muted small mode-note">
          {mode === "set"
            ? "Get a summary, flashcards and practice questions from the files you pick."
            : "A Socratic tutor finds your level, then teaches by asking one question at a time until you've mastered every part."}
        </p>
        <CourseSelect value={course} onChange={setCourse} />
        {course && !toc && !tocError && <p class="muted">Loading content…</p>}
        {tocError && <p class="error">{tocError}</p>}
        {toc && (
          <>
            {pageContext?.courseId === course?.id && pageContext?.topicId && (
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
      </section>

      {course && (
        <section class="card">
          <TextbookPanel courseId={course.id} selected={books} onChange={setBooks} disabled={!!status} />
        </section>
      )}

      {chosen.length > 0 && (
        <section class="card">
          <h3>
            {chosen.length} item{chosen.length > 1 ? "s" : ""} selected
          </h3>
          {mode === "tutor" ? (
            <>
              <label class="field">
                <span>Topic (optional)</span>
                <input
                  type="text"
                  value={topic}
                  placeholder="e.g. buffer solutions"
                  onInput={(e) => setTopic(e.currentTarget.value)}
                />
              </label>
              <label class="field">
                <span>Target level</span>
                <select value={target} onChange={(e) => setTarget(e.currentTarget.value === "5" ? 5 : 4)}>
                  <option value={4}>4 of 5: {LEVEL_NAMES[4]}</option>
                  <option value={5}>5 of 5: {LEVEL_NAMES[5]}</option>
                </select>
              </label>
            </>
          ) : (
            <>
              <div class="grid3">
                <NumField label="Flashcards" value={counts.flashcards} onInput={(v) => setCounts({ ...counts, flashcards: v })} />
                <NumField label="Multiple choice" value={counts.multipleChoice} onInput={(v) => setCounts({ ...counts, multipleChoice: v })} />
                <NumField label="Short answer" value={counts.shortAnswer} onInput={(v) => setCounts({ ...counts, shortAnswer: v })} />
              </div>
              <label class="field">
                <span>Focus (optional)</span>
                <input
                  type="text"
                  value={focus}
                  placeholder="e.g. exam 2 topics, definitions only"
                  onInput={(e) => setFocus(e.currentTarget.value)}
                />
              </label>
            </>
          )}
          {status ? (
            <div class="row">
              <span class="spinner" aria-hidden="true" />
              <span class="muted grow">{status}</span>
              <button class="secondary" onClick={() => abortRef.current?.abort()}>
                Cancel
              </button>
            </div>
          ) : (
            <button class="primary" onClick={generate}>
              {mode === "tutor" ? "Start tutoring" : "Generate study set"}
            </button>
          )}
        </section>
      )}
      {error && <p class="error">{error}</p>}

      {sessions.length > 0 && (
        <section class="card">
          <h3>Tutoring sessions</h3>
          <ul class="list">
            {sessions.map((s) => (
              <SessionRow
                key={s.id}
                session={s}
                onOpen={() => setTutoring(s)}
                onDelete={async () => {
                  await deleteTutorSession(s.id);
                  void refreshSessions();
                }}
              />
            ))}
          </ul>
        </section>
      )}

      {saved.length > 0 && (
        <section class="card">
          <h3>Saved study sets</h3>
          <ul class="list">
            {saved.map((s) => (
              <li key={s.id} class="row">
                <button class="link grow left" onClick={() => setActive(s)}>
                  <strong>{s.set.title}</strong>
                  <span class="muted small block">
                    {s.courseName} · {new Date(s.createdAt).toLocaleDateString()}
                  </span>
                </button>
                <button
                  class="icon"
                  title="Delete study set"
                  aria-label={`Delete ${s.set.title}`}
                  onClick={async () => {
                    await deleteSet(s.id);
                    refreshSaved();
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

function SessionRow({ session: s, onOpen, onDelete }: { session: TutorSession; onOpen: () => void; onDelete: () => void }) {
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <li class="row">
        <span class="grow">Delete "{s.topic}" and its progress?</span>
        <button class="secondary" onClick={() => setConfirming(false)}>
          Keep
        </button>
        <button class="danger" onClick={onDelete}>
          Delete
        </button>
      </li>
    );
  }
  return (
    <li class="row">
      <button class="link grow left" onClick={onOpen}>
        <strong>{s.topic}</strong>
        <span class="muted small block">
          {s.courseName} · {PHASE_LABELS[s.phase]}
          {s.phase === "learning" && ` · ${overallProgress(s)}% to target`}
        </span>
      </button>
      <button class="icon" title="Delete tutoring session" aria-label={`Delete ${s.topic}`} onClick={() => setConfirming(true)}>
        ×
      </button>
    </li>
  );
}

function NumField({ label, value, onInput }: { label: string; value: number; onInput: (v: number) => void }) {
  return (
    <label class="field">
      <span>{label}</span>
      <input
        type="number"
        min={0}
        max={50}
        value={value}
        onInput={(e) => onInput(Math.max(0, Math.min(50, Number(e.currentTarget.value) || 0)))}
      />
    </label>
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
