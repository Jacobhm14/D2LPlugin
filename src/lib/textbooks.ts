// Textbooks the student uploads. Each PDF is read once and only its text is kept (in IndexedDB, on this
// device). When a study set or tutoring session is made, the chapters that go with the course material are
// found, and the pages that fit best are sent along.

import { chapterHeading, findChapters, mentionedChapters, type Chapter } from "./chapters";
import type { ExtractedSource } from "./extract";
import { extractPdf } from "./pdf";

export interface TextbookInfo {
  /** Course plus a hash of the file, so the same file can't be stored twice for a course. */
  id: string;
  courseId: number;
  /** For when the course is no longer in the student's list. Missing on books added in older versions. */
  courseName?: string;
  title: string;
  fileName: string;
  pageCount: number;
  /** Missing on books added in older versions. */
  chapterCount?: number;
  addedAt: string;
}

interface StoredText {
  id: string;
  pages: string[];
  labels: (string | null)[] | null;
  /** Missing on books added in older versions. */
  chapters?: Chapter[];
}

/** What retrieval needs to know about a book. */
export interface Book {
  title: string;
  pages: string[];
  labels: (string | null)[] | null;
  chapters: Chapter[];
}

// ---------------- Storage ----------------

const BOOKS = "books";
const TEXT = "text";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("textbooks", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(BOOKS, { keyPath: "id" }).createIndex("courseId", "courseId");
      // Kept apart from BOOKS so listing books doesn't load megabytes of text.
      req.result.createObjectStore(TEXT, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Runs one transaction over both stores and resolves once it has been committed. */
async function transact<T>(mode: IDBTransactionMode, run: (tx: IDBTransaction) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction([BOOKS, TEXT], mode);
      tx.onabort = () => reject(tx.error);
      try {
        const req = run(tx);
        tx.oncomplete = () => resolve(req.result);
      } catch (e) {
        reject(e);
        tx.abort(); // Otherwise whatever was written before the error would stay.
      }
    });
  } finally {
    db.close();
  }
}

/** One course's textbooks, or all of them, oldest first. */
export async function listTextbooks(courseId?: number): Promise<TextbookInfo[]> {
  const books = await transact<TextbookInfo[]>("readonly", (tx) =>
    tx.objectStore(BOOKS).index("courseId").getAll(courseId),
  );
  return books.sort((a, b) => a.addedAt.localeCompare(b.addedAt));
}

export async function deleteTextbook(id: string): Promise<void> {
  await transact("readwrite", (tx) => {
    tx.objectStore(BOOKS).delete(id);
    return tx.objectStore(TEXT).delete(id);
  });
}

const getInfo = (id: string) =>
  transact<TextbookInfo | undefined>("readonly", (tx) => tx.objectStore(BOOKS).get(id));
const getText = (id: string) => transact<StoredText | undefined>("readonly", (tx) => tx.objectStore(TEXT).get(id));

/**
 * Reads a PDF and stores its text for a course. Adding a file the course already has returns the existing
 * book. Nothing is stored until every page has been read, so cancelling or failing leaves no trace.
 */
export async function addTextbook(
  course: { id: number; name: string },
  file: File,
  onProgress?: (page: number, total: number) => void,
  signal?: AbortSignal,
): Promise<TextbookInfo> {
  try {
    if (!(await looksLikePdf(file))) throw new Error(`"${file.name}" isn't a PDF. Save or export the book as a PDF, then add that file.`);
    const data = await file.arrayBuffer();
    const id = `${course.id}:${await sha256(data)}`;
    const existing = await getInfo(id);
    if (existing) return existing;

    const { title, pages, labels, outline } = await extractPdf(new Uint8Array(data), { outline: true, onProgress, signal });
    if (!hasReadableText(pages)) {
      throw new Error(
        `The pages of "${file.name}" are images, so there's no text to read. Add a version with text you can select, such as the publisher's e-book PDF or a copy run through text recognition (OCR).`,
      );
    }
    const chapters = findChapters(pages, outline, [title ?? "", file.name]);
    const taken = (await listTextbooks(course.id)).map((b) => b.title);
    const info: TextbookInfo = {
      id,
      courseId: course.id,
      courseName: course.name,
      title: bookTitle(title, file.name, taken),
      fileName: file.name,
      pageCount: pages.length,
      chapterCount: chapters.length,
      addedAt: new Date().toISOString(),
    };
    if (signal?.aborted) throw new Error("Cancelled.");
    await transact("readwrite", (tx) => {
      tx.objectStore(BOOKS).put(info);
      return tx.objectStore(TEXT).put({ id, pages, labels, chapters } satisfies StoredText);
    });
    return info;
  } catch (e) {
    throw explain(e, file.name);
  }
}

