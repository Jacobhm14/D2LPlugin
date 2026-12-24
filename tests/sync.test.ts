import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredBook } from "../src/lib/textbook-store";

/** One browser with the extension. Tests switch between two of them that share a Google Drive. */
interface Device {
  local: Record<string, unknown>;
  session: Record<string, unknown>;
  books: Map<string, StoredBook>;
}
const now = vi.hoisted(() => ({ device: undefined as unknown as Device }));

// There's no IndexedDB here.
vi.mock("../src/lib/textbook-store", () => ({
  listTextbooks: async () => [...now.device.books.values()].map((b) => b.info),
  getInfo: async (id: string) => now.device.books.get(id)?.info,
  getText: async (id: string) => now.device.books.get(id)?.text,
  putBook: async (b: StoredBook) => void now.device.books.set(b.info.id, b),
  removeBook: async (id: string) => void now.device.books.delete(id),
}));

import {
  deletePlan, deleteSet, listMissed, listPlans, listSets, loadAdded, recordMiss, clearMiss, saveAdded, savePlan, saveSet,
  type SavedPlan, type SavedSet,
} from "../src/lib/library";
import { answerSaver, loadWritten } from "../src/lib/progress";
import { clearAllData, locked, saveSettings, DEFAULT_SETTINGS, watchArrivals, watchOwnChanges, writeStamped } from "../src/lib/storage";
import { connect, disconnect, loadSyncState, syncNow } from "../src/lib/sync";

const CLIENT = "123.apps.googleusercontent.com";
const SCOPE = "https://www.googleapis.com/auth/drive.appdata";

// ---------------- A Google Drive ----------------

interface File {
  id: string;
  name: string;
  appProperties: Record<string, string>;
  content: string;
}
let files: Map<string, File>;
let requests: string[];
/** Answers instead of Drive when it returns something. */
let intercept: (method: string, url: URL) => Response | undefined;
let nextFile = 0;

const json = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init);
const uploads = new Map<string, { id?: string; meta: Partial<File> }>();

function store(id: string | undefined, meta: Partial<File> & { parents?: string[] }, content: string) {
  if (id && !files.has(id)) return json({}, { status: 404 });
  if (!id) expect(meta.parents).toEqual(["appDataFolder"]);
  const file = { ...files.get(id ?? ""), id: id ?? `file${nextFile++}`, ...meta, content } as File;
  files.set(file.id, file);
  return json({ id: file.id });
}

async function drive(input: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input);
  const method = init.method ?? "GET";
  requests.push(`${method} ${url.pathname}`);
  expect(new Headers(init.headers).get("Authorization")).toBe("Bearer good");
  const instead = intercept(method, url);
  if (instead) return instead;
  if (url.pathname === "/session") {
    const { id, meta } = uploads.get(url.search)!;
    return store(id, meta, await (init.body as Blob).text());
  }
  if (url.pathname.endsWith("/about")) return json({ user: { emailAddress: "me@example.com" } });
  const id = url.pathname.match(/files\/(.+)$/)?.[1];
  if (url.pathname.startsWith("/upload")) {
    if (url.searchParams.get("uploadType") === "resumable") {
      const session = `?${uploads.size}`;
      uploads.set(session, { id, meta: JSON.parse(init.body as string) });
      return new Response("", { headers: { Location: `https://www.googleapis.com/session${session}` } });
    }
    const boundary = new Headers(init.headers).get("Content-Type")!.split("boundary=")[1];
    const [, meta, content] = (await (init.body as Blob).text()).split(`--${boundary}`).map((p) => p.split("\r\n\r\n")[1]?.trimEnd());
    return store(id, JSON.parse(meta), content);
  }
  if (method === "DELETE") return files.delete(id!) ? new Response(null, { status: 204 }) : json({}, { status: 404 });
  if (id) return files.has(id) ? new Response(files.get(id)!.content) : json({}, { status: 404 });
  expect(url.searchParams.get("spaces")).toBe("appDataFolder");
  // Two pages, so the second one has to be asked for.
  const all = [...files.values()].map(({ content: _, ...f }) => f);
  const half = Math.ceil(all.length / 2);
  return url.searchParams.has("pageToken") ? json({ files: all.slice(half) }) : json({ files: all.slice(0, half), nextPageToken: "2" });
}

// ---------------- Devices ----------------

const listeners = new Set<(c: Record<string, chrome.storage.StorageChange>) => void>();
const area = (which: "local" | "session") => ({
  get: async (key: string) => structuredClone({ [key]: now.device[which][key] }),
  set: async (x: Record<string, unknown>) => {
    const saved = JSON.parse(JSON.stringify(x)) as Record<string, unknown>;
    Object.assign(now.device[which], saved);
    if (which === "local") listeners.forEach((l) => l(Object.fromEntries(Object.entries(saved).map(([k, newValue]) => [k, { newValue }]))));
  },
  remove: async (keys: string | string[]) => [keys].flat().forEach((k) => delete now.device[which][k]),
  getKeys: async () => Object.keys(now.device[which]),
  onChanged: { addListener: (l: never) => listeners.add(l), removeListener: (l: never) => listeners.delete(l) },
});

