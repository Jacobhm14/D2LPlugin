import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { PlanSetupError } from "../lib/claude-code";
import {
  canAdjustDifficulty,
  getTurnInFlight,
  getTutorSession,
  loadDraft,
  saveDraft,
  studentEntry,
  takeTurn,
  weakestAreas,
  type TranscriptEntry,
  type TurnInFlight,
  type TutorAction,
  type TutorSession,
} from "../lib/tutor";
import { errorMessage, useApp } from "./hooks";
import { Markdown } from "./markdown";
import { SkillMap } from "./SkillMap";
import "./tutor.css";

interface Props {
  session: TutorSession;
  /** False while another tab covers the conversation. */
  visible: boolean;
  onChange?: (s: TutorSession) => void;
}

export function TutorView(props: Props) {
  return <Tutor key={props.session.id} {...props} />;
}

interface Failure {
  action: TutorAction;
  message: string;
  needsSetup: boolean;
}

/** The conversation's state: what's saved, what's typed, and the request that's running or failed. */
function useTutor({ session: initial, onChange }: Props) {
  const { settings } = useApp();
  const id = initial.id;
  const [session, setSession] = useState(initial);
  const [text, setText] = useState("");
  const [working, setWorking] = useState<TurnInFlight | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const textRef = useRef("");
  const draftTimer = useRef(0);
  const mounted = useRef(true);

  const setDraft = (value: string) => {
    textRef.current = value;
    setText(value);
  };

  const type = (value: string) => {
    setDraft(value);
    clearTimeout(draftTimer.current);
    draftTimer.current = window.setTimeout(() => void saveDraft(id, { text: value }), 300);
  };

  /** Shows a running request, whether it was started here or before the student left and came back. */
  const follow = async (turn: TurnInFlight) => {
    setWorking(turn);
    setFailure(null);
    try {
      const after = await turn.result;
      if (!mounted.current) return;
      if (turn.action.type === "answer") setDraft("");
      setSession(after);
      onChange?.(after);
      void saveDraft(id, { text: textRef.current });
    } catch (e) {
      if (!mounted.current) return;
      const message = errorMessage(e);
      const cancelled = message === "Cancelled.";
      if (cancelled) void saveDraft(id, { text: textRef.current });
      else setFailure({ action: turn.action, message, needsSetup: e instanceof PlanSetupError });
      const stored = await getTutorSession(id); // It may have moved on in another window.
      if (stored) setSession(stored);
    } finally {
      if (mounted.current) setWorking(null);
    }
  };

  const send = (action: TutorAction) => {
    if (working) return;
    clearTimeout(draftTimer.current);
    void follow(takeTurn(settings, id, action));
  };

  useEffect(() => {
    mounted.current = true;
    const running = getTurnInFlight(id);
    if (running) {
      if (running.action.type === "answer") setDraft(running.action.text);
      void follow(running);
    }
    void Promise.all([getTutorSession(id), loadDraft(id)]).then(([stored, draft]) => {
      if (!mounted.current) return;
      if (stored) setSession(stored);
      if (running || !draft || textRef.current) return;
      const answered = draft.sent && stored && stored.turn > draft.sent.turn;
      if (answered && draft.sent!.action.type === "answer") return;
      setDraft(draft.text);
      if (draft.sent && !answered) {
        setFailure({ action: draft.sent.action, message: "The panel closed before a reply came back.", needsSetup: false });
      }
    });
    return () => {
      mounted.current = false;
    };
  }, []);

  return { session, text, type, working, failure, send };
}

function Tutor(props: Props) {
  const { session: s, text, type, working, failure, send } = useTutor(props);
  const [mapOpen, setMapOpen] = useState(s.phase === "mastered");
  const root = useRef<HTMLDivElement>(null);
  const phase = useRef(s.phase);

  // The map is new information right after the diagnostic and at the very end.
  useEffect(() => {
    const before = phase.current;
    phase.current = s.phase;
    if (before === s.phase) return;
    if (before === "diagnostic" || s.phase === "mastered") setMapOpen(true);
  }, [s.phase]);

  useLayoutEffect(() => {
    if (root.current) showLatest(root.current);
  }, [s.turn, working, failure, mapOpen, props.visible]);

  // Buttons go away while a request runs, so hand the keyboard back to the answer box afterwards.
  const wasWorking = useRef(false);
  useEffect(() => {
    if (wasWorking.current && !working && document.activeElement === document.body) {
      root.current?.querySelector("textarea")?.focus({ preventScroll: true });
    }
    wasWorking.current = !!working;
  }, [working]);

  const entries = working ? [...s.transcript, studentEntry(s, working.action)] : s.transcript;
  const pickFocus = s.phase === "learning" && !working ? (subskillId: string) => send({ type: "focus", subskillId }) : undefined;

  return (
    <div class="tutor stack" ref={root}>
      <header>
        <h2>{s.topic}</h2>
        <p class="muted small">
          {s.courseName} · from {s.sourceTitles.join(", ")}
        </p>
        {s.unusableSources.length > 0 && <p class="muted small">Nothing usable in: {s.unusableSources.join(", ")}</p>}
      </header>
      <SkillMap session={s} visible={props.visible} open={mapOpen} onToggle={() => setMapOpen(!mapOpen)} onPickFocus={pickFocus} />
      <div class="talk" role="log" aria-label="Conversation with your tutor">
        {entries.map((e, i) => (
          <Entry key={i} entry={e} />
        ))}
      </div>
      {s.phase === "mastered" ? (
        <Mastered session={s} />
      ) : (
        <Composer session={s} text={text} onType={type} working={working} failure={failure} send={send} />
      )}
    </div>
  );
}