/** Swaps errors from pdf.js and the browser for ones that say what to do next. */
function explain(e: unknown, fileName: string): unknown {
  switch ((e as Error | null)?.name) {
    case "PasswordException":
      return new Error(`"${fileName}" is password-protected, so its text can't be read. Save a copy without the password, then add that copy.`);
    case "InvalidPDFException":
    case "FormatError":
      return new Error(`"${fileName}" couldn't be opened because the file is damaged or incomplete. Download it again, then add the new copy.`);
    case "NotReadableError":
    case "NotFoundError":
      return new Error(`"${fileName}" couldn't be read from your computer. Check that it's still there and fully downloaded, then add it again.`);
    case "QuotaExceededError":
      return new Error(`There isn't enough storage space left to keep "${fileName}". Delete a textbook or free up disk space, then add it again.`);
    default:
      return e;
  }
}

async function looksLikePdf(file: File): Promise<boolean> {
  // Some PDFs have a few stray bytes before the header.
  return (await file.slice(0, 1024).text()).includes("%PDF-");
}

async function sha256(data: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** False for scans: hardly any pages with a paragraph's worth of letters. */
export function hasReadableText(pages: string[]): boolean {
  const readable = pages.filter((p) => (p.match(/\p{L}/gu)?.length ?? 0) >= 100).length;
  return readable > 0 && readable >= pages.length * 0.15;
}

/** The title shown and cited: the PDF's own if it reads like one and isn't taken, else the file name. */
export function bookTitle(meta: string | null, fileName: string, taken: string[] = []): string {
  const clean = (s: string) => s.replace(/[[\]\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim();
  const fromMeta = clean(meta ?? "");
  const fromFile = clean(fileName.replace(/\.pdf$/i, "").replace(/_+/g, " ")) || "Textbook";
  const junk =
    (fromMeta.match(/\p{L}/gu)?.length ?? 0) < 4 ||
    fromMeta.length > 120 ||
    /^(untitled|microsoft|title|document)\b|\.(pdf|docx?|indd|qxd|tex|dvi|pptx?)$/i.test(fromMeta);
  if (!junk && !taken.includes(fromMeta)) return fromMeta;
  let title = fromFile;
  for (let n = 2; taken.includes(title); n++) title = `${fromFile} (${n})`;
  return title;
}

// ---------------- Finding the pages that match ----------------

/** Something the student selected, with the D2L modules it's in, from the root down. */
export interface CourseItem {
  source: ExtractedSource;
  path: string[];
}

/** The pages of a course's textbooks that go with the material, as one labelled text source; null if none do. */
export async function findPassages(books: TextbookInfo[], items: CourseItem[], focus: string): Promise<ExtractedSource | null> {
  const materials = await Promise.all(
    items.map(async ({ source, path }): Promise<Material> => {
      const chunks = await lectureChunks(source);
      return { chunks, chapters: namedChapters(source.title, chunks, path) };
    }),
  );
  const stored: Book[] = [];
  for (const { id, title, fileName } of books) {
    const text = await getText(id);
    if (!text) continue;
    const { pages, labels, chapters = findChapters(pages, [], [title, fileName]) } = text;
    stored.push({ title, pages, labels, chapters });
  }
  const { pages, chapters } = await pickPages(stored, materials, focus);
  if (!pages.length) return null;
  const used = [...stored.entries()].filter(([b]) => pages.some((p) => p.book === b));
  const body = pages.map((p) => `${pageHeading(stored[p.book], p.page)}\n${stored[p.book].pages[p.page]}`).join("\n\n");
  const title = used.map(([, book]) => book.title).join("; ");
  return {
    title: used.map(([b, book]) => `${book.title}${chapterLabel(chapters[b])}`).join("; "),
    kind: "text",
    approxChars: body.length,
    blocks: [{ type: "document", source: { type: "text", media_type: "text/plain", data: body }, title }],
  };
}

/** " (ch. 8, 9)", or the names of chapters without numbers. */
export function chapterLabel(chapters: Chapter[]): string {
  if (!chapters.length) return "";
  const numbers = chapters.filter((c) => c.number !== null).map((c) => c.number);
  const names = chapters.filter((c) => c.number === null).map((c) => c.title);
  return ` (${[...(numbers.length ? [`ch. ${numbers.join(", ")}`] : []), ...names].join("; ")})`;
}

/** How much of a file counts as its opening, where a slide deck says which chapter it's about. */
const OPENING_CHARS = 1500;

/** The chapters a course item says it's about: in its title, else its first lines, else the module closest to it. */
export function namedChapters(title: string, chunks: string[], path: string[]): number[] {
  const opening = chunks.join("\n").slice(0, OPENING_CHARS).split("\n").flatMap((line) => {
    const heading = chapterHeading(line);
    if (heading !== null) return [heading];
    return /\bread(ings?)?\b/i.test(line) ? mentionedChapters(line) : [];
  });
  const places = [mentionedChapters(title), opening, ...path.map(mentionedChapters).reverse()];
  return [...new Set(places.find((chapters) => chapters.length))];
}

interface PickedPage {
  book: number;
  /** Zero-based. */
  page: number;
}

export function pageHeading(book: Book, page: number): string {
  const label = book.labels?.[page];
  return `[${book.title}, ${label ? `p. ${label}` : `PDF p. ${page + 1}`}]`;
}

/** Lecture material as slide- or section-sized pieces, each looked up on its own so every subtopic gets pages. */
async function lectureChunks(source: ExtractedSource): Promise<string[]> {
  const chunks: string[] = [];
  for (const block of source.blocks) {
    if (block.type !== "document") continue;
    if (block.source.type === "text") {
      chunks.push(...splitText(block.source.data));
    } else if (block.source.type === "base64") {
      // A slide deck pdf.js can't read still goes to Claude as is; here its title has to do.
      const pdf = await extractPdf(base64ToBytes(block.source.data)).catch(() => null);
      if (pdf) chunks.push(...packParts(pdf.pages));
    }
  }
  return chunks.length ? chunks : [source.title.replace(/\.\w{2,4}$/, "")];
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** Splits at slide markers if there are any (see pptxToText), else at paragraphs. */
export function splitText(text: string): string[] {
  const slides = text.split(/^--- Slide \d+ ---$/m);
  return packParts(slides.length > 1 ? slides : text.split(/\n\s*\n/));
}

const MIN_CHUNK = 120;
const MAX_CHUNK = 1000;

/** Merges parts too short to say what they're about and cuts up long ones. */
function packParts(parts: string[]): string[] {
  const out: string[] = [];
  let cur = "";
  const flush = () => {
    if (cur.trim()) out.push(cur.trim());
    cur = "";
  };
  for (const part of parts) {
    // Long parts break after a line or sentence.
    for (const piece of part.length > MAX_CHUNK ? part.split(/(?<=\n|[.!?]\s)/) : [part]) {
      if (cur && cur.length + piece.length > MAX_CHUNK) flush();
      cur += piece;
    }
    cur += "\n";
    if (cur.length >= MIN_CHUNK) flush();
  }
  flush();
  return out;
}

/** About 30,000 tokens: some forty textbook pages. */
const MAX_CHARS = 120_000;
/** Pages tried per piece of lecture material. */
const PAGES_PER_CHUNK = 4;
/** How much of a piece's vocabulary (weighted by rarity, 0 to 1) a page must cover to count as a match. */
const MIN_RELEVANCE = 0.16;
/** ...and this many different words, or all of them for a shorter piece, so "Questions? Office hours" finds nothing. */
const MIN_WORDS = 4;
/** A book about something else matches weakly and here and there; it has to do better than that to be used at all. */
const MIN_BOOK_RELEVANCE = 0.22;
const MIN_CHUNK_SHARE = 0.2;
/** Later picks for a piece must be close to its best page. */
const MIN_SHARE_OF_BEST = 0.6;
const FOCUS_WEIGHT = 2;

/** A chapter goes with a file if at least this share of the file's pieces have their best page in it. */
const MIN_CHAPTER_SHARE = 0.25;
/** In a chapter nobody named, pages this close to a matching one come along. */
const NEARBY = 2;

/** One thing to study: its text in pieces, and the chapters it names. */
export interface Material {
  chunks: string[];
  chapters: number[];
}

interface Picked {
  /** In book order. */
  pages: PickedPage[];
  /** For each book, the chapters its pages were taken from. */
  chapters: Chapter[][];
}

/**
 * The pages to send along. First the best ones for each piece of the material, looked for in the chapters it
 * goes with; every piece gets its best page before any gets a second one, so one well-covered subtopic can't use
 * up the whole budget. What's left of the budget goes to the rest of those chapters.
 */
export async function pickPages(books: Book[], materials: Material[], focus: string, maxChars = MAX_CHARS): Promise<Picked> {
  const query = buildQuery(materials, focus);
  const focusChapters = mentionedChapters(focus);
  const ranked: Match[][] = query.chunks.map(() => []);
  const chosen: ChosenChapters[] = [];
  for (const [b, book] of books.entries()) {
    await new Promise((r) => setTimeout(r)); // A long book takes a few hundred ms; let the panel redraw in between.
    const matches = matchBook(book, b, query);
    const fits = coversLecture(matches.filter((_, i) => query.chunks[i].item !== null));
    // Chapters the student asked for need no proof, unless another book could be the one they mean.
    const asked = fits || books.length === 1 ? book.chapters.filter((c) => c.number !== null && focusChapters.includes(c.number)) : [];
    const chapters = asked.length ? { named: asked, inferred: [] } : chooseChapters(book, materials, matches, query, fits);
    chosen.push(chapters);
    const all = [...chapters.named, ...chapters.inferred];
    if (!fits && !all.length) continue;
    matches.forEach((found, i) => {
      const inside = found.filter((m) => all.some((c) => holds(c, m.page)));
      // Outside those chapters a page has to be a clear match, and the piece must have nothing in them.
      ranked[i].push(...(!all.length ? found : inside.length ? inside : found.filter((m) => m.score >= MIN_BOOK_RELEVANCE)));
    });
  }
  for (const r of ranked) r.sort((x, y) => y.score - x.score);

  const picked = new Map<string, PickedPage>();
  let left = maxChars;
  const take = (book: number, page: number) => {
    const key = `${book}:${page}`;
    if (picked.has(key)) return;
    const size = books[book].pages[page].length + pageHeading(books[book], page).length + 3;
    if (size > left) return;
    left -= size;
    picked.set(key, { book, page });
  };
  for (let rank = 0; rank < PAGES_PER_CHUNK; rank++) {
    const round = ranked
      .filter((r) => r[rank] && r[rank].score >= r[0].score * MIN_SHARE_OF_BEST)
      .map((r) => r[rank])
      .sort((x, y) => y.score - x.score);
    for (const m of round) take(m.book, m.page);
    for (const m of round) for (const n of continuations(books[m.book], m.page)) take(m.book, n);
  }
  for (const p of restOfChapters(books, chosen, [...picked.values()])) take(p.book, p.page);

  const pages = [...picked.values()].sort((x, y) => x.book - y.book || x.page - y.page);
  const usedFrom = (b: number, c: Chapter) => pages.some((p) => p.book === b && holds(c, p.page));
  return {
    pages,
    chapters: books.map((book, b) =>
      book.chapters.filter((c) => (chosen[b].named.includes(c) || chosen[b].inferred.includes(c)) && usedFrom(b, c)),
    ),
  };
}

interface ChosenChapters {
  /** Named by the course or the student. */
  named: Chapter[];
  /** Where the material turned out to match. */
  inferred: Chapter[];
}

const holds = (c: Chapter, page: number) => page >= c.start && page < c.end;

function chooseChapters(book: Book, materials: Material[], matches: Match[][], query: Query, fits: boolean): ChosenChapters {
  const named = new Set<Chapter>();
  const inferred = new Set<Chapter>();
  for (const [item, material] of materials.entries()) {
    const own = matches.filter((_, i) => query.chunks[i].item === item);
    const best = own.flatMap((found) => (found.length ? [found.reduce((x, y) => (y.score > x.score ? y : x)).page] : []));
    const votes = (c: Chapter) => best.filter((page) => holds(c, page)).length;
    const enough = best.length * MIN_CHAPTER_SHARE;

    let right = book.chapters.filter((c) => c.number !== null && material.chapters.includes(c.number));
    // The course may follow another book or edition, so what a chapter says has to match what's taught.
    // Files without text, such as photos, only have the name to go by.
    if (own.length) {
      const total = right.reduce((n, c) => n + votes(c), 0);
      right = fits && total && total >= enough ? right.filter(votes) : [];
    }
    if (right.length) right.forEach((c) => named.add(c));
    else if (fits) book.chapters.filter((c) => votes(c) && votes(c) >= enough).forEach((c) => inferred.add(c));
  }
  return { named: [...named], inferred: [...inferred].filter((c) => !named.has(c)) };
}

/** Pages of the chosen chapters that weren't picked, closest to a picked one first. */
function restOfChapters(books: Book[], chosen: ChosenChapters[], picked: PickedPage[]): PickedPage[] {
  const rest: (PickedPage & { distance: number })[] = [];
  chosen.forEach(({ named, inferred }, book) => {
    const { pages } = books[book];
    for (const c of [...named, ...inferred]) {
      const near = picked.filter((p) => p.book === book && holds(c, p.page)).map((p) => p.page);
      for (let page = c.start; page < c.end; page++) {
        const distance = near.length ? Math.min(...near.map((n) => Math.abs(n - page))) : page - c.start;
        if (!distance && near.length) continue;
        if (!named.includes(c) && distance > NEARBY) continue;
        if (!isJunkPage(pages[page], page, pages.length)) rest.push({ book, page, distance });
      }
    }
  });
  return rest.sort((x, y) => x.distance - y.distance || x.book - y.book || x.page - y.page);
}

function coversLecture(matches: Match[][]): boolean {
  const matched = matches.filter((m) => m.length);
  return (
    matched.length > 0 &&
    matched.length >= matches.length * MIN_CHUNK_SHARE &&
    matched.some((ms) => ms.some((m) => m.score >= MIN_BOOK_RELEVANCE))
  );
}

/** Neighbouring pages that hold the start or end of a passage cut by a page break. */
function continuations(book: Book, page: number): number[] {
  const out: number[] = [];
  const { pages } = book;
  if (page + 1 < pages.length && runsOn(pages[page + 1])) out.push(page + 1);
  if (page > 0 && runsOn(pages[page])) out.push(page - 1);
  return out.filter((p) => !isJunkPage(pages[p], p, pages.length));
}

/** Whether a page opens mid-sentence, carrying on from the one before; running heads are too short to count. */
function runsOn(to: string): boolean {
  const first = to.split("\n", 4).find((l) => l.length >= 30);
  return !!first && /^\p{Ll}/u.test(first);
}

interface Match {
  book: number;
  page: number;
  score: number;
}

interface Query {
  /** Stem to term number, shared by every chunk. */
  terms: Map<string, number>;
  chunks: QueryChunk[];
}

interface QueryChunk {
  /** Index of the material it's from, or null for a piece of the student's focus. */
  item: number | null;
  words: { term: number; weight: number }[];
}

function buildQuery(materials: Material[], focus: string): Query {
  const terms = new Map<string, number>();
  const termOf = (stemmed: string) => {
    const id = terms.get(stemmed) ?? terms.size;
    terms.set(stemmed, id);
    return id;
  };
  const focusParts = focus.split(/[,;\n]/).map(countStems).filter((c) => c.size);
  const focusStems = new Set(focusParts.flatMap((c) => [...c.keys()]));
  const lecture = materials.flatMap(({ chunks }, item) => {
    const stems = chunks.map(countStems);
    // Slides like "Questions?" have nothing to look up, but a lone title may be all there is.
    const telling = stems.filter((c) => c.size >= 3);
    return (telling.length ? telling : stems.filter((c) => c.size)).map((c) => ({ item, c }));
  });

  // Words on most slides are course names and footers; they say little about any one slide.
  const spread = new Map<string, number>();
  for (const { c } of lecture) for (const s of c.keys()) spread.set(s, (spread.get(s) ?? 0) + 1);
  const common = (s: string) => lecture.length >= 5 && spread.get(s)! > lecture.length * 0.4;

  return {
    terms,
    chunks: [
      ...focusParts.map((c) => ({ item: null, words: [...c.keys()].map((s) => ({ term: termOf(s), weight: FOCUS_WEIGHT })) })),
      ...lecture.map(({ item, c }) => ({
        item,
        words: [...c].map(([s, n]) => ({
          term: termOf(s),
          weight: (1 + Math.log(n)) * (common(s) ? 0.3 : 1) * (focusStems.has(s) ? FOCUS_WEIGHT : 1),
        })),
      })),
    ],
  };
}

/** BM25 over a book's pages, scaled so 1 would be a page full of every word in the chunk. */
function matchBook(book: Book, bookIndex: number, query: Query): Match[][] {
  const n = book.pages.length;
  const postings: [page: number, count: number][][] = Array.from({ length: query.terms.size }, () => []);
  const lengths = new Float64Array(n);
  const known = new Map<string, number>(); // Word as written to term number, so each spelling is stemmed once.
  for (let p = 0; p < n; p++) {
    if (isJunkPage(book.pages[p], p, n)) continue;
    const counts = new Map<number, number>();
    for (const word of words(book.pages[p])) {
      lengths[p]++;
      let term = known.get(word);
      if (term === undefined) {
        term = query.terms.get(stem(word)) ?? -1;
        known.set(word, term);
      }
      if (term >= 0) counts.set(term, (counts.get(term) ?? 0) + 1);
    }
    for (const [term, count] of counts) postings[term].push([p, count]);
  }
  const average = lengths.reduce((a, b) => a + b, 0) / Math.max(1, lengths.filter((l) => l > 0).length);
  // Counting some imaginary pages keeps a chapter-sized PDF's own topic from looking like a common word.
  const rarity = postings.map((list) => Math.log(1 + (n + 200) / (list.length + 4)));

  return query.chunks.map(({ words: chunk }) => {
    const scores = new Map<number, number>();
    const matched = new Map<number, number>();
    let total = 0;
    for (const { term, weight } of chunk) {
      const w = weight * rarity[term];
      total += w;
      for (const [p, count] of postings[term]) {
        const saturation = count / (count + 1.2 * (0.25 + (0.75 * lengths[p]) / average));
        scores.set(p, (scores.get(p) ?? 0) + w * saturation);
        matched.set(p, (matched.get(p) ?? 0) + 1);
      }
    }
    return [...scores]
      .map(([page, s]) => ({ book: bookIndex, page, score: s / total }))
      .filter((m) => m.score >= MIN_RELEVANCE && matched.get(m.page)! >= Math.min(MIN_WORDS, chunk.length));
  });
}

/** Blank and title pages, contents, index and reference lists: full of keywords, empty of explanation. */
export function isJunkPage(text: string, page: number, pageCount: number): boolean {
  if (text.length < 250) return true;
  const lines = text.split("\n").filter((l) => l.trim());
  const share = (matches: (line: string) => boolean) => lines.filter(matches).length / lines.length;
  // "Photosynthesis ..... 215" or "chlorophyll, 221, 224-226". Mid-book, such lines are more likely a table.
  const nearEdge = page < Math.max(30, pageCount * 0.08) || page > pageCount * 0.85;
  if (nearEdge && lines.length >= 10 && share(endsInPageNumber) > 0.4) return true;
  // The full pattern is slow, so it only runs on pages with enough years and links to be a reference list.
  const hints = text.match(/(19|20)\d\d|doi|http/g)?.length ?? 0;
  if (hints < lines.length * 0.2) return false;
  // "Beck, J. S. (2011)." or "2009;12(3):45-67" or a DOI.
  return share((l) => /\b[A-Z]\.,? \(?(19|20)\d\d\b|(19|20)\d\d;\s?\d+|\bdoi\b|https?:\/\/\S+$/.test(l)) > 0.2;
}

const endsInPageNumber = (line: string) => /[\s.,]\d{1,4}([-–]\d{1,4})?$/.test(line.slice(-12)) && /\p{L}/u.test(line);

// ---------------- Words ----------------

const STOP_WORDS = new Set(
  `a about above after again against all along also although always am among an and another any are around as at away
  back be became because become been before being below between both but by came can cannot could did do does doing done
  down during each either else even ever every few for from further get give given go goes going had has have having he
  her here hers him his how however i if in instead into is it its itself just know known last least less let like
  likely ll made mainly make many may me might more most mostly much must my near need never new next no nor not now of
  off often on once one only onto or other others our out over own per perhaps quite rather re really s same see seen
  several shall she should since so some still such t take than that the their them themselves then there therefore
  these they this those though three through thus to together too toward two under until up upon us use used using
  usually ve versus very via vs was way we well were what when where whether which while who whom whose why will with
  within without would yes yet you your
  monday tuesday wednesday thursday friday
  answer assignment chapter class clicker course credit definition discuss discussion due email exam example fig figure
  final focus handout homework instructor introduction learn learning lecture lesson material midterm module note
  objective office hour outline overview page practice professor question quiz read reading review section semester slide student
  study summary syllabus table term test textbook today topic understand unit video week
  com edu http https org www`.split(/\s+/),
);

/** Lower-case words of two letters or more, plus terms like "co2"; bare numbers are left out. */
function words(text: string): string[] {
  return text.toLowerCase().match(/\p{N}*\p{L}[\p{L}\p{N}]+/gu) ?? [];
}

function countStems(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const w of words(text)) {
    const s = stem(w);
    if (!STOP_STEMS.has(s)) counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  return counts;
}

/** Folds plurals and common verb endings together ("cells"/"cell", "reducing"/"reduced"). */
export function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (w.length > 3 && w.endsWith("s") && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  const cut = w.replace(/(ing|ed)$/, "");
  if (cut !== w && cut.length >= 3 && /[aeiouy]/.test(cut)) w = cut.replace(/([^aeiouls])\1$/, "$1");
  return w.length > 4 ? w.replace(/e$/, "") : w;
}

const STOP_STEMS = new Set([...STOP_WORDS].map(stem));
