import { useEffect, useMemo, useState } from "preact/hooks";
import { gradeShortAnswer } from "../lib/claude";
import type { SavedSet } from "../lib/library";
import { answerSaver, checkAnswer, loadWritten, type CheckedAnswer, type WrittenAnswer, type WrittenStart } from "../lib/progress";
import type { Grade, StudySet } from "../lib/schemas";
import { errorMessage, useApp, useProgressArrivals } from "./hooks";

const VERDICTS: Record<Grade["verdict"], string> = {
  correct: "Correct",
  partially_correct: "Partly correct",
  incorrect: "Not correct yet",
};

type Props = { saved: SavedSet; questions: StudySet["shortAnswer"] };

export function WrittenQuestions({ saved, questions }: Props) {
  const arrivals = useProgressArrivals(saved.id);
  // Regenerated questions get a new key, so nothing carries over from the old ones. So do answers from another device.
  return <SavedAnswers key={`${saved.id}:${saved.revision?.written ?? ""}:${arrivals}`} saved={saved} questions={questions} />;
}

function SavedAnswers({ saved, questions }: Props) {
  const { settings } = useApp();
  const [start, setStart] = useState<WrittenStart | null>(null);
  const [saver] = useState(() => answerSaver(saved));

  useEffect(() => {
    void loadWritten(saved, questions.length).then(setStart);
    const onLeave = () => void saver.leave().catch(() => {});
    window.addEventListener("pagehide", onLeave);
    return () => {
      window.removeEventListener("pagehide", onLeave);
      saver.flush().catch(() => {});
    };
  }, []);

  // The read takes a moment. Empty boxes meanwhile would flash, and could be typed in.
  if (!start) return null;
  return (
    <div class="stack">
      {questions.map((q, i) => (
        <ShortAnswer
          key={i}
          n={i + 1}
          q={q}
          start={start.answers[i]}
          running={start.running.get(i)}
          onType={(text) => saver.type(i, text)}
          check={(answer) => checkAnswer(saved, i, answer, () => gradeShortAnswer(settings, q, answer))}
        />
      ))}
    </div>
  );
}

function ShortAnswer({ n, q, start, running, onType, check }: {
  n: number;
  q: StudySet["shortAnswer"][number];
  start?: WrittenAnswer;
  /** A check the student left running. */
  running?: Promise<CheckedAnswer>;
  onType: (text: string) => void;
  check: (answer: string) => Promise<CheckedAnswer>;
}) {
  const [answer, setAnswer] = useState(start?.answer ?? "");
  const [checked, setChecked] = useState<CheckedAnswer | null>(start?.checked ?? null);
  const [busy, setBusy] = useState(!!running);
  const [error, setError] = useState<string | null>(null);
  const [showModel, setShowModel] = useState(false);
  const id = useMemo(() => `sa-${n}-${Math.random().toString(36).slice(2, 6)}`, [n]);
  const grade = checked?.grade;

  const follow = async (result: Promise<CheckedAnswer>) => {
    setBusy(true);
    setError(null);
    try {
      setChecked(await result);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (running) void follow(running);
  }, []);

  return (
    <section class="section">
      <label for={id} class="question">
        {n}. {q.question}
      </label>
      <textarea
        id={id}
        rows={4}
        value={answer}
        onInput={(e) => {
          setAnswer(e.currentTarget.value);
          onType(e.currentTarget.value);
        }}
      />
      <div class="row">
        <button class="primary" disabled={!answer.trim() || busy} onClick={() => void follow(check(answer))}>
          {busy ? "Checking…" : "Check my answer"}
        </button>
        <button class="quiet" aria-expanded={showModel} onClick={() => setShowModel(!showModel)}>
          {showModel ? "Hide model answer" : "Show model answer"}
        </button>
      </div>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      {checked && grade && (
        <div class={grade.verdict === "correct" ? "feedback ok" : grade.verdict === "incorrect" ? "feedback bad" : "feedback"} role="status">
          <strong>
            {VERDICTS[grade.verdict]}, {grade.score} out of 100.
          </strong>{" "}
          {grade.feedback}
          {checked.answer.trim() !== answer.trim() && <p class="small muted">This is for your earlier answer.</p>}
        </div>
      )}
      {showModel && (
        <div class="model-answer">
          <p>{q.modelAnswer}</p>
          <p class="small muted">Must mention: {q.rubric}</p>
        </div>
      )}
    </section>
  );
}
