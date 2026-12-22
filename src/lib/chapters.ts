// Finds a textbook's chapters, and the chapters that course titles and slides name, so the two can be matched.

export interface Chapter {
  /** null when the book doesn't number its chapters. */
  number: number | null;
  title: string;
  /** First page, zero-based. */
  start: number;
  /** One past the last page. */
  end: number;
}

/** A bookmark in the PDF, in reading order. */
export interface OutlineEntry {
  title: string;
  /** 0 at the top level. */
  depth: number;
  /** Zero-based. */
  page: number;
}

const NUMBER_WORDS =
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
const ROMAN =
  "i ii iii iv v vi vii viii ix x xi xii xiii xiv xv xvi xvii xviii xix xx xxi xxii xxiii xxiv xxv xxvi xxvii xxviii xxix xxx".split(" ");

function toNumber(text: string): number | null {
  if (/^\d+$/.test(text)) return Number(text);
  const lower = text.toLowerCase();
  return (NUMBER_WORDS.indexOf(lower) + 1 || ROMAN.indexOf(lower) + 1) || null;
}

/**
 * The number in a chapter heading or running head ("CHAPTER 8", "Chapter 8 | Photosynthesis", "214 Chapter 8"),
 * null for anything else, such as a sentence that opens with "Chapter 8 explains".
 */
export function chapterHeading(line: string): number | null {
  if (line.length > 120) return null;
  const m = line.trim().match(/^(?:\d{1,4}\s+)?(?:Chapter|CHAPTER)\s+(\d{1,3}|\p{L}+)(?![\p{L}\p{N}])\s*(.*)$/u);
  if (!m || /^(\p{Ll}|[,;)])/u.test(m[2])) return null;
  return toNumber(m[1]);
}

