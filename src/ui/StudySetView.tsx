import { useEffect, useRef, useState } from "preact/hooks";
import type { SavedSet } from "../lib/library";
import type { StudySet } from "../lib/schemas";
import { Markdown } from "./markdown";
import { Quiz } from "./Quiz";
import { RegeneratePanel } from "./RegeneratePanel";
import { shuffle } from "./shuffle";
import { WrittenQuestions } from "./WrittenQuestions";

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
      {view === "quiz" && (
        <>
          <RegeneratePanel key="quiz" saved={saved} section="quiz" />
          {s.multipleChoice.length > 0 && <Quiz saved={saved} questions={s.multipleChoice} />}
        </>
      )}
      {view === "short" && (
        <>
          <RegeneratePanel key="written" saved={saved} section="written" />
          {s.shortAnswer.length > 0 && <WrittenQuestions saved={saved} questions={s.shortAnswer} />}
        </>
      )}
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

export function Flashcards({ cards }: { cards: StudySet["flashcards"] }) {
  const [queue, setQueue] = useState(() => cards.map((_, i) => i));
  const [flipped, setFlipped] = useState(false);
  const [known, setKnown] = useState(0);
  const cardButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Buttons and fields use Space themselves, and the deck stays mounted while another tab covers it.
      if ((e.target as HTMLElement).closest("button, input, textarea, select, a") || !cardButton.current?.offsetParent) return;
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
      <button ref={cardButton} class={flipped ? "flashcard flipped" : "flashcard"} onClick={() => setFlipped(!flipped)} aria-live="polite">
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