const newDevice = (): Device => ({ local: {}, session: {}, books: new Map() });
let laptop: Device;
let desktop: Device;
const signIn = vi.fn<(o: { url: string; interactive: boolean }) => Promise<string | undefined>>();
const approve = async ({ url }: { url: string }) => {
  const asked = new URL(url).searchParams;
  return `${asked.get("redirect_uri")}#${new URLSearchParams({ access_token: "good", state: asked.get("state")!, scope: SCOPE, expires_in: "3599" })}`;
};

const on = (d: Device) => void (now.device = d);
/** Syncs a device and leaves it as the current one. */
async function sync(d: Device) {
  on(d);
  await syncNow();
  expect((await loadSyncState()).error).toBeUndefined();
}

beforeEach(async () => {
  files = new Map();
  requests = [];
  intercept = () => undefined;
  listeners.clear();
  signIn.mockReset().mockImplementation(approve);
  vi.stubGlobal("fetch", drive);
  vi.stubGlobal("chrome", {
    storage: { local: area("local"), session: area("session") },
    runtime: { getManifest: () => ({}) },
    identity: { getRedirectURL: () => "https://abc.chromiumapp.org/", launchWebAuthFlow: signIn },
  });
  laptop = newDevice();
  desktop = newDevice();
  on(desktop);
  await connect(CLIENT);
  on(laptop);
  await connect(CLIENT);
});

const set = (id: string, title = id) =>
  ({ id, courseId: 1, courseName: "BIO", topicIds: [], sourceTitles: [], createdAt: "2026-01-01", set: { title } }) as unknown as SavedSet;
const plan = (id: string, overview: string) => ({ id, plan: { overview, blocks: [] } }) as unknown as SavedPlan;
const question = { question: "Why?", options: ["a", "b"], answerIndex: 0, explanation: "", difficulty: "easy" as const };
const added = (text: string) => [{ key: "k", source: { title: "Notes", kind: "text" as const, approxChars: 1, blocks: [{ type: "text" as const, text }] } }];
const book = (id: string, text = "text"): StoredBook => ({
  info: { id, courseId: 1, title: id, fileName: "b.pdf", pageCount: 1, addedAt: "2026-01-01" },
  text: { id, pages: [text], labels: null },
});
const addBook = (b: StoredBook) =>
  locked(async () => {
    now.device.books.set(b.info.id, b);
    await writeStamped("textbooks", b.info.id);
  });