/** Every chapter a title names: "Ch. 5 & 6", "Chapters 3-5", "CH08_slides.pptx", "Chapter Four". */
export function mentionedChapters(text: string): number[] {
  const found = new Set<number>();
  const s = text.replace(/_/g, " ");
  const word = /(?<![\p{L}\p{N}])ch(?:apters?|aps?|s)?(?!\p{L})[\s.:#-]*/giu;
  // A section number ("5.2") stands for its chapter. A year isn't a chapter, and neither is "6th".
  const first = /(\d{1,3})(?:\.\d+)*(?!\d)/y;
  const next = /\s*(,\s*(?:and|&)?|and|&|\+|\/|-|–|—|to|through)\s*(?:ch(?:apters?|aps?|s)?[\s.#]*)?(\d{1,3})(?:\.\d+)*(?![\d\p{L}])/iuy;
  for (const m of s.matchAll(word)) {
    let at = m.index + m[0].length;
    first.lastIndex = at;
    const start = first.exec(s);
    if (!start) {
      const spelled = /^chapter/i.test(m[0]) && toNumber(s.slice(at).match(/^\p{L}+/u)?.[0] ?? "");
      if (spelled) found.add(spelled);
      continue;
    }
    let last = Number(start[1]);
    found.add(last);
    at = first.lastIndex;
    for (;;) {
      next.lastIndex = at;
      const more = next.exec(s);
      if (!more) break;
      at = next.lastIndex;
      const n = Number(more[2]);
      if (!/^(-|–|—|to|through)$/i.test(more[1])) found.add(n);
      // "Chapter 5-2" is the second part of chapter 5, not a range.
      else if (n > last && n - last <= 30) for (let i = last + 1; i <= n; i++) found.add(i);
      else break;
      last = n;
    }
  }
  return [...found].filter((n) => n > 0);
}

/** A book's chapters in page order; empty if they can't be told apart. */
export function findChapters(pages: string[], outline: OutlineEntry[], names: string[]): Chapter[] {
  // A PDF of one chapter, as its name says. Bookmarks in it are sections.
  for (const name of names) {
    const [number, ...others] = mentionedChapters(name);
    if (number && !others.length) return [{ number, title: `Chapter ${number}`, start: 0, end: pages.length }];
  }
  const numbered = numberedBookmarks(outline, pages.length);
  if (numbered.length) return numbered;
  const headed = headedChapters(pages);
  return headed.length ? headed : namedBookmarks(outline, pages.length);
}

function toChapters(entries: (OutlineEntry & { number: number | null })[], outline: OutlineEntry[], pageCount: number): Chapter[] {
  return entries.map(({ number, title, page, depth }) => ({
    number,
    title,
    start: page,
    // Until whatever comes next at this level or above, which may be an appendix or a new part.
    end: outline.find((e) => e.page > page && e.depth <= depth)?.page ?? pageCount,
  }));
}

function numberedBookmarks(outline: OutlineEntry[], pageCount: number): Chapter[] {
  const read = (numberOf: (title: string) => number | null) =>
    outline.flatMap((e) => {
      const number = numberOf(e.title);
      return number === null ? [] : [{ ...e, number }];
    });
  let entries = read(chapterHeading);
  if (!entries.length) {
    // "8 Photosynthesis" or "8. Photosynthesis", but not section "8.1".
    const bare = read((title) => toNumber(title.match(/^\s*(\d{1,3})[\s.:)–—-]+\p{L}/u)?.[1] ?? ""));
    const top = Math.min(...bare.map((e) => e.depth));
    entries = bare.filter((e) => e.depth === top);
    if (entries.length < 2) return [];
  }
  const inOrder = longestRise(entries, true);
  // Numbers that keep starting over belong to sections.
  return inOrder.length >= entries.length * 0.6 ? toChapters(inOrder, outline, pageCount) : [];
}

const NOT_A_CHAPTER =
  /^(cover|half.?title|title|copyright|dedication|(brief |table of )?contents|preface|foreword|acknowledg|about|front|back|index|glossary|appendi|references|bibliography|answers|credits|notes)/i;

function namedBookmarks(outline: OutlineEntry[], pageCount: number): Chapter[] {
  const chapters = outline.filter((e) => !NOT_A_CHAPTER.test(e.title.trim()));
  for (const depth of [0, 1]) {
    const entries = chapters.filter((e) => e.depth === depth).map((e) => ({ ...e, number: null }));
    if (entries.length >= 3) return toChapters(entries, outline, pageCount);
  }
  return [];
}

/** Chapters from the headings and running heads printed on the pages. */
function headedChapters(pages: string[]): Chapter[] {
  const seen: { number: number; page: number }[] = [];
  for (const [page, text] of pages.entries()) {
    const lines = text.split("\n").filter((l) => l.trim());
    const at = (i: number) => {
      // Openers often have the number on its own line.
      const line = /^chapter$/i.test(lines[i].trim()) ? `Chapter ${lines[i + 1] ?? ""}` : lines[i];
      return chapterHeading(line);
    };
    const numbers = lines.map((_, i) => at(i));
    if (new Set(numbers.filter((n) => n !== null)).size > 2) continue; // A contents page.
    const number = numbers.find((n, i) => n !== null && (i < 4 || i >= lines.length - 2));
    if (number) seen.push({ number, page });
  }
  const starts: { number: number; page: number }[] = [];
  // Stray mentions of another chapter fall out of the longest run of rising numbers.
  for (const s of longestRise(seen, false)) if (starts.at(-1)?.number !== s.number) starts.push(s);
  return starts.map(({ number, page }, i) => ({
    number,
    title: `Chapter ${number}`,
    start: page,
    end: starts[i + 1]?.page ?? backMatter(pages, page),
  }));
}

function backMatter(pages: string[], after: number): number {
  const at = pages.findIndex((p, i) => i > after && /^\s*(appendix|glossary|index|answers|bibliography)\b/i.test(p));
  return at < 0 ? pages.length : at;
}

function longestRise<T extends { number: number }>(items: T[], strict: boolean): T[] {
  const length: number[] = [];
  const from: number[] = [];
  let best = -1;
  for (let i = 0; i < items.length; i++) {
    length[i] = 1;
    from[i] = -1;
    for (let j = 0; j < i; j++) {
      const rises = strict ? items[j].number < items[i].number : items[j].number <= items[i].number;
      if (rises && length[j] + 1 > length[i]) {
        length[i] = length[j] + 1;
        from[i] = j;
      }
    }
    if (best < 0 || length[i] > length[best]) best = i;
  }
  const out: T[] = [];
  for (let i = best; i >= 0; i = from[i]) out.unshift(items[i]);
  return out;
}
