import { useEffect, useRef } from "preact/hooks";
import { LEVEL_NAMES, overallProgress, type Phase, type Subskill, type TutorSession } from "../lib/tutor";

const PHASES: { id: Phase; label: string }[] = [
  { id: "diagnostic", label: "Finding your level" },
  { id: "learning", label: "Learning" },
  { id: "final", label: "Final assessment" },
  { id: "mastered", label: "Mastered" },
];

interface Props {
  session: TutorSession;
  /** False while another tab covers the map. */
  visible: boolean;
  open: boolean;
  onToggle: () => void;
  /** Set while the student may switch to another subskill. */
  onPickFocus?: (subskillId: string) => void;
}

/** The skill map: a strip that is always visible, and the full map behind its button. */
export function SkillMap({ session: s, visible, open, onToggle, onPickFocus }: Props) {
  const percent = overallProgress(s);
  const placed = s.phase !== "diagnostic";
  const body = useRef<HTMLDivElement>(null);

  // The list scrolls, so bring what matters now into view. Not scrollIntoView: that moves the page too.
  useEffect(() => {
    const box = body.current;
    const row = box?.querySelector<HTMLElement>(".skill.focus");
    if (!box || !row) return;
    const below = row.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;
    const above = row.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (below > 0) box.scrollTop += below;
    else if (above < 0) box.scrollTop += above;
  }, [visible, open, s.focusId]);

  return (
    <section class="skill-map" aria-label="Skill map">
      <div class="map-strip">
        <p class="map-now">{nowText(s)}</p>
        <button class="link small" aria-expanded={open} onClick={onToggle}>
          {open ? "Hide map" : "Show map"}
        </button>
      </div>
      <div class="map-overall small">
        <div
          class="overall-bar"
          role="progressbar"
          aria-label="Overall progress to the target"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={placed ? `${percent}% of the way to the target` : "Not measured yet"}
        >
          <div style={{ width: `${percent}%` }} />
        </div>
        <span class="map-percent">{placed ? `${percent}%` : "Not measured yet"}</span>
      </div>
      {open && (
        <div class="map-body" ref={body} tabIndex={0} role="group" aria-label="Phases and subskills">
          <PhaseSteps phase={s.phase} />
          <ul class="list">
            {s.subskills.map((x) => (
              <SkillRow key={x.id} session={s} sub={x} onPickFocus={onPickFocus} />
            ))}
          </ul>
          <p class="small muted map-note">
            Target: {s.target}/5, {LEVEL_NAMES[s.target]}. The upright line on each meter marks it.
          </p>
          {s.laterBranches.length > 0 && (
            <p class="small muted map-note">Left for another session: {s.laterBranches.join(", ")}.</p>
          )}
        </div>
      )}
    </section>
  );
}

function nowText(s: TutorSession) {
  if (s.phase === "mastered") return <strong>Mastered</strong>;
  if (s.phase === "diagnostic") {
    return (
      <>
        <strong>Finding your level</strong> · question {s.diagnostic.answered + 1} of {s.diagnostic.total}
      </>
    );
  }
  if (s.phase === "final") {
    const total = s.subskills.length + 1;
    return (
      <>
        <strong>Final assessment</strong> · question {total - (s.final?.left.length ?? 0)} of {total}
      </>
    );
  }
  return (
    <>
      Current focus: <strong>{s.subskills.find((x) => x.id === s.focusId)?.name}</strong>
    </>
  );
}

function PhaseSteps({ phase }: { phase: Phase }) {
  const at = PHASES.findIndex((p) => p.id === phase);
  return (
    <ol class="phases small">
      {PHASES.map((p, i) => (
        <li key={p.id} class={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
          {p.label}
          {i < at && <span class="visually-hidden"> (done)</span>}
        </li>
      ))}
    </ol>
  );
}

function SkillRow({ session: s, sub, onPickFocus }: { session: TutorSession; sub: Subskill; onPickFocus?: Props["onPickFocus"] }) {
  const isFocus = s.phase === "learning" && sub.id === s.focusId;
  const level = sub.level;
  const was = s.changed[sub.id];
  const misses = (level ?? 0) < s.target ? (sub.quizMisses?.length ?? 0) : 0; // At the target they've been made up for.
  return (
    <li class={isFocus ? "skill focus" : "skill"} aria-current={isFocus || undefined}>
      <div class="skill-head">
        <span class="skill-name">{sub.name}</span>
        {isFocus && <span class="badge">Current focus</span>}
        {!isFocus && onPickFocus && (
          <button class="link small" aria-label={`Practice ${sub.name}`} onClick={() => onPickFocus(sub.id)}>
            Practice
          </button>
        )}
      </div>
      <div class="skill-level small">
        <LevelMeter name={sub.name} level={level} target={s.target} />
        {level === null ? (
          <span class="muted">Not placed yet</span>
        ) : (
          <span>
            <strong>{level}/5</strong> {LEVEL_NAMES[level]}
            {level >= s.target && <span class="ok-text"> ✓ at target</span>}
            {was !== undefined && (
              <span class="skill-change">
                {level > was ? " ▲" : " ▼"} was {was}
              </span>
            )}
          </span>
        )}
      </div>
      {misses > 0 && (
        <p class="small muted skill-misses">
          Missed {misses} quiz question{misses === 1 ? "" : "s"} on this
        </p>
      )}
    </li>
  );
}

function LevelMeter({ name, level, target }: { name: string; level: number | null; target: number }) {
  return (
    <div
      class={level === null ? "level-meter unplaced" : "level-meter"}
      role="meter"
      aria-label={name}
      aria-valuemin={0}
      aria-valuemax={5}
      aria-valuenow={level ?? 0}
      aria-valuetext={level === null ? "Not placed yet" : `${level} of 5, ${LEVEL_NAMES[level]}. Target ${target}.`}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} class={`${n <= (level ?? 0) ? "on" : ""}${n === target ? " target" : ""}`} />
      ))}
    </div>
  );
}