/** Scrolls to the end, so the question is always in view right above the answer box. */
function showLatest(root: HTMLElement) {
  if (!root.offsetParent) return; // Another tab is open; don't scroll that one.
  const tabs = document.querySelector<HTMLElement>(".tabs");
  const top = tabs && getComputedStyle(tabs).position === "sticky" ? tabs.offsetHeight : 0;
  root.style.setProperty("--tutor-top", `${top}px`);
  window.scrollTo(0, document.documentElement.scrollHeight);
}

function Entry({ entry: e }: { entry: TranscriptEntry }) {
  switch (e.role) {
    case "tutor":
      return (
        <div class="said tutor-said">
          <span class="visually-hidden">Tutor: </span>
          {e.text && <Markdown text={e.text} />}
          {e.question && (
            <div class="tutor-question">
              <Markdown text={e.question} />
            </div>
          )}
        </div>
      );
    case "student":
      return (
        <div class="said student">
          <span class="visually-hidden">You: </span>
          {e.text}
        </div>
      );
    case "action":
      return <p class="said action small muted">{e.text}</p>;
    case "event":
      return (
        <p class="said event small">
          <strong>{e.text}</strong> <span class="muted">{e.reason}</span>
        </p>
      );
  }
}

interface ComposerProps {
  session: TutorSession;
  text: string;
  onType: (text: string) => void;
  working: TurnInFlight | null;
  failure: Failure | null;
  send: (action: TutorAction) => void;
}

function Composer({ session: s, text, onType, working, failure, send }: ComposerProps) {
  const { goTo } = useApp();
  const id = `tutor-answer-${s.id}`;
  const sending = working?.action.type === "answer";
  const answer = () => {
    if (text.trim() && !working) send({ type: "answer", text });
  };
  // A failed answer is back in the box and may have been edited since, so that text is what's sent.
  const retry = () => (failure?.action.type === "answer" ? answer() : failure && send(failure.action));

  return (
    <form
      class="composer"
      onSubmit={(e) => {
        e.preventDefault();
        answer();
      }}
    >
      {failure && (
        <div class="row small" role="alert">
          <span class="error grow">
            {failure.message} {failure.action.type === "answer" ? "Your answer is still here." : "Nothing was lost."}
          </span>
          {failure.needsSetup && (
            <button type="button" class="link" onClick={() => goTo("settings")}>
              Open Settings
            </button>
          )}
          <button type="button" class="link" onClick={retry}>
            Try again
          </button>
        </div>
      )}
      <label class="small" for={id}>
        <strong>Your answer</strong> <span class="muted">Enter sends, Shift+Enter adds a line</span>
      </label>
      <textarea
        id={id}
        rows={2}
        value={sending ? "" : text}
        readOnly={!!working}
        onInput={(e) => onType(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
          e.preventDefault();
          answer();
        }}
      />
      {working ? (
        <div class="row composer-actions" role="status">
          <span class="spinner" aria-hidden="true" />
          <span class="muted small grow">{sending ? "Your tutor is checking your answer…" : "Your tutor is thinking…"}</span>
          <button type="button" class="secondary small" onClick={working.cancel}>
            Cancel
          </button>
        </div>
      ) : (
        <div class="row composer-actions">
          <button type="submit" class="primary small" disabled={!text.trim()}>
            Send answer
          </button>
          {canAdjustDifficulty(s) && (
            <>
              <button type="button" class="secondary small" title="Ask me a harder question" onClick={() => send({ type: "harder" })}>
                Harder
              </button>
              <button type="button" class="secondary small" title="Ask me an easier question" onClick={() => send({ type: "easier" })}>
                Easier
              </button>
            </>
          )}
          <button
            type="button"
            class="secondary small"
            title={
              s.phase === "final"
                ? "Shows the answer. It counts as a miss in the final assessment."
                : "Shows the answer to this question. It doesn't count towards your level."
            }
            onClick={() => send({ type: "tell" })}
          >
            Just tell me
          </button>
        </div>
      )}
    </form>
  );
}

function Mastered({ session: s }: { session: TutorSession }) {
  const weak = weakestAreas(s);
  return (
    <section class="card">
      <h3>Weakest areas</h3>
      {weak.length === 0 && <p class="muted">None. You didn't miss a question in this session.</p>}
      {weak.length > 0 && <p class="small muted">You passed these, but they took the most tries. Review them first, and the wrong ideas listed under them.</p>}
      <ul class="list">
        {weak.map(({ subskill, misses }) => (
          <li key={subskill.id}>
            <strong>{subskill.name}</strong>{" "}
            <span class="small muted">
              {misses} {misses === 1 ? "answer" : "answers"} not right
            </span>
            {subskill.misconceptions.length > 0 && (
              <ul class="small" aria-label="Wrong ideas that came up">
                {subskill.misconceptions.slice(0, 3).map((m) => (
                  <li key={m.id}>{m.text}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
