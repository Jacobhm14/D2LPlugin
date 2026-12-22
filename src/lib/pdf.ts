// Pulls readable text out of PDFs with pdf.js, page by page, inside this browser.

import type { PDFDocumentProxy } from "pdfjs-dist";
import type { OutlineEntry } from "./chapters";
// Extension pages only run scripts shipped with the extension, so the worker is bundled as a file.
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

interface PdfText {
  /** Title from the PDF's metadata; often missing or junk. */
  title: string | null;
  pages: string[];
  /** Page numbers as printed, from the PDF's own labels; null when it has none. */
  labels: (string | null)[] | null;
  /** The PDF's bookmarks; empty when it has none or they weren't asked for. */
  outline: OutlineEntry[];
}

interface PdfOptions {
  /** Read the bookmarks too. */
  outline?: boolean;
  onProgress?: (page: number, total: number) => void;
  signal?: AbortSignal;
}

// Fonts and glyphs pile up over a long book; dropping them now and then keeps memory flat.
const CLEANUP_EVERY = 100;

/** Reads every page's text. `data` is handed to the pdf.js worker and is empty afterwards. */
export async function extractPdf(data: Uint8Array, { outline, onProgress, signal }: PdfOptions = {}): Promise<PdfText> {
  // Loaded on demand (it's over 1 MB), and the legacy build because it covers older Chrome versions.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  throwIfCancelled(signal);
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({
    data,
    verbosity: 0,
    // Only text is needed: no fonts to draw with, and no WebAssembly, which the extension's CSP blocks.
    disableFontFace: true,
    useSystemFonts: false,
    useWasm: false,
  });
  const stop = () => void task.destroy();
  signal?.addEventListener("abort", stop);
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    const words = new Map<string, number>();
    for (let n = 1; n <= doc.numPages; n++) {
      pages.push(await readPage(doc, n));
      countWords(pages[n - 1], words);
      throwIfCancelled(signal);
      onProgress?.(n, doc.numPages);
      if (n % CLEANUP_EVERY === 0) await doc.cleanup();
    }
    const labels = await doc.getPageLabels().catch(() => null);
    const meta = await doc.getMetadata().catch(() => null);
    const title = (meta?.info as { Title?: unknown } | undefined)?.Title;
    return {
      title: typeof title === "string" ? title : null,
      pages: pages.map((p) => joinHyphens(p, words)),
      labels: usableLabels(labels, doc.numPages),
      outline: outline ? await readOutline(doc) : [],
    };
  } catch (e) {
    throwIfCancelled(signal);
    throw e;
  } finally {
    signal?.removeEventListener("abort", stop);
    await task.destroy();
  }
}

function throwIfCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error("Cancelled.");
}

type Bookmark = Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>[number];

/** Bookmarks that lead to a page, down to the third level: chapters aren't nested deeper. */
async function readOutline(doc: PDFDocumentProxy): Promise<OutlineEntry[]> {
  const entries: OutlineEntry[] = [];
  const walk = async (items: Bookmark[], depth: number) => {
    for (const item of items) {
      const page = await bookmarkPage(doc, item.dest).catch(() => null);
      if (page !== null) entries.push({ title: item.title.replace(/\s+/g, " ").trim(), depth, page });
      if (depth < 2) await walk(item.items ?? [], depth + 1);
    }
  };
  await walk((await doc.getOutline().catch(() => null)) ?? [], 0);
  return entries;
}

async function bookmarkPage(doc: PDFDocumentProxy, dest: Bookmark["dest"]): Promise<number | null> {
  const target: unknown = (typeof dest === "string" ? await doc.getDestination(dest) : dest)?.[0];
  if (typeof target === "number") return target;
  return target ? doc.getPageIndex(target as Parameters<PDFDocumentProxy["getPageIndex"]>[0]) : null;
}

async function readPage(doc: PDFDocumentProxy, n: number): Promise<string> {
  let page;
  let items;
  try {
    page = await doc.getPage(n);
    items = (await page.getTextContent()).items;
  } catch (e) {
    // One broken page shouldn't cost the student the rest of the book. A closed document should stop.
    if (doc.loadingTask.destroyed) throw e;
    return "";
  } finally {
    page?.cleanup();
  }
  return itemsToText(items as TextPiece[]);
}

interface TextPiece {
  str?: string;
  hasEOL?: boolean;
  height?: number;
  transform?: number[];
}

/** Joins text pieces in the PDF's own order, with a blank line where the layout leaves a gap or changes column. */
export function itemsToText(items: TextPiece[]): string {
  let out = "";
  let line = "";
  let lineY: number | null = null;
  let lineHeight = 0;
  let prevY: number | null = null;
  const endLine = () => {
    const text = line.replace(/\s+/g, " ").trim();
    if (text) {
      const drop = prevY === null || lineY === null ? 0 : prevY - lineY;
      if (out) out += drop < 0 || drop > lineHeight * 1.9 ? "\n\n" : "\n";
      out += text;
      prevY = lineY;
    }
    line = "";
    lineY = null;
    lineHeight = 0;
  };
  for (const it of items) {
    if (it.str === undefined) continue; // Marked-content markers carry no text.
    if (it.str.trim()) {
      lineY ??= it.transform?.[5] ?? null;
      lineHeight = Math.max(lineHeight, it.height ?? 0);
    }
    line += it.str;
    if (it.hasEOL) endLine();
  }
  endLine();
  return out;
}

// The look-behind makes the search start at the few hyphens instead of at every word.
const LINE_END_HYPHEN = /(?<=(-?)(\p{L}+))[-\u2010\u00ad]\n{1,2}(\p{Ll}[\p{L}\p{M}]*)(\S*)[ \n]?/gu;

/** Counts words as spelled within lines, including hyphened pairs, for `joinHyphens`. */
export function countWords(page: string, counts = new Map<string, number>()): Map<string, number> {
  for (const w of page.toLowerCase().match(/\p{L}+(-\p{L}+)?/gu) ?? []) counts.set(w, (counts.get(w) ?? 0) + 1);
  return counts;
}

/**
 * Rejoins words split across lines ("photo-/synthesis"). A real hyphen that happens to fall at a line
 * end is kept when the document spells the word that way elsewhere ("well-/known"), or when the word
 * has a hyphen already and joining gives a word seen nowhere else ("over-the-/counter").
 */
export function joinHyphens(page: string, counts: Map<string, number>): string {
  const seen = (word: string) => counts.get(word.toLowerCase()) ?? 0;
  return page
    .replace(LINE_END_HYPHEN, (_m, before: string, start: string, end: string, rest: string) => {
      const joined = seen(start + end);
      const keep = seen(`${start}-${end}`) > joined || (before && !joined);
      return `${keep ? "-" : ""}${end}${rest}\n`;
    })
    .replace(/\u00ad/g, "");
}

/**
 * Page labels worth citing. PDFs without real labels often carry 1..N (which says nothing about the
 * printed number) or scan file names; a label shared by several pages can't be looked up.
 */
export function usableLabels(raw: string[] | null, pageCount: number): (string | null)[] | null {
  if (!raw || raw.length !== pageCount) return null;
  const labels = raw.map((l) => l.trim());
  if (labels.every((l, i) => l === String(i + 1))) return null;
  const count = new Map<string, number>();
  for (const l of labels) count.set(l, (count.get(l) ?? 0) + 1);
  const usable = labels.map((l) => (/^[\p{L}\p{N}][\p{L}\p{N}.\-–]{0,9}$/u.test(l) && count.get(l) === 1 ? l : null));
  const good = usable.filter((l) => l !== null).length;
  return good >= pageCount * 0.8 ? usable : null;
}
