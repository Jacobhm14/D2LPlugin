import { useEffect, useRef, useState } from "preact/hooks";
import { generateStudySet } from "../lib/claude";
import { deleteSet, listSets, newId, saveAdded, saveSet, type SavedSet } from "../lib/library";
import { getRegeneration, watchRegenerations } from "../lib/regenerate";
import { readSources } from "../lib/sources";
import { DifficultySelect, useBaseDifficulty } from "./DifficultySelect";
import { errorMessage, useApp } from "./hooks";
import { NumField } from "./NumField";
import { AddedList, BookPicker, OpenPagePicker, SourcePicker, useSourcePicker } from "./SourcePicker";
import { StudySetView } from "./StudySetView";

export function StudyTab() {
  const { d2l, settings, goTo } = useApp();
  const picker = useSourcePicker();
  const { course, chosen, added, itemCount, books } = picker;
  const [counts, setCounts] = useState({ flashcards: 15, multipleChoice: 10, shortAnswer: 3 });
  const [difficulty, setDifficulty] = useBaseDifficulty();
  const [focus, setFocus] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedSet[]>([]);
  // The open set is looked up in the list, so both show new questions once the list is read again.
  const [activeId, setActiveId] = useState<string | null>(null);
  const active = saved.find((s) => s.id === activeId);
  const abortRef = useRef<AbortController | null>(null);

  const refreshSaved = () => listSets().then(setSaved);
  useEffect(() => {
    void refreshSaved();
    return watchRegenerations((r) => {
      if (!r.status) void refreshSaved();
    });
  }, []);

  async function generate() {
    if (!course || !itemCount) return;
    if (settings.connection === "apiKey" && !settings.apiKey) {
      goTo("settings");
      return;
    }
    setError(null);
    setNote(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const { sources, textbook, note } = await readSources(d2l, {
        courseId: course.id, topics: chosen, added: added.map((a) => a.source), books, about: focus, signal: ac.signal, onStatus: setStatus,
      });
      setNote(note);
      setStatus("Claude is writing your study set. This usually takes under a minute.");
      const set = await generateStudySet(settings, course.name, sources, { ...counts, focus, difficulty }, ac.signal, textbook);
      const rec: SavedSet = {
        id: newId(),
        courseId: course.id,
        courseName: course.name,
        topicIds: chosen.map((t) => t.id),
        sourceTitles: [...chosen.map((t) => t.title), ...added.map((a) => a.source.title), ...(textbook ? [textbook.title] : [])],
        createdAt: new Date().toISOString(),
        set,
        bookIds: books,
        addedTitles: added.map((a) => a.source.title),
        focus,
        difficulty: { quiz: difficulty, written: difficulty },
      };
      // Losing these only limits regenerating, which says so. It isn't worth losing the set over.
      await saveAdded(rec.id, added).catch(() => {});
      await saveSet(rec);
      await refreshSaved();
      setActiveId(rec.id);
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
        <button
          class="link back"
          onClick={() => {
            setActiveId(null);
            setNote(null);
            void refreshSaved();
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
      <OpenPagePicker picker={picker} disabled={!!status} />

      <section class="card">
        <h2>Make a study set</h2>
        <p class="muted small mode-note">Get a summary, flashcards and practice questions from the files and videos you pick.</p>
        <SourcePicker picker={picker} disabled={!!status} />
      </section>

      <BookPicker picker={picker} disabled={!!status} />

      {itemCount > 0 && (
        <section class="card">
          <h3>
            {itemCount} item{itemCount > 1 ? "s" : ""} selected
          </h3>
          <AddedList picker={picker} disabled={!!status} />
          <div class="grid3">
            <NumField label="Flashcards" value={counts.flashcards} onInput={(v) => setCounts({ ...counts, flashcards: v })} />
            <NumField label="Multiple choice" value={counts.multipleChoice} onInput={(v) => setCounts({ ...counts, multipleChoice: v })} />
            <NumField label="Short answer" value={counts.shortAnswer} onInput={(v) => setCounts({ ...counts, shortAnswer: v })} />
          </div>
          <DifficultySelect value={difficulty} onChange={setDifficulty} />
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
            <>
              {!course && <p class="hint">Choose a course above to save this under.</p>}
              <button class="primary" disabled={!course || picker.readingPage} onClick={generate}>
                Generate study set
              </button>
            </>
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
                <button
                  class="link grow left"
                  onClick={() => {
                    setNote(null);
                    setActiveId(s.id);
                  }}
                >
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
                    getRegeneration(s.id, "quiz")?.cancel();
                    getRegeneration(s.id, "written")?.cancel();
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
