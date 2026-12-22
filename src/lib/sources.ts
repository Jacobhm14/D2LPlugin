// Reads course files, plus the textbook pages that go with them, into content for Claude.
import type { D2LClient, Topic } from "./d2l";
import { extractSource, type ExtractedSource } from "./extract";
import { findPassages } from "./textbooks";

export interface SourceRequest {
  courseId: number;
  topics: Topic[];
  /** Pages, videos and local files that were already read. */
  added: ExtractedSource[];
  /** Ids of the textbooks to search. */
  books: string[];
  /** What the student wants to focus on, to find better textbook pages. May be empty. */
  about: string;
  signal: AbortSignal;
  onStatus: (text: string) => void;
}

export interface ReadSources {
  sources: ExtractedSource[];
  textbook: ExtractedSource | null;
  /** Anything the student should know about what was read, or null. */
  note: string | null;
}

export async function readSources(d2l: D2LClient, req: SourceRequest): Promise<ReadSources> {
  const { courseId, topics, added, books, about, signal, onStatus } = req;
  const sources = [...added];
  for (const [i, t] of topics.entries()) {
    onStatus(`Reading ${i + 1} of ${topics.length}: ${t.title}`);
    const file = await d2l.getTopicFile(courseId, t.id);
    sources.push(await extractSource(t.title, file, t.url));
    if (signal.aborted) throw new Error("Cancelled.");
  }
  if (books.length) onStatus("Finding matching pages in your textbooks…");
  const textbook = await findPassages(books, sources, about);
  if (signal.aborted) throw new Error("Cancelled.");
  const notes = sources.map((s) => s.note).filter(Boolean);
  if (books.length && !textbook) notes.push("No textbook pages matched this material, so your textbooks weren't used.");
  return { sources, textbook, note: notes.join(" ") || null };
}