describe("syncing", () => {
  it("brings everything to the other device", async () => {
    await saveSet(set("s1"));
    await saveAdded("s1", added("from a page"));
    await savePlan(plan("2026-01-05", "week"));
    await recordMiss(set("s1"), question, 1);
    const saver = answerSaver(set("s1"));
    saver.type(0, "my answer");
    await saver.flush();
    await writeStampedCollection("tutorSessions", { t1: { id: "t1", turn: 3 } });
    await writeStampedCollection("syllabusDigests", { "1:2": { courseId: 1 } });
    await addBook(book("1:hash"));
    await sync(laptop);
    await sync(desktop);

    expect(await listSets()).toEqual([set("s1")]);
    expect(await loadAdded("s1")).toEqual(added("from a page"));
    expect((await listPlans())[0]).toEqual(plan("2026-01-05", "week"));
    expect(await listMissed()).toMatchObject([{ setId: "s1", missedCount: 1 }]);
    expect((await loadWritten(set("s1"), 1)).answers).toEqual({ 0: { answer: "my answer" } });
    expect(desktop.local.tutorSessions).toEqual({ t1: { id: "t1", turn: 3 } });
    expect(desktop.local.syllabusDigests).toEqual({ "1:2": { courseId: 1 } });
    expect(desktop.books.get("1:hash")).toEqual(book("1:hash"));
  });

  it("keeps settings, the API key and usage on the device", async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, apiKey: "secret" });
    await chrome.storage.local.set({ usage: { requests: 1 } });
    await sync(laptop);
    expect(files.size).toBe(0);
  });

  it("does nothing more once both are the same", async () => {
    await saveSet(set("s1"));
    await sync(laptop);
    await sync(desktop);
    requests = [];
    await sync(laptop);
    await sync(desktop);
    expect(new Set(requests)).toEqual(new Set(["GET /drive/v3/files"]));
  });

  it("combines what two devices had before they were connected", async () => {
    laptop.local.studySets = { a: set("a") };
    laptop.local["addedSources:a"] = added("old");
    laptop.books.set("1:a", book("1:a"));
    desktop.local.studySets = { b: set("b") };
    await sync(laptop);
    await sync(desktop);
    await sync(laptop);
    for (const d of [laptop, desktop]) {
      on(d);
      expect((await listSets()).map((s) => s.id).sort()).toEqual(["a", "b"]);
      expect(await loadAdded("a")).toEqual(added("old"));
      expect([...d.books.keys()]).toEqual(["1:a"]);
    }
  });

  it("deletes on the other device, along with what belongs to the set", async () => {
    await saveSet(set("s1"));
    await saveAdded("s1", added("x"));
    await sync(laptop);
    await sync(desktop);
    await deleteSet("s1");
    await sync(desktop);
    await sync(laptop);
    expect(await listSets()).toEqual([]);
    expect(await loadAdded("s1")).toEqual([]);
    expect([...files.values()].every((f) => f.content === "null")).toBe(true);
  });

  it("deletes everything everywhere, except textbooks and the connection", async () => {
    await saveSet(set("s1"));
    await savePlan(plan("p", "x"));
    await addBook(book("1:a"));
    await sync(laptop);
    await sync(desktop);
    await clearAllData();
    await sync(desktop);
    await sync(laptop);
    expect(await listSets()).toEqual([]);
    expect(await listPlans()).toEqual([]);
    expect(laptop.books.size).toBe(1);
    expect(desktop.books.size).toBe(1);
  });

  it("keeps the latest change, whichever device syncs first", async () => {
    await savePlan(plan("p", "first"));
    await sync(laptop);
    await sync(desktop);
    on(laptop);
    await savePlan(plan("p", "laptop"));
    on(desktop);
    await savePlan(plan("p", "desktop"));
    laptop.local["changed:plans"] = { p: Date.now() + 5000 };
    await sync(laptop);
    await sync(desktop);
    await sync(laptop);
    for (const d of [laptop, desktop]) {
      on(d);
      expect((await listPlans())[0].plan.overview).toBe("laptop");
    }
  });

  it("counts a change as newer than one from a device whose clock is ahead", async () => {
    await savePlan(plan("p", "future"));
    laptop.local["changed:plans"] = { p: Date.now() + 1e9 };
    await sync(laptop);
    await sync(desktop);
    await savePlan(plan("p", "edited after"));
    await sync(desktop);
    await sync(laptop);
    expect((await listPlans())[0].plan.overview).toBe("edited after");
  });

  it("brings back something changed after another device deleted it", async () => {
    await recordMiss(set("s1"), question, 1);
    await sync(laptop);
    await sync(desktop);
    await clearMiss((await listMissed())[0].id);
    await sync(desktop);
    on(laptop);
    laptop.local["changed:missedQuestions"] = Object.fromEntries(
      Object.keys(laptop.local.missedQuestions as object).map((id) => [id, Date.now() + 1000]),
    );
    await recordMiss(set("s1"), question, 1);
    await sync(laptop);
    await sync(desktop);
    expect(await listMissed()).toMatchObject([{ missedCount: 2 }]);
  });

  it("doesn't overwrite something that changed here while it was downloading", async () => {
    await savePlan(plan("p", "remote"));
    await sync(laptop);
    on(desktop);
    let edited: Promise<void> | undefined;
    intercept = (method, url) => {
      if (method === "GET" && /files\/file/.test(url.pathname)) edited ??= savePlan(plan("p", "typed meanwhile"));
      return undefined;
    };
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    await syncNow();
    vi.restoreAllMocks();
    await edited;
    expect((await listPlans())[0].plan.overview).toBe("typed meanwhile");
    signIn.mockImplementation(approve);
  });

  it("settles on one file when both devices added the same item at once", async () => {
    await savePlan(plan("p", "one"));
    await sync(laptop);
    const [f] = files.values();
    files.set("a-copy", { ...f, id: "a-copy", content: JSON.stringify(plan("p", "two")), appProperties: { stamp: String(Number(f.appProperties.stamp) + 1), deleted: "false" } });
    await sync(laptop);
    expect([...files.keys()]).toEqual(["a-copy"]);
    expect((await listPlans())[0].plan.overview).toBe("two");
  });

  it("uploads large items too, and replaces them", async () => {
    const large = "é".repeat(3e6);
    await saveAdded("s1", added(large));
    await sync(laptop);
    await saveAdded("s1", added(`${large}!`));
    await sync(laptop);
    expect(files.size).toBe(1);
    await sync(desktop);
    expect((await loadAdded("s1"))[0].source.blocks).toEqual([{ type: "text", text: `${large}!` }]);
  });

  it("tells open screens what arrived, and doesn't mistake that for a change made here", async () => {
    await saveSet(set("s1"));
    await sync(laptop);
    on(desktop);
    const arrived = vi.fn();
    const own = vi.fn();
    watchArrivals(arrived);
    watchOwnChanges(own);
    await sync(desktop);
    expect(arrived).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "studySets", ids: ["s1"] }));
    expect(own).not.toHaveBeenCalled();
    await deletePlan("none");
    expect(own).not.toHaveBeenCalled();
    await deleteSet("s1");
    expect(own).toHaveBeenCalled();
  });
});

