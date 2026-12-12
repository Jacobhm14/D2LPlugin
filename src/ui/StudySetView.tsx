import { useEffect, useMemo, useState } from "preact/hooks";
import { gradeShortAnswer } from "../lib/claude";
import { recordMiss, type SavedSet } from "../lib/library";
import type { Grade, StudySet } from "../lib/schemas";
import { errorMessage, useApp } from "./hooks";
import { Markdown } from "./markdown";

type View = "summary" | "flashcards" | "quiz" | "short";

export function StudySetView({ saved }: { saved: SavedSet }) {
  const s = saved.set;
  const [view, setView] = useState<View>("summary");
  const views: { id: View; label: string; n?: number }[] = [
    { id: "summary", label: "Summary" },
    { id: "flashcards", label: "Cards", n: s.flashcards.length },
    { id: "quiz", label: "Quiz", n: s.multipleChoice.length },
    { id: "short", label: "Written", n: s.shortAnswer.length },
  ];
  return (
    <div class="stack">
      <header>
        <h2>{s.title}</h2>
        <p class="muted small">
          {saved.courseName} · from {saved.sourceTitles.join(", ")}
        </p>
      </header>
      <div class="segmented" role="tablist">
        {views.map((v) => (
          <button
            key={v.id}
            role="tab"
            aria-selected={view === v.id}
            class={view === v.id ? "active" : ""}
            onClick={() => setView(v.id)}
          >
            {v.label}
            {v.n !== undefined && <span class="count">{v.n}</span>}
          </button>
        ))}
      </div>
      {view === "summary" && <Summary set={s} />}
      {view === "flashcards" && <Flashcards cards={s.flashcards} />}
      {view === "quiz" && <Quiz saved={saved} questions={s.multipleChoice} />}
      {view === "short" && <ShortAnswers questions={s.shortAnswer} />}
    </div>
  );
}

