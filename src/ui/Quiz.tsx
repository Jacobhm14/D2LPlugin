import { useEffect, useRef, useState } from "preact/hooks";
import { recordMiss, type SavedSet } from "../lib/library";
import {
  inOrder, isPartDone, loadQuiz, nextQuestion, pickOption, quizScore, saveQuiz, startQuiz, type QuizState,
} from "../lib/progress";
import type { StudySet } from "../lib/schemas";
import { useProgressArrivals } from "./hooks";
import { Icon, StepBar } from "./parts";
import { shuffle } from "./shuffle";

type Props = {
  saved?: SavedSet;
  questions: StudySet["multipleChoice"];
  onCorrect?: (index: number) => void;
};

export function Quiz(props: Props) {
  const { saved } = props;
  const arrivals = useProgressArrivals(saved?.id);
  if (!saved) return <QuizRun {...props} />;
  // Regenerated questions get a new key, so nothing carries over from the old ones. So does progress from another device.
  return <SavedQuiz key={`${saved.id}:${saved.revision?.quiz ?? ""}:${arrivals}`} {...props} saved={saved} />;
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

  // The options turn off once one is chosen, so a keyboard user would lose their place.
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (picked !== null && document.activeElement === document.body) next.current?.focus({ preventScroll: true });
  }, [picked]);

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
      <section class="empty">
        <h2>
          {quizScore(state)} of {order.length} correct
        </h2>
        <p>
          {!missed.length
            ? "You got every question right."
            : saved
              ? "The ones you missed are saved in the Tutor tab."
              : "The ones you missed are still in the Tutor tab."}
        </p>
        <div class="row">
          {missed.length > 0 && (
            <button class="primary" onClick={() => step(startQuiz(missed))}>
              Retry the {missed.length} missed
            </button>
          )}
          <button class="secondary" onClick={restart}>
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
      <div class="intro">
        <div class="row small muted">
          <span class="grow">
            Question {idx + 1} of {order.length}
          </span>
          {resumed && (
            <button class="link" onClick={restart}>
              Start over
            </button>
          )}
          <span>{q.difficulty[0].toUpperCase() + q.difficulty.slice(1)}</span>
        </div>
        <StepBar label="Questions answered" value={answered ? idx + 1 : idx} max={order.length} />
      </div>
      <section class="stack">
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
                {answered && i === q.answerIndex && <Icon name="check" />}
                {answered && i === picked && i !== q.answerIndex && <Icon name="close" />}
              </button>
            );
          })}
        </div>
        {answered && (
          <div class={picked === q.answerIndex ? "feedback ok" : "feedback bad"} role="status">
            <strong>{picked === q.answerIndex ? "Correct." : "Not quite."}</strong> {q.explanation}
          </div>
        )}
      </section>
      {answered && (
        <button ref={next} class="primary" onClick={() => step(nextQuestion(state))}>
          {idx + 1 < order.length ? "Next question" : "See results"}
        </button>
      )}
    </div>
  );
}
