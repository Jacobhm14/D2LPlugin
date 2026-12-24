// Reads course files, plus the textbook pages that go with them, into content for Claude.
import type { D2LClient, Topic } from "./d2l";
import { extractSource, type ExtractedSource } from "./extract";
import { listTextbooks } from "./textbook-store";
import { findPassages, type CourseItem } from "./textbooks";

interface SourceRequest {
  courseId: number;
  topics: Topic[];
  /** Pages, videos and local files that were already read. */
  added: ExtractedSource[];
  /** What the student wants to focus on, to find better textbook pages. May be empty. */
  about: string;
  signal: AbortSignal;
  onStatus: (text: string) => void;
}

interface ReadSources {
  sources: ExtractedSource[];
  /** Pages from the course's textbooks that go with the sources, if it has any that match. */
  textbook: ExtractedSource | null;
  /** Anything the student should know about what was read, or null. */
  note: string | null;
}

export async function readSources(d2l: D2LClient, req: SourceRequest): Promise<ReadSources> {
  const { courseId, topics, added, about, signal, onStatus } = req;
  const items: CourseItem[] = added.map((source) => ({ source, path: [] }));
  for (const [i, t] of topics.entries()) {
    onStatus(`Reading ${i + 1} of ${topics.length}: ${t.title}`);
    const file = await d2l.getTopicFile(courseId, t.id);
    items.push({ source: await extractSource(t.title, file, t.url), path: t.path });
    if (signal.aborted) throw new Error("Cancelled.");
  }
  const sources = items.map((x) => x.source);
  const { textbook, problem } = await fromTextbooks(courseId, items, about, onStatus);
  if (signal.aborted) throw new Error("Cancelled.");
  const notes = sources.map((s) => s.note).filter(Boolean);
  if (problem) notes.push(problem);
  return { sources, textbook, note: notes.join(" ") || null };
}

/** Textbooks only add to the material, so trouble with them is reported instead of stopping the work. */
async function fromTextbooks(
  courseId: number,
  items: CourseItem[],
  about: string,
  onStatus: (text: string) => void,
): Promise<{ textbook: ExtractedSource | null; problem?: string }> {
  try {
    const books = await listTextbooks(courseId);
    if (!books.length) return { textbook: null };
    onStatus("Finding the matching chapters in your textbooks…");
    const textbook = await findPassages(books, items, about);
    return { textbook, problem: textbook ? undefined : "Nothing in your textbooks matched this material, so they weren't used." };
  } catch {
    return { textbook: null, problem: "Your textbooks couldn't be read, so they weren't used." };
  }
}