function Summary({ set }: { set: StudySet }) {
  return (
    <div class="stack">
      <section class="card">
        <Markdown text={set.summary} />
      </section>
      {set.keyTerms.length > 0 && (
        <section class="card">
          <h3>Key terms</h3>
          <dl class="terms">
            {set.keyTerms.map((t, i) => (
              <div key={i}>
                <dt>{t.term}</dt>
                <dd>{t.definition}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}

function shuffle<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function Flashcards({ cards }: { cards: StudySet["flashcards"] }) {
  const [queue, setQueue] = useState(() => cards.map((_, i) => i));
  const [flipped, setFlipped] = useState(false);
  const [known, setKnown] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      if (e.key === " ") {
        e.preventDefault();
        setFlipped((f) => !f);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!cards.length) return <p class="muted">No flashcards in this set.</p>;
  if (!queue.length) {
    return (
      <section class="card center">
        <h3>Deck complete</h3>
        <p class="muted">You worked through all {cards.length} cards.</p>
        <button
          class="primary"
          onClick={() => {
            setQueue(shuffle(cards.map((_, i) => i)));
            setKnown(0);
          }}
        >
          Shuffle and restart
        </button>
      </section>
    );
  }
  const card = cards[queue[0]];
  const next = (gotIt: boolean) => {
    setFlipped(false);
    const [head, ...rest] = queue;
    if (gotIt) {
      setKnown(known + 1);
      setQueue(rest);
    } else {
      // Bring it back a few cards later.
      const pos = Math.min(3, rest.length);
      setQueue([...rest.slice(0, pos), head, ...rest.slice(pos)]);
    }
  };
  return (
    <div class="stack">
      <p class="muted small">
        {known} of {cards.length} known · {queue.length} left
      </p>
      <button class={flipped ? "flashcard flipped" : "flashcard"} onClick={() => setFlipped(!flipped)} aria-live="polite">
        <span class="small muted">{flipped ? "Answer" : "Prompt"}</span>
        <span class="flash-text">{flipped ? card.back : card.front}</span>
        {!flipped && <span class="small muted">Click or press Space to flip</span>}
      </button>
      {flipped && (
        <div class="row">
          <button class="secondary grow" onClick={() => next(false)}>
            Show again
          </button>
          <button class="primary grow" onClick={() => next(true)}>
            Got it
          </button>
        </div>
      )}
      <button class="link small" onClick={() => setQueue(shuffle(queue))}>
        Shuffle remaining
      </button>
    </div>
  );
}

export function Quiz({
  saved,
  questions,
  onCorrect,
}: {
  saved?: SavedSet;
  questions: StudySet["multipleChoice"];
  onCorrect?: (index: number) => void;
}) {
  const [order, setOrder] = useState(() => questions.map((_, i) => i));
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [missed, setMissed] = useState<number[]>([]);
  const [score, setScore] = useState(0);

  if (!questions.length) return <p class="muted">No quiz questions in this set.</p>;

  if (idx >= order.length) {
    return (
      <section class="card center">
        <h3>
          {score} / {order.length} correct
        </h3>
        <p class="muted">{!missed.length ? "Perfect run." : saved ? "Missed questions are saved to Review." : "Keep at it."}</p>
        <div class="row">
          {missed.length > 0 && (
            <button
              class="primary grow"
              onClick={() => {
                setOrder(missed);
                setMissed([]);
                setIdx(0);
                setScore(0);
              }}
            >
              Retry the {missed.length} missed
            </button>
          )}
          <button
            class="secondary grow"
            onClick={() => {
              setOrder(shuffle(questions.map((_, i) => i)));
              setMissed([]);
              setIdx(0);
              setScore(0);
            }}
          >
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
    setPicked(i);
    if (i === q.answerIndex) {
      setScore(score + 1);
      onCorrect?.(qi);
    } else {
      setMissed([...missed, qi]);
      if (saved) void recordMiss(saved.id, saved.courseName, q);
    }
  };

  return (
    <div class="stack">
      <p class="muted small">
        Question {idx + 1} of {order.length} · {q.difficulty}
      </p>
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
        <button
          class="primary"
          onClick={() => {
            setPicked(null);
            setIdx(idx + 1);
          }}
        >
          {idx + 1 < order.length ? "Next question" : "See results"}
        </button>
      )}
    </div>
  );
}

function ShortAnswers({ questions }: { questions: StudySet["shortAnswer"] }) {
  if (!questions.length) return <p class="muted">No written questions in this set.</p>;
  return (
    <div class="stack">
      {questions.map((q, i) => (
        <ShortAnswer key={i} n={i + 1} q={q} />
      ))}
    </div>
  );
}

function ShortAnswer({ n, q }: { n: number; q: StudySet["shortAnswer"][number] }) {
  const { settings } = useApp();
  const [answer, setAnswer] = useState("");
  const [grade, setGrade] = useState<Grade | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showModel, setShowModel] = useState(false);
  const id = useMemo(() => `sa-${n}-${Math.random().toString(36).slice(2, 6)}`, [n]);

  return (
    <section class="card">
      <label for={id} class="question">
        {n}. {q.question}
      </label>
      <textarea id={id} rows={4} value={answer} onInput={(e) => setAnswer(e.currentTarget.value)} />
      <div class="row">
        <button
          class="primary"
          disabled={!answer.trim() || busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              setGrade(await gradeShortAnswer(settings, q, answer));
            } catch (e) {
              setError(errorMessage(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Checking…" : "Check my answer"}
        </button>
        <button class="link" onClick={() => setShowModel(!showModel)}>
          {showModel ? "Hide model answer" : "Show model answer"}
        </button>
      </div>
      {error && <p class="error">{error}</p>}
      {grade && (
        <div class={grade.verdict === "correct" ? "feedback ok" : grade.verdict === "incorrect" ? "feedback bad" : "feedback mid"}>
          <strong>
            {grade.verdict.replace("_", " ")} · {grade.score}/100
          </strong>{" "}
          {grade.feedback}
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
