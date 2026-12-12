import { useEffect, useState } from "preact/hooks";
import { clearMiss, listMissed, type MissedQuestion } from "../lib/library";
import { Quiz } from "./StudySetView";

export function ReviewTab() {
  const [missed, setMissed] = useState<MissedQuestion[] | null>(null);
  const [practice, setPractice] = useState<MissedQuestion[] | null>(null);

  const refresh = () => listMissed().then(setMissed);
  useEffect(() => void refresh(), []);

  if (!missed) return <p class="muted pad">Loading…</p>;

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
          ← Back to Review
        </button>
        <p class="hint">Questions you answer correctly here are cleared from Review.</p>
        <Quiz
          questions={practice.map((m) => m.question)}
          onCorrect={(i) => void clearMiss(practice[i].id)}
        />
      </div>
    );
  }

  if (!missed.length) {
    return (
      <section class="card center">
        <h2>Nothing to review</h2>
        <p class="muted">Quiz questions you miss in the Study tab show up here so you can retry them later.</p>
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
          <div class="row">
            <h3 class="grow">{course}</h3>
            <button class="secondary" onClick={() => setPractice(items)}>
              Practice {items.length}
            </button>
          </div>
          <ul class="list">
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
