import { useEffect, useRef, useState } from "preact/hooks";
import type { QuestionSection } from "../lib/claude";
import type { Difficulty, SavedSet } from "../lib/library";
import { getRegeneration, regenerateQuestions, watchRegenerations } from "../lib/regenerate";
import { DifficultySelect, useBaseDifficulty } from "./DifficultySelect";
import { useApp } from "./hooks";
import { NumField } from "./NumField";

const DEFAULT_COUNT: Record<QuestionSection, number> = { quiz: 10, written: 3 };

/** This section's request, running or just finished. */
function useRegeneration(setId: string, section: QuestionSection) {
  const [, redraw] = useState(0);
  useEffect(() => {
    // One that finished is forgotten once the student has seen it and moved on.
    const stop = watchRegenerations(() => redraw((n) => n + 1));
    return () => {
      stop();
      const r = getRegeneration(setId, section);
      if (r && !r.status) r.cancel();
    };
  }, [setId, section]);
  return getRegeneration(setId, section);
}

/** Replaces the quiz or written questions of a set, or writes the first ones. */
export function RegeneratePanel({ saved, section }: { saved: SavedSet; section: QuestionSection }) {
  const { settings, d2l, goTo } = useApp();
  const existing = (section === "quiz" ? saved.set.multipleChoice : saved.set.shortAnswer).length;
  const request = useRegeneration(saved.id, section);
  const [base] = useBaseDifficulty();
  const [open, setOpen] = useState(false);
  // Unset until the student changes them. After a failure, they start from what was asked for.
  const [difficulty, setDifficulty] = useState<Difficulty | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [countError, setCountError] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const failed = request?.error ? request : null;
  const chosenDifficulty = difficulty ?? failed?.options.difficulty ?? saved.difficulty?.[section] ?? base;
  const chosenCount = count ?? failed?.options.count ?? (existing || DEFAULT_COUNT[section]);

  // The pressed button goes away, so keep keyboard focus here instead of losing it.
  const show = (next: boolean) => {
    setOpen(next);
    setCountError(false);
    box.current?.focus();
  };

  const start = () => {
    if (chosenCount < 1) {
      setCountError(true);
      return;
    }
    if (settings.connection === "apiKey" && !settings.apiKey) {
      goTo("settings");
      return;
    }
    show(false);
    regenerateQuestions(settings, d2l, saved.id, section, { difficulty: chosenDifficulty, count: chosenCount });
    // Next time, start from what the section has by then.
    setDifficulty(null);
    setCount(null);
  };

  const close = () => {
    request?.cancel();
    setDifficulty(null);
    setCount(null);
    show(false);
  };

  return (
    <div ref={box} tabIndex={-1} class="stack" style={{ outline: "none" }}>
      {!existing && <p class="muted">{section === "quiz" ? "No quiz questions in this set." : "No written questions in this set."}</p>}
      {request?.status ? (
        <div class="row">
          <span class="spinner" aria-hidden="true" />
          <span class="muted grow" role="status">
            {request.status}
          </span>
          <button
            class="secondary"
            onClick={() => {
              // Back to the form, with the same choices.
              setDifficulty(request.options.difficulty);
              setCount(request.options.count);
              request.cancel();
              show(true);
            }}
          >
            Cancel
          </button>
        </div>
      ) : open || failed ? (
        <section class="card">
          <h3>{existing ? "Regenerate questions" : "Generate questions"}</h3>
          {failed && (
            <p class="error" role="alert">
              {failed.error} {existing > 0 && "Your current questions haven't changed."}
            </p>
          )}
          <DifficultySelect value={chosenDifficulty} onChange={setDifficulty} />
          <NumField
            label="Number of questions"
            value={chosenCount}
            onInput={(n) => {
              setCount(n);
              setCountError(false);
            }}
          />
          {countError && (
            <p class="error" role="alert">
              Choose at least 1 question.
            </p>
          )}
          {existing > 0 && (
            <p class="muted small">
              This replaces the {existing} question{existing > 1 ? "s" : ""} here and your progress on them.
              {section === "quiz" && " Questions you missed stay in Review."}
            </p>
          )}
          <div class="row">
            <button class="primary" onClick={start}>
              {failed ? "Try again" : existing ? "Replace questions" : "Generate questions"}
            </button>
            <button class="secondary" onClick={close}>
              {existing ? "Keep these" : "Not now"}
            </button>
          </div>
        </section>
      ) : (
        <>
          {request && (
            <p class="hint" role="status">
              Your new questions are ready. {request.note}
            </p>
          )}
          <div>
            <button class={existing ? "link small" : "primary"} onClick={() => show(true)}>
              {existing ? "Regenerate questions" : "Generate questions"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
