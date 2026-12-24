import { useEffect, useRef, useState } from "preact/hooks";
import { flattenTopics } from "../lib/d2l";
import { listMissed, listSets, loadAdded, type AddedSource, type MissedQuestion } from "../lib/library";
import { readSources } from "../lib/sources";
import {
  deleteTutorSession,
  LEVEL_NAMES,
  listTutorSessions,
  MAX_QUIZ_MISSES,
  missesFor,
  overallProgress,
  PHASE_LABELS,
  startTutor,
  type TutorSession,
} from "../lib/tutor";
import { useCourseFilter } from "./CourseFilter";
import { errorMessage, useApp, useArrivals } from "./hooks";
import { ActionBar, BackButton, Icon, SavedRow } from "./parts";
import { pickedHint, SourcePicker, useSourcePicker, type Picker } from "./SourcePicker";
import { TutorView } from "./TutorView";

interface Props {
  /** False while another tab, or the other part of this one, is showing. */
  visible: boolean;
  /** All missed quiz questions, from every course. */
  missed: MissedQuestion[];
  /** Missed questions of one course to set the form up for. A new array is a new request. */
  workOn: MissedQuestion[] | null;
}

/** "Master a topic": the saved sessions, the form that starts a new one, and the open conversation. */
export function TutorHome({ visible, missed, workOn }: Props) {
  const { d2l, settings, goTo } = useApp();
  const picker = useSourcePicker();
  const { course, chosen, added, itemCount } = picker;
  const [topic, setTopic] = useState("");
  const [target, setTarget] = useState<4 | 5>(4);
  const [useMisses, setUseMisses] = useState(true);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [tutoring, setTutoring] = useState<TutorSession | null>(null);
  /** null while loading. */
  const [sessions, setSessions] = useState<TutorSession[] | null>(null);
  const filter = useCourseFilter(sessions ?? []);
  /** The form is open. Without saved sessions there is only the form. */
  const [starting, setStarting] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const refreshSessions = () => listTutorSessions().then(setSessions);
  // Settings can delete them while this is hidden.
  useEffect(() => {
    if (visible) void refreshSessions();
  }, [visible]);
  useArrivals("tutorSessions", () => {
    // The first sessions would put the list in place of a form that's being filled in.
    if (sessions?.length === 0 && (itemCount > 0 || topic)) setStarting(true);
    void refreshSessions();
  });

  const showSessions = () => {
    setTutoring(null);
    setStarting(false);
    setNote(null);
    setError(null);
    void refreshSessions();
  };

  // Asked for from the missed questions: show the form, and take a keyboard user along to it.
  const heading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (!workOn) return;
    moveFocus.current = true;
    showSessions();
    setStarting(true);
    if (status) return; // The form still belongs to the session being prepared.
    setTopic("");
    setUseMisses(true);
  }, [workOn]);
  useEffect(() => {
    if (!moveFocus.current || !heading.current) return;
    moveFocus.current = false;
    window.scrollTo(0, 0);
    heading.current.focus({ preventScroll: true });
  });
  const presetNote = usePreset(picker, workOn, !!status);

  const misses = course ? missesFor(course, missed) : [];

  async function start() {
    if (!course || !itemCount) return;
    if (settings.connection === "apiKey" && !settings.apiKey) {
      goTo("settings");
      return;
    }
    setError(null);
    setNote(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const { sources, textbook, note } = await readSources(d2l, {
        courseId: course.id, topics: chosen, added: added.map((a) => a.source), about: topic, signal: ac.signal, onStatus: setStatus,
      });
      setNote(note);
      setStatus("Claude is planning your session. This can take a minute.");
      // Read again: some may have been practiced away, or added, since the form was shown.
      const missed = useMisses ? missesFor(course, await listMissed()) : [];
      const session = await startTutor(
        settings,
        { courseId: course.id, courseName: course.name, topic, target, sources: textbook ? [...sources, textbook] : sources, missed },
        ac.signal,
      );
      await refreshSessions();
      filter.showAll(); // Otherwise the new session could be missing from the list.
      setStarting(false);
      setTutoring(session);
    } catch (e) {
      if (!ac.signal.aborted) setError(errorMessage(e));
    } finally {
      setStatus(null);
      abortRef.current = null;
    }
  }

  if (tutoring) {
    return (
      <div class="page">
        <BackButton onClick={showSessions}>Tutoring sessions</BackButton>
        {note && <p class="hint">{note}</p>}
        <TutorView session={tutoring} visible={visible} />
      </div>
    );
  }
  if (!sessions) return null; // Which screen to show depends on them. Reading them takes a moment.

  if (sessions.length > 0 && !starting && !status) {
    return (
      <div class="stack">
        <button class="primary start" onClick={() => setStarting(true)}>
          <Icon name="plus" />
          Start a new topic
        </button>
        {filter.picker}
        <ul class="list" aria-label="Tutoring sessions">
          {filter.shown.map((s) => (
            <SavedRow
              key={s.id}
              title={s.topic}
              detail={s.courseName}
              side={s.phase === "learning" ? `${overallProgress(s)}% to target` : PHASE_LABELS[s.phase]}
              question={`Delete "${s.topic}" and its progress?`}
              onOpen={() => setTutoring(s)}
              onDelete={async () => {
                await deleteTutorSession(s.id);
                void refreshSessions();
              }}
            />
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div class="page gap">
      <div class="intro">
        {sessions.length > 0 && !status && <BackButton onClick={showSessions}>Tutoring sessions</BackButton>}
        <h2 ref={heading} tabIndex={-1}>
          Start a new topic
        </h2>
        <p class="muted">A tutor finds your level, then teaches you by asking one question at a time.</p>
      </div>
      {presetNote && (
        <p class="hint" role="status">
          {presetNote}
        </p>
      )}
      <SourcePicker picker={picker} disabled={!!status} />

      {(itemCount > 0 || status) && (
        <section class="section" aria-label="Session options">
          <label class="field">
            <span>
              Topic <span class="optional">(optional)</span>
            </span>
            <input type="text" value={topic} placeholder="e.g. buffer solutions" onInput={(e) => setTopic(e.currentTarget.value)} />
          </label>
          <label class="field">
            <span>Target level</span>
            <select value={target} onChange={(e) => setTarget(e.currentTarget.value === "5" ? 5 : 4)}>
              <option value={4}>4 of 5: {LEVEL_NAMES[4]}</option>
              <option value={5}>5 of 5: {LEVEL_NAMES[5]}</option>
            </select>
          </label>
          {misses.length > 0 && (
            <label class="check">
              <input type="checkbox" checked={useMisses} disabled={!!status} onChange={() => setUseMisses(!useMisses)} />
              <span>{useMissesLabel(misses.length)}</span>
            </label>
          )}
        </section>
      )}
      <ActionBar status={status} onCancel={() => abortRef.current?.abort()} error={error} hint={pickedHint(picker)}>
        <button class="primary" disabled={!course || !itemCount || picker.readingPage} onClick={start}>
          Start tutoring
        </button>
      </ActionBar>
    </div>
  );
}

function useMissesLabel(count: number): string {
  if (count > MAX_QUIZ_MISSES) return `Use my ${MAX_QUIZ_MISSES} most-missed quiz questions from this course to judge my level`;
  return `Use my ${count} missed quiz question${count === 1 ? "" : "s"} from this course to judge my level`;
}

interface Preset {
  courseName: string;
  /** null when the course isn't in the student's list any more. */
  courseId: number | null;
  topicIds: number[];
  /** Something other than course files was selected, such as a video. */
  hasAdded: boolean;
}

/** The pages, videos and local files these sets were made with. Sets can share one, so each appears once. */
async function addedTo(setIds: string[]): Promise<AddedSource[]> {
  const all = (await Promise.all(setIds.map(loadAdded))).flat();
  return [...new Map(all.map((a) => [`${a.key}\n${a.source.title}`, a])).values()];
}

/**
 * Chooses the course and files the given missed questions came from. Returns what to tell the student about it.
 * Waits for the course list, and leaves the form alone while a session is being prepared from it.
 */
function usePreset(picker: Picker, workOn: MissedQuestion[] | null, busy: boolean): string | null {
  const { courses } = useApp();
  const [preset, setPreset] = useState<Preset | "busy" | null>(null);
  const handled = useRef<MissedQuestion[] | null>(null);
  const latest = useRef(picker);
  latest.current = picker;

  useEffect(() => {
    if (!workOn || workOn === handled.current) return;
    if (busy) {
      handled.current = workOn;
      setPreset("busy");
      return;
    }
    if (!courses) return;
    handled.current = workOn;
    void listSets().then(async (sets) => {
      const from = sets.filter((s) => workOn.some((m) => m.setId === s.id));
      const courseName = workOn[0].courseName;
      const id = workOn.find((m) => m.courseId !== undefined)?.courseId ?? from[0]?.courseId;
      const course = courses.find((c) => (id === undefined ? c.name === courseName : c.id === id));
      const topicIds = from.flatMap((s) => (s.courseId === course?.id ? s.topicIds : []));
      const added = course ? await addedTo(from.map((s) => s.id)) : [];
      setPreset({ courseName, courseId: course?.id ?? null, topicIds, hasAdded: added.length > 0 });
      // The picker has changed since if its course was still loading.
      if (course) latest.current.preset(course.id, topicIds, added);
      else latest.current.setCourse(null);
    });
  }, [workOn, courses]);

  if (preset === "busy") {
    return busy ? "A session is still being prepared. Let it finish or cancel it, then choose the missed questions again." : null;
  }
  if (!preset) return null;
  const { course, toc } = picker;
  if (preset.courseId === null) {
    return course
      ? null
      : `"${preset.courseName}" isn't in your D2L courses any more, so its files can't be opened. You can still practice its questions under Missed questions.`;
  }
  if (course?.id !== preset.courseId || !toc) return null;
  return preset.hasAdded || flattenTopics(toc).some((t) => preset.topicIds.includes(t.id))
    ? `The files your missed questions in ${preset.courseName} came from are selected. Check them, then start below.`
    : `The files your missed questions in ${preset.courseName} came from are no longer known. Select the ones to work from.`;
}
