import { useEffect, useRef, useState } from "preact/hooks";
import { generateStudySet } from "../lib/claude";
import { deleteSet, listSets, newId, saveAdded, saveSet, type SavedSet } from "../lib/library";
import { getRegeneration, watchRegenerations } from "../lib/regenerate";
import { readSources } from "../lib/sources";
import { useCourseFilter } from "./CourseFilter";
import { DIFFICULTY_NAMES, DifficultySelect, useBaseDifficulty } from "./DifficultySelect";
import { errorMessage, useApp, useArrivals } from "./hooks";
import { NumField } from "./NumField";
import { ActionBar, BackButton, Disclosure, SavedRow, Segmented } from "./parts";
import { pickedHint, SourcePicker, useSourcePicker } from "./SourcePicker";
import { StudySetView } from "./StudySetView";

type Part = "new" | "saved";

export function StudyTab() {
  const { d2l, settings, goTo } = useApp();
  const [part, setPart] = useState<Part>("new");
  const picker = useSourcePicker();
  const { course, chosen, added, itemCount } = picker;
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
  const filter = useCourseFilter(saved);
  const abortRef = useRef<AbortController | null>(null);

  const refreshSaved = () => listSets().then(setSaved);
  useEffect(() => {
    void refreshSaved();
    return watchRegenerations((r) => {
      if (!r.status) void refreshSaved();
    });
  }, []);
  useArrivals("studySets", () => void refreshSaved());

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
        courseId: course.id, topics: chosen, added: added.map((a) => a.source), about: focus, signal: ac.signal, onStatus: setStatus,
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
        addedTitles: added.map((a) => a.source.title),
        focus,
        difficulty: { quiz: difficulty, written: difficulty },
      };
      // Losing these only limits regenerating, which says so. It isn't worth losing the set over.
      await saveAdded(rec.id, added).catch(() => {});
      await saveSet(rec);
      await refreshSaved();
      filter.showAll(); // Otherwise the new set could be missing from the list.
      setPart("saved"); // Where the set is found from now on, and where Back leads.
      setActiveId(rec.id);
    } catch (e) {
      if (!ac.signal.aborted) setError(errorMessage(e));
    } finally {
      setStatus(null);
      abortRef.current = null;
    }
  }

  if (active) {
    return (
      <div class="page">
        <BackButton
          onClick={() => {
            setActiveId(null);
            setNote(null);
            void refreshSaved();
          }}
        >
          Saved sets
        </BackButton>
        <div class="stack">
          {note && <p class="hint">{note}</p>}
          <StudySetView key={active.id} saved={active} />
        </div>
      </div>
    );
  }

  return (
    <div class="page gap">
      <Segmented
        label="Study"
        value={part}
        onChange={setPart}
        options={[
          { id: "new", label: "New study set" },
          { id: "saved", label: "Saved sets", count: saved.length },
        ]}
      />

      <div class="page gap" hidden={part !== "new"}>
        <p class="muted">Get a summary, flashcards and practice questions from the material you select.</p>
        <SourcePicker picker={picker} disabled={!!status} />
        {itemCount > 0 && (
          <section class="section" aria-label="Study set options">
            <label class="field">
              <span>
                Focus <span class="optional">(optional)</span>
              </span>
              <input
                type="text"
                value={focus}
                placeholder="e.g. exam 2 topics, definitions only"
                onInput={(e) => setFocus(e.currentTarget.value)}
              />
            </label>
            <Disclosure
              title="Cards and questions"
              summary={`${counts.flashcards + counts.multipleChoice + counts.shortAnswer} in total, ${DIFFICULTY_NAMES[difficulty]}`}
            >
              <div class="grid3">
                <NumField label="Flashcards" value={counts.flashcards} onInput={(v) => setCounts({ ...counts, flashcards: v })} />
                <NumField label="Quiz" value={counts.multipleChoice} onInput={(v) => setCounts({ ...counts, multipleChoice: v })} />
                <NumField label="Written" value={counts.shortAnswer} onInput={(v) => setCounts({ ...counts, shortAnswer: v })} />
              </div>
              <DifficultySelect value={difficulty} onChange={setDifficulty} />
            </Disclosure>
          </section>
        )}
        <ActionBar status={status} onCancel={() => abortRef.current?.abort()} error={error} hint={pickedHint(picker)}>
          <button class="primary" disabled={!course || !itemCount || picker.readingPage} onClick={generate}>
            Make study set
          </button>
        </ActionBar>
      </div>

      {part === "saved" &&
        (saved.length ? (
          <div class="stack">
            {filter.picker}
            <ul class="list">
              {filter.shown.map((s) => (
                <SavedRow
                  key={s.id}
                  title={s.set.title}
                  detail={s.courseName}
                  side={new Date(s.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                  question={`Delete "${s.set.title}"?`}
                  onOpen={() => {
                    setNote(null);
                    setActiveId(s.id);
                  }}
                  onDelete={async () => {
                    getRegeneration(s.id, "quiz")?.cancel();
                    getRegeneration(s.id, "written")?.cancel();
                    await deleteSet(s.id);
                    void refreshSaved();
                  }}
                />
              ))}
            </ul>
          </div>
        ) : (
          <section class="empty">
            <h2>No study sets yet</h2>
            <p>Sets you make are saved here, with your quiz answers, so you can come back to them.</p>
            <button class="primary" onClick={() => setPart("new")}>
              Make a study set
            </button>
          </section>
        ))}
    </div>
  );
}
