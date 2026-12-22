import { useEffect, useRef, useState } from "preact/hooks";
import { clearMiss, listMissed, type MissedQuestion } from "../lib/library";
import { useApp } from "./hooks";
import { Quiz } from "./Quiz";
import { TutorHome } from "./TutorHome";

type Part = "missed" | "tutor";

export function ReviewTab({ visible }: { visible: boolean }) {
  const [part, setPart] = useState<Part>("missed");
  const [missed, setMissed] = useState<MissedQuestion[] | null>(null);
  const [workOn, setWorkOn] = useState<MissedQuestion[] | null>(null);

  const refresh = () => void listMissed().then(setMissed);
  // The tab stays mounted, and questions are missed and cleared elsewhere, so look again whenever it's shown.
  useEffect(() => {
    if (visible) refresh();
  }, [visible, part]);

  // The tutor loads course content from D2L, so it waits until it's first opened. After that it stays.
  const tutorOpened = useRef(false);
  if (visible && part === "tutor") tutorOpened.current = true;

  return (
    <div class="stack">
      <div class="segmented" role="group" aria-label="Review">
        <button class={part === "missed" ? "active" : ""} aria-pressed={part === "missed"} onClick={() => setPart("missed")}>
          Missed questions{" "}
          {!!missed?.length && <span class="count">{missed.length}</span>}
        </button>
        <button class={part === "tutor" ? "active" : ""} aria-pressed={part === "tutor"} onClick={() => setPart("tutor")}>
          Master a topic
        </button>
      </div>
      <div hidden={part !== "missed"}>
        <MissedQuestions
          missed={missed}
          refresh={refresh}
          onTutor={(items) => {
            setWorkOn([...items]); // A copy, so asking twice counts twice.
            setPart("tutor");
          }}
        />
      </div>
      {tutorOpened.current && (
        <div hidden={part !== "tutor"}>
          <TutorHome visible={visible && part === "tutor"} missed={missed ?? []} workOn={workOn} />
        </div>
      )}
    </div>
  );
}

interface MissedProps {
  /** null while loading. */
  missed: MissedQuestion[] | null;
  refresh: () => void;
  /** Set the tutor up for these questions, all from one course. */
  onTutor: (items: MissedQuestion[]) => void;
}

function MissedQuestions({ missed, refresh, onTutor }: MissedProps) {
  const { goTo } = useApp();
  // A copy of the list, so refreshing it doesn't disturb a practice in progress.
  const [practice, setPractice] = useState<MissedQuestion[] | null>(null);

  if (practice) {
    return (
      <div class="stack">
        <button
          class="link back"
          onClick={() => {
            setPractice(null);
            refresh();
          }}
        >
          ← Back to missed questions
        </button>
        <p class="hint">Questions you answer correctly here are cleared from Review.</p>
        <Quiz
          questions={practice.map((m) => m.question)}
          onCorrect={(i) => void clearMiss(practice[i].id)}
        />
      </div>
    );
  }

  if (!missed) return <p class="muted">Loading…</p>;

  if (!missed.length) {
    return (
      <section class="card center">
        <h2>No missed questions</h2>
        <p class="muted">
          Take a quiz from a study set. Questions you miss are saved here, so you can practice them again or work on them
          with the tutor. To learn a topic without a quiz, choose Master a topic above.
        </p>
        <button class="secondary" onClick={() => goTo("study")}>
          Go to Study
        </button>
      </section>
    );
  }

  const byCourse = new Map<string, MissedQuestion[]>();
  for (const m of missed) byCourse.set(m.courseName, [...(byCourse.get(m.courseName) ?? []), m]);

  return (
    <div class="stack">
      <section class="card">
        <h2>Missed questions</h2>
        <p class="muted">{missed.length} to review, most-missed first.</p>
        <button class="primary" onClick={() => setPractice(missed)}>
          Practice all {missed.length}
        </button>
      </section>
      {[...byCourse.entries()].map(([course, items]) => (
        <section key={course} class="card">
          <h3>{course}</h3>
          <div class="row">
            <button class="secondary" aria-label={`Practice ${items.length} from ${course}`} onClick={() => setPractice(items)}>
              Practice {items.length}
            </button>
            <button class="secondary" aria-label={`Work on these with the tutor: ${course}`} onClick={() => onTutor(items)}>
              Work on these with the tutor
            </button>
          </div>
          <ul class="list missed-list">
            {items.map((m) => (
              <li key={m.id} class="row">
                <span class="grow small">{m.question.question}</span>
                <span class="badge" title="Times missed">
                  {m.missedCount}×
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
