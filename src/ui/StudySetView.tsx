import { useEffect, useRef, useState } from "preact/hooks";
import type { SavedSet } from "../lib/library";
import type { StudySet } from "../lib/schemas";
import { Markdown } from "./markdown";
import { MadeFrom, Segmented, StepBar } from "./parts";
import { Quiz } from "./Quiz";
import { RegeneratePanel } from "./RegeneratePanel";
import { shuffle } from "./shuffle";
import { WrittenQuestions } from "./WrittenQuestions";

type View = "summary" | "flashcards" | "quiz" | "short";

export function StudySetView({ saved }: { saved: SavedSet }) {
  const s = saved.set;
  const [view, setView] = useState<View>("summary");
  const views: { id: View; label: string; count?: number }[] = [
    { id: "summary", label: "Summary" },
    { id: "flashcards", label: "Cards", count: s.flashcards.length },
    { id: "quiz", label: "Quiz", count: s.multipleChoice.length },
    { id: "short", label: "Written", count: s.shortAnswer.length },
  ];
  return (
    <div class="stack">
      <MadeFrom title={s.title} courseName={saved.courseName} sources={saved.sourceTitles} />
      <Segmented label="Study set" value={view} onChange={setView} options={views} />
      {view === "summary" && <Summary set={s} />}
      {view === "flashcards" && <Flashcards cards={s.flashcards} />}
      {view === "quiz" && (
        <>
          {s.multipleChoice.length > 0 && <Quiz saved={saved} questions={s.multipleChoice} />}
          <RegeneratePanel key="quiz" saved={saved} section="quiz" />
        </>
      )}
      {view === "short" && (
        <>
          {s.shortAnswer.length > 0 && <WrittenQuestions saved={saved} questions={s.shortAnswer} />}
          <RegeneratePanel key="written" saved={saved} section="written" />
        </>
      )}
    </div>
  );
}

function Summary({ set }: { set: StudySet }) {
  return (
    <div class="stack notes">
      <Markdown text={set.summary} />
      {set.keyTerms.length > 0 && (
        <section class="section">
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
      <section class="empty">
        <h2>Deck complete</h2>
        <p>You worked through all {cards.length} cards.</p>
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
      <div class="intro">
        <p class="small muted">
          {known} of {cards.length} known
        </p>
        <StepBar label="Cards known" value={known} max={cards.length} />
      </div>
      <button ref={cardButton} class={flipped ? "flashcard flipped" : "flashcard"} onClick={() => setFlipped(!flipped)} aria-live="polite">
        <span class="flash-text">{flipped ? card.back : card.front}</span>
        <span class="small muted">{flipped ? "Answer" : "Click or press Space to flip"}</span>
      </button>
      {/* Always the same row, so the page doesn't move when a card is flipped. */}
      <div class="row">
        {flipped ? (
          <>
            <button key="again" class="secondary grow" onClick={() => next(false)}>
              Show again later
            </button>
            <button key="known" class="primary grow" onClick={() => next(true)}>
              Got it
            </button>
          </>
        ) : (
          <button key="flip" class="secondary grow" onClick={() => setFlipped(true)}>
            Show answer
          </button>
        )}
      </div>
      {queue.length > 1 && (
        <button
          class="quiet start"
          onClick={() => {
            setFlipped(false);
            setQueue(shuffle(queue));
          }}
        >
          Shuffle the cards left
        </button>
      )}
    </div>
  );
}