describe("when something goes wrong", () => {
  it("says it's offline, keeps the changes and catches up later", async () => {
    await saveSet(set("s1"));
    vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("Failed to fetch")));
    await syncNow();
    expect((await loadSyncState()).error).toMatch(/back online/);
    vi.stubGlobal("fetch", drive);
    await sync(laptop);
    await sync(desktop);
    expect(await listSets()).toHaveLength(1);
  });

  it("still syncs the rest when one item is refused", async () => {
    await savePlan(plan("a", "a"));
    await savePlan(plan("b", "b"));
    let refused = false;
    intercept = (method) => {
      if (method !== "POST" || refused) return undefined;
      refused = true;
      return json({}, { status: 400 });
    };
    await syncNow();
    expect(files.size).toBe(1);
    expect((await loadSyncState()).error).toMatch(/error 400/);
    await sync(laptop);
    expect(files.size).toBe(2);
  });

  it("says when Drive is full", async () => {
    await saveSet(set("s1"));
    intercept = (method) => (method === "POST" ? json({ error: { errors: [{ reason: "storageQuotaExceeded" }] } }, { status: 403 }) : undefined);
    await syncNow();
    expect((await loadSyncState()).error).toMatch(/Drive is full/);
  });

  it("gets a new token without asking when the old one is refused", async () => {
    let refused = false;
    intercept = () => (refused ? undefined : ((refused = true), json({}, { status: 401 })));
    signIn.mockClear();
    await sync(laptop);
    expect(signIn).toHaveBeenCalledOnce();
    expect(signIn.mock.calls[0][0].interactive).toBe(false);
    const asked = new URL(signIn.mock.calls[0][0].url).searchParams;
    expect(asked.get("login_hint")).toBe("me@example.com");
  });

  it("asks for a new sign-in when Google wants one, and doesn't keep trying", async () => {
    laptop.session = {};
    signIn.mockRejectedValue(new Error("User interaction required."));
    await syncNow();
    expect(await loadSyncState()).toMatchObject({ on: true, needsSignIn: true });
    signIn.mockClear();
    await syncNow();
    expect(signIn).not.toHaveBeenCalled();
    signIn.mockImplementation(approve);
    await connect(CLIENT);
    expect((await loadSyncState()).needsSignIn).toBe(false);
  });

  it("refuses an answer that isn't for this sign-in", async () => {
    signIn.mockResolvedValue(`https://abc.chromiumapp.org/#access_token=good&state=other&scope=${SCOPE}`);
    on(newDevice());
    await expect(connect(CLIENT)).rejects.toThrow(/didn't finish/);
    expect((await loadSyncState()).on).toBe(false);
  });

  it("only talks about setup to people who have to do it", async () => {
    on(newDevice());
    signIn.mockRejectedValue(new Error("The user did not approve access."));
    await expect(connect(CLIENT)).rejects.toThrow(/check the client ID/);
    chrome.runtime.getManifest = () => ({ update_url: "https://clients2.google.com/service/update2/crx" }) as chrome.runtime.Manifest;
    await expect(connect(CLIENT)).rejects.toThrow(/^Google sign-in didn't finish\. Try again\.$/);
  });

  it("stops part-way when syncing is turned off", async () => {
    for (let i = 0; i < 20; i++) await savePlan(plan(`p${i}`, "x"));
    let off: Promise<void> | undefined;
    intercept = (method) => {
      if (method === "POST") off ??= disconnect();
      return undefined;
    };
    await syncNow();
    await off;
    expect(files.size).toBeLessThan(20);
    const state = await loadSyncState();
    expect(state.on).toBe(false);
    expect(state.lastSynced).toBeUndefined();
    expect(state.error).toBeUndefined();
  });

  it("leaves everything in place when syncing is turned off", async () => {
    await saveSet(set("s1"));
    await sync(laptop);
    await disconnect();
    requests = [];
    await syncNow();
    expect(requests).toEqual([]);
    expect(await listSets()).toHaveLength(1);
    expect(files.size).toBe(1);
    expect(await loadSyncState()).toMatchObject({ on: false, clientId: CLIENT });
  });
});

/** What the tutor and planner store, without going through them. */
const writeStampedCollection = (name: "tutorSessions" | "syllabusDigests", items: Record<string, unknown>) =>
  locked(() => writeStamped(name, Object.keys(items)[0], { [name]: items }));
