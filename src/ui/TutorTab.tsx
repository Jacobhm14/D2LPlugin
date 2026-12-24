import { useEffect, useRef, useState } from "preact/hooks";
import { clearMiss, listMissed, type MissedQuestion } from "../lib/library";
import { useApp, useArrivals } from "./hooks";
import { BackButton, Disclosure, Segmented } from "./parts";
import { Quiz } from "./Quiz";
import { TutorHome } from "./TutorHome";

type Part = "missed" | "tutor";

export function TutorTab({ visible }: { visible: boolean }) {
  const [part, setPart] = useState<Part>("missed");
  const [missed, setMissed] = useState<MissedQuestion[] | null>(null);
  const [workOn, setWorkOn] = useState<MissedQuestion[] | null>(null);

  const refresh = () => void listMissed().then(setMissed);
  // The tab stays mounted, and questions are missed and cleared elsewhere, so look again whenever it's shown.
  useEffect(() => {
    if (visible) refresh();
  }, [visible, part]);
  useArrivals("missedQuestions", refresh);

  // The tutor loads course content from D2L, so it waits until it's first opened. After that it stays.
  const tutorOpened = useRef(false);
  if (visible && part === "tutor") tutorOpened.current = true;

  return (
    <div class="page gap">
      <Segmented
        label="Tutor"
        value={part}
        onChange={setPart}
        options={[
          { id: "missed", label: "Missed questions", count: missed?.length },
          { id: "tutor", label: "Master a topic" },
        ]}
      />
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
        <div class="page" hidden={part !== "tutor"}>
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
      <div>
        <BackButton
          onClick={() => {
            setPractice(null);
            refresh();
          }}
        >
          Missed questions
        </BackButton>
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
      <section class="empty">
        <h2>No missed questions</h2>
        <p>
          Quiz questions you get wrong are saved here, so you can practice them again or work on them with the tutor.
        </p>
        <button class="primary" onClick={() => goTo("study")}>
          Go to Study
        </button>
      </section>
    );
  }

  const byCourse = new Map<string, MissedQuestion[]>();
  for (const m of missed) byCourse.set(m.courseName, [...(byCourse.get(m.courseName) ?? []), m]);

  return (
    <div class="stack">
      <div class="intro">
        <h2>
          {missed.length} question{missed.length === 1 ? "" : "s"} to review
        </h2>
        <p class="muted">Answer one correctly and it's cleared from here.</p>
      </div>
      {byCourse.size > 1 && (
        <button class="primary start" onClick={() => setPractice(missed)}>
          Practice all {missed.length}
        </button>
      )}
      {[...byCourse.entries()].map(([course, items]) => (
        <section key={course} class="section">
          <h3>{course}</h3>
          <div class="row">
            <button
              class={byCourse.size > 1 ? "secondary" : "primary"}
              aria-label={`Practice ${items.length} from ${course}`}
              onClick={() => setPractice(items)}
            >
              Practice {items.length}
            </button>
            <button class="secondary" aria-label={`Work on these with the tutor: ${course}`} onClick={() => onTutor(items)}>
              Work on these with the tutor
            </button>
          </div>
          <Disclosure title="See the questions" summary="Most missed first">
            <ul class="list">
              {items.map((m) => (
                <li key={m.id} class="row">
                  <span class="grow wrap-anywhere">{m.question.question}</span>
                  <span class="muted small">
                    Missed {m.missedCount === 1 ? "once" : m.missedCount === 2 ? "twice" : `${m.missedCount} times`}
                  </span>
                </li>
              ))}
            </ul>
          </Disclosure>
        </section>
      ))}
    </div>
  );
}
