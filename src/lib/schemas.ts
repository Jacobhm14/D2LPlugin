import { z } from "zod";

export const StudySetSchema = z.object({
  title: z.string().describe("Short title for this study set"),
  summary: z
    .string()
    .describe("A clear study summary in Markdown: headings, bullet points, key formulas or definitions"),
  keyTerms: z.array(z.object({ term: z.string(), definition: z.string() })),
  flashcards: z.array(
    z.object({
      front: z.string().describe("Prompt side: a question, term or cue"),
      back: z.string().describe("Answer side, concise"),
    }),
  ),
  multipleChoice: z.array(
    z.object({
      question: z.string(),
      options: z.array(z.string()).describe("Exactly 4 answer options"),
      answerIndex: z.number().describe("0-based index of the correct option"),
      explanation: z.string().describe("Why the answer is right and the others are wrong"),
      difficulty: z.enum(["easy", "medium", "hard"]),
    }),
  ),
  shortAnswer: z.array(
    z.object({
      question: z.string(),
      modelAnswer: z.string(),
      rubric: z.string().describe("What a complete answer must mention"),
    }),
  ),
});
export type StudySet = z.infer<typeof StudySetSchema>;

export const GradeSchema = z.object({
  verdict: z.enum(["correct", "partially_correct", "incorrect"]),
  score: z.number().describe("0 to 100"),
  feedback: z.string().describe("Two or three sentences: what was right, what was missing"),
});
export type Grade = z.infer<typeof GradeSchema>;

export const SyllabusDigestSchema = z.object({
  courseTitle: z.string(),
  instructor: z.string().nullable(),
  meetingTimes: z.string().nullable().describe("Class meeting days/times if stated"),
  gradingBreakdown: z.array(z.object({ component: z.string(), weightPercent: z.number().nullable() })),
  policies: z.string().describe("Late work, attendance and AI-use policies, briefly"),
  schedule: z
    .array(
      z.object({
        weekOrDate: z.string().describe("As written in the syllabus, e.g. 'Week 3' or 'Jan 27'"),
        isoDate: z.string().nullable().describe("YYYY-MM-DD if a concrete date can be determined"),
        topics: z.string(),
        readings: z.string().nullable(),
        due: z.string().nullable().describe("Assignments, quizzes or exams due"),
      }),
    )
    .describe("Every row of the course schedule, in order"),
  examDates: z.array(z.object({ name: z.string(), isoDate: z.string().nullable(), details: z.string() })),
});
export type SyllabusDigest = z.infer<typeof SyllabusDigestSchema>;

export const WeekPlanSchema = z.object({
  overview: z.string().describe("2-4 sentences on the shape of the week and the priorities"),
  deadlines: z.array(
    z.object({
      date: z.string().describe("YYYY-MM-DD"),
      time: z.string().nullable().describe("HH:MM 24h local, if known"),
      course: z.string(),
      title: z.string(),
      source: z.enum(["d2l", "syllabus", "calendar"]),
    }),
  ),
  blocks: z.array(
    z.object({
      date: z.string().describe("YYYY-MM-DD"),
      start: z.string().describe("HH:MM 24h local"),
      end: z.string().describe("HH:MM 24h local"),
      course: z.string(),
      title: z.string().describe("Short, specific, e.g. 'Read Ch. 4 and outline key terms'"),
      kind: z.enum(["reading", "assignment", "study", "exam_prep", "review", "project"]),
      details: z.string().describe("Concrete steps for the block"),
    }),
  ),
  tips: z.array(z.string()),
});
export type WeekPlan = z.infer<typeof WeekPlanSchema>;
