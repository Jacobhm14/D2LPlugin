// Where textbooks' text is kept: IndexedDB, because it's megabytes per book. Apart from textbooks.ts so the
// background worker can sync books without loading the PDF reader.
import type { Chapter } from "./chapters";
import { locked, writeStamped } from "./storage";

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

export interface StoredText {
  id: string;
  pages: string[];
  labels: (string | null)[] | null;
  /** Missing on books added in older versions. */
  chapters?: Chapter[];
}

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

export const getInfo = (id: string) =>
  transact<TextbookInfo | undefined>("readonly", (tx) => tx.objectStore(BOOKS).get(id));
export const getText = (id: string) => transact<StoredText | undefined>("readonly", (tx) => tx.objectStore(TEXT).get(id));

/** A whole textbook, the way it's synced. */
export interface StoredBook {
  info: TextbookInfo;
  text: StoredText;
}

/** Only stores it. Used for books that arrive from another device; saveTextbook also notes the change. */
export async function putBook({ info, text }: StoredBook): Promise<void> {
  await transact("readwrite", (tx) => {
    tx.objectStore(BOOKS).put(info);
    return tx.objectStore(TEXT).put(text);
  });
}

export async function removeBook(id: string): Promise<void> {
  await transact("readwrite", (tx) => {
    tx.objectStore(BOOKS).delete(id);
    return tx.objectStore(TEXT).delete(id);
  });
}

export const saveTextbook = (book: StoredBook): Promise<void> =>
  locked(async () => {
    await putBook(book);
    await writeStamped("textbooks", book.info.id);
  });

export const deleteTextbook = (id: string): Promise<void> =>
  locked(async () => {
    await removeBook(id);
    await writeStamped("textbooks", id);
  });

