import { useEffect, useState } from "preact/hooks";
import { recordMiss, type SavedSet } from "../lib/library";
import {
  inOrder, isPartDone, loadQuiz, nextQuestion, pickOption, quizScore, saveQuiz, startQuiz, type QuizState,
} from "../lib/progress";
import type { StudySet } from "../lib/schemas";
import { shuffle } from "./shuffle";

type Props = {
  saved?: SavedSet;
  questions: StudySet["multipleChoice"];
  onCorrect?: (index: number) => void;
};

export function Quiz(props: Props) {
  const { saved, questions } = props;
  if (!questions.length) return <p class="muted">No quiz questions in this set.</p>;
  if (!saved) return <QuizRun {...props} />;
  // Regenerated questions get a new key, so nothing carries over from the old ones.
  return <SavedQuiz key={`${saved.id}:${saved.revision?.quiz ?? ""}`} {...props} saved={saved} />;
}

function SavedQuiz(props: Props & { saved: SavedSet }) {
  const [start, setStart] = useState<QuizState | null>(null);
  useEffect(() => void loadQuiz(props.saved, props.questions).then(setStart), []);
  // The read takes a moment. Showing question 1 meanwhile would flash, and let a click overwrite the saved place.
  return start && <QuizRun {...props} start={start} />;
}

function QuizRun({ saved, questions, onCorrect, start }: Props & { start?: QuizState }) {
  const [state, setState] = useState(() => start ?? startQuiz(inOrder(questions.length)));
  const [resumed, setResumed] = useState(() => !!start && isPartDone(start, questions.length));
  const { order, idx, picked, missed } = state;

  const step = (next: QuizState) => {
    setState(next);
    if (saved) saveQuiz(saved, next).catch(() => {});
  };
  const restart = () => {
    setResumed(false);
    step(startQuiz(shuffle(inOrder(questions.length))));
  };

  if (idx >= order.length) {
    return (
      <section class="card center">
        <h3>
          {quizScore(state)} / {order.length} correct
        </h3>
        <p class="muted">{!missed.length ? "Perfect run." : saved ? "Missed questions are saved to Review." : "Keep at it."}</p>
        <div class="row">
          {missed.length > 0 && (
            <button class="primary grow" onClick={() => step(startQuiz(missed))}>
              Retry the {missed.length} missed
            </button>
          )}
          <button class="secondary grow" onClick={restart}>
            Restart quiz
          </button>
        </div>
      </section>
    );
  }

  const qi = order[idx];
  const q = questions[qi];
  const answered = picked !== null;

  const choose = (i: number) => {
    if (answered) return;
    step(pickOption(state, i, questions));
    if (i === q.answerIndex) onCorrect?.(qi);
    else if (saved) void recordMiss(saved, q, i);
  };

  return (
    <div class="stack">
      <div class="row">
        <p class="muted small grow">
          Question {idx + 1} of {order.length} · {q.difficulty}
        </p>
        {resumed && (
          <button class="link small" onClick={restart}>
            Start over
          </button>
        )}
      </div>
      <section class="card">
        <p class="question">{q.question}</p>
        <div class="options">
          {q.options.map((o, i) => {
            let cls = "option";
            if (answered && i === q.answerIndex) cls += " correct";
            else if (answered && i === picked) cls += " wrong";
            return (
              <button key={i} class={cls} disabled={answered} onClick={() => choose(i)}>
                <span class="letter">{String.fromCharCode(65 + i)}</span>
                <span class="left grow">{o}</span>
              </button>
            );
          })}
        </div>
        {answered && (
          <div class={picked === q.answerIndex ? "feedback ok" : "feedback bad"}>
            <strong>{picked === q.answerIndex ? "Correct." : "Not quite."}</strong> {q.explanation}
          </div>
        )}
      </section>
      {answered && (
        <button class="primary" onClick={() => step(nextQuestion(state))}>
          {idx + 1 < order.length ? "Next question" : "See results"}
        </button>
      )}
    </div>
  );
}
