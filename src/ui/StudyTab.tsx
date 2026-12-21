import { useEffect, useRef, useState } from "preact/hooks";
import { generateStudySet } from "../lib/claude";
import { flattenTopics, type ContentModule, type Course, type Topic } from "../lib/d2l";
import { extractSource, type ExtractedSource } from "../lib/extract";
import { deleteSet, listSets, newId, saveSet, type SavedSet } from "../lib/library";
import { CourseSelect } from "./CourseSelect";
import { errorMessage, useApp } from "./hooks";
import { StudySetView } from "./StudySetView";

export function StudyTab() {
  const { d2l, settings, pageContext, courses, goTo } = useApp();
  const [course, setCourse] = useState<Course | null>(null);
  const [toc, setToc] = useState<ContentModule[] | null>(null);
  const [tocError, setTocError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [counts, setCounts] = useState({ flashcards: 15, multipleChoice: 10, shortAnswer: 3 });
  const [focus, setFocus] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<SavedSet | null>(null);
  const [saved, setSaved] = useState<SavedSet[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const refreshSaved = () => listSets().then(setSaved);
  useEffect(() => void refreshSaved(), []);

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

  async function generate() {
    if (!course || !chosen.length) return;
    if (settings.connection === "apiKey" && !settings.apiKey) {
      goTo("settings");
      return;
    }
    setError(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const sources: ExtractedSource[] = [];
      for (const [i, t] of chosen.entries()) {
        setStatus(`Reading ${i + 1} of ${chosen.length}: ${t.title}`);
        const file = await d2l.getTopicFile(course.id, t.id);
        sources.push(await extractSource(t.title, file, t.url));
        if (ac.signal.aborted) throw new Error("Cancelled.");
      }
      setStatus("Claude is writing your study set. This usually takes under a minute.");
      const set = await generateStudySet(settings, course.name, sources, { ...counts, focus }, ac.signal);
      const rec: SavedSet = {
        id: newId(),
        courseId: course.id,
        courseName: course.name,
        topicIds: chosen.map((t) => t.id),
        sourceTitles: chosen.map((t) => t.title),
        createdAt: new Date().toISOString(),
        set,
      };
      await saveSet(rec);
      await refreshSaved();
      setActive(rec);
      const notes = sources.map((s) => s.note).filter(Boolean);
      if (notes.length) setError(notes.join(" "));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setStatus(null);
      abortRef.current = null;
    }
  }

  if (active) {
    return (
      <div>
        <button class="link back" onClick={() => setActive(null)}>
          ← Back to content
        </button>
        <StudySetView saved={active} />
      </div>
    );
  }

  return (
    <div class="stack">
      <section class="card">
        <h2>Make study material</h2>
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

      {chosen.length > 0 && (
        <section class="card">
          <h3>
            {chosen.length} item{chosen.length > 1 ? "s" : ""} selected
          </h3>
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
              Generate study set
            </button>
          )}
        </section>
      )}
      {error && <p class="error">{error}</p>}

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
