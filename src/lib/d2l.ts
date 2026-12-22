// Minimal Brightspace (Valence) client that rides on the student's existing
// browser session. No app key or admin approval is needed: the extension has
// host permission for the D2L origin, so requests carry the D2L session cookie.
// If a direct request is rejected, we fall back to running the same fetch
// inside an open D2L tab (a same-origin request).

export class D2LAuthError extends Error {
  constructor(message = "Not signed in to D2L. Open D2L in a tab, sign in, then try again.") {
    super(message);
    this.name = "D2LAuthError";
  }
}

export interface Course {
  id: number;
  name: string;
  code: string;
  startDate: string | null;
  endDate: string | null;
  lastAccessed: string | null;
  isActive: boolean;
}

export interface Topic {
  id: number;
  title: string;
  url: string | null;
  type: "File" | "Link" | string;
  dueDate: string | null;
  startDate: string | null;
  endDate: string | null;
  /** Module titles from the root down to this topic's parent. */
  path: string[];
}

export interface ContentModule {
  id: number;
  title: string;
  modules: ContentModule[];
  topics: Topic[];
}

export interface DueItem {
  courseId: number;
  name: string;
  type: string;
  dueDate: string | null;
  endDate: string | null;
  completed: boolean;
  url: string | null;
}

export interface CalendarEvent {
  courseId: number;
  courseName: string;
  title: string;
  description: string;
  start: string;
  end: string;
  allDay: boolean;
}

export interface FileResult {
  blob: Blob;
  contentType: string;
  fileName: string | null;
}

// ---- raw API shapes (only the fields we use) ----

interface RawVersion {
  ProductCode: string;
  LatestVersion: string;
}

interface RawEnrollment {
  OrgUnit: { Id: number; Name: string; Code: string | null; Type: { Id: number } };
  Access: {
    IsActive: boolean;
    CanAccess: boolean;
    StartDate: string | null;
    EndDate: string | null;
    LastAccessed: string | null;
  };
}

interface RawTopic {
  TopicId: number;
  Identifier?: string;
  Title: string;
  Url: string | null;
  TypeIdentifier: string;
  DueDateTime?: string | null;
  StartDateTime?: string | null;
  EndDateTime?: string | null;
  IsHidden?: boolean;
}

interface RawModule {
  ModuleId: number;
  Title: string;
  Modules: RawModule[];
  Topics: RawTopic[];
  IsHidden?: boolean;
}

interface RawScheduledItem {
  OrgUnitId: number;
  ItemName: string;
  ItemType: number | string;
  ItemUrl?: string | null;
  DueDate: string | null;
  EndDate: string | null;
  DateCompleted?: string | null;
  CompletionType?: number;
}

interface RawEvent {
  OrgUnitId: number;
  OrgUnitName?: string;
  Title: string;
  Description?: string;
  StartDateTime: string;
  EndDateTime: string;
  IsAllDayEvent: boolean;
}

// ---- pure helpers (unit-tested) ----

export function parseToc(raw: { Modules: RawModule[] }): ContentModule[] {
  const walk = (m: RawModule, path: string[]): ContentModule => {
    const here = [...path, m.Title];
    return {
      id: m.ModuleId,
      title: m.Title,
      modules: (m.Modules ?? []).filter((x) => !x.IsHidden).map((x) => walk(x, here)),
      topics: (m.Topics ?? [])
        .filter((t) => !t.IsHidden)
        .map((t) => ({
          id: t.TopicId,
          title: t.Title,
          url: t.Url,
          type: t.TypeIdentifier,
          dueDate: t.DueDateTime ?? null,
          startDate: t.StartDateTime ?? null,
          endDate: t.EndDateTime ?? null,
          path: here,
        })),
    };
  };
  return (raw.Modules ?? []).filter((m) => !m.IsHidden).map((m) => walk(m, []));
}

export function flattenTopics(modules: ContentModule[]): Topic[] {
  const out: Topic[] = [];
  const walk = (m: ContentModule) => {
    out.push(...m.topics);
    m.modules.forEach(walk);
  };
  modules.forEach(walk);
  return out;
}

const SYLLABUS_RE = /syllab|course\s*(schedule|calendar|outline)|schedule|calendar|tentative/i;

/** Topics that look like a syllabus or course schedule, best guesses first. */
export function findSyllabusTopics(modules: ContentModule[]): Topic[] {
  const score = (t: Topic) =>
    (/syllab/i.test(t.title) ? 4 : 0) +
    (/schedule|calendar/i.test(t.title) ? 3 : 0) +
    (t.path.some((p) => /syllab|start here|course info|overview/i.test(p)) ? 1 : 0);
  return flattenTopics(modules)
    .filter((t) => t.type === "File" && (SYLLABUS_RE.test(t.title) || score(t) > 0))
    .sort((a, b) => score(b) - score(a))
    .slice(0, 5);
}

/**
 * Parses a content URL: /d2l/le/content/123/viewContent/456/View, its fullscreen version, or
 * /d2l/le/lessons/123/topics/456 in the newer content view.
 */
export function parseContentUrl(url: string): { courseId: number; topicId: number | null } | null {
  const m =
    url.match(/\/d2l\/le\/content\/(\d+)(?:\/(?:viewContent|fullscreen)\/(\d+))?/) ??
    url.match(/\/d2l\/le\/lessons\/(\d+)(?:\/topics\/(\d+))?/);
  if (m) return { courseId: Number(m[1]), topicId: m[2] ? Number(m[2]) : null };
  const home = url.match(/\/d2l\/home\/(\d+)/);
  if (home) return { courseId: Number(home[1]), topicId: null };
  return null;
}

export function pickVersion(versions: RawVersion[], product: string, fallback: string): string {
  return versions.find((v) => v.ProductCode === product)?.LatestVersion ?? fallback;
}

function fileNameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (star) return decodeURIComponent(star[1]);
  const plain = header.match(/filename="?([^";]+)"?/i);
  return plain ? plain[1] : null;
}

// ---- client ----

type TabFetchResult =
  | { ok: true; status: number; contentType: string; disposition: string | null; base64: string }
  | { ok: false; status: number };

export class D2LClient {
  private versions: { lp: string; le: string } | null = null;

  constructor(public readonly origin: string) {}

  private async directFetch(path: string): Promise<Response> {
    return fetch(this.origin + path, { credentials: "include", headers: { Accept: "*/*" } });
  }

  /** Runs the fetch inside an open D2L tab so it is same-origin. */
  private async tabFetch(path: string): Promise<FileResult & { status: number }> {
    const tabs = await chrome.tabs.query({ url: this.origin + "/*" });
    const tab = tabs.find((t) => t.id !== undefined);
    if (!tab?.id) throw new D2LAuthError();
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [path],
      func: async (p: string): Promise<TabFetchResult> => {
        const r = await fetch(p, { credentials: "include" });
        if (!r.ok) return { ok: false, status: r.status };
        const buf = new Uint8Array(await r.arrayBuffer());
        let bin = "";
        for (let i = 0; i < buf.length; i += 0x8000) {
          bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        }
        return {
          ok: true,
          status: r.status,
          contentType: r.headers.get("content-type") ?? "",
          disposition: r.headers.get("content-disposition"),
          base64: btoa(bin),
        };
      },
    });
    const out = res?.result as TabFetchResult | undefined;
    if (!out || !out.ok) {
      const status = out?.status ?? 0;
      if (status === 401 || status === 403) throw new D2LAuthError();
      throw new Error(`D2L request failed (${status}) for ${path}`);
    }
    const bytes = Uint8Array.from(atob(out.base64), (c) => c.charCodeAt(0));
    return {
      status: out.status,
      blob: new Blob([bytes], { type: out.contentType }),
      contentType: out.contentType,
      fileName: fileNameFromDisposition(out.disposition),
    };
  }

  private async request(path: string): Promise<FileResult> {
    let res: Response | null = null;
    try {
      res = await this.directFetch(path);
    } catch {
      res = null;
    }
    // D2L redirects unauthenticated requests to the login page (HTML) or returns 401/403.
    const looksUnauthed =
      !res ||
      res.status === 401 ||
      res.status === 403 ||
      (res.redirected && /login/i.test(res.url));
    if (looksUnauthed) {
      const r = await this.tabFetch(path);
      return r;
    }
    if (!res!.ok) throw new Error(`D2L request failed (${res!.status}) for ${path}`);
    const blob = await res!.blob();
    return {
      blob,
      contentType: res!.headers.get("content-type") ?? blob.type,
      fileName: fileNameFromDisposition(res!.headers.get("content-disposition")),
    };
  }

  private async json<T>(path: string): Promise<T> {
    let r = await this.request(path);
    if (!/json/i.test(r.contentType)) {
      // Login page HTML can come back as 200 text/html when the session cookie
      // wasn't sent. Retry once from inside a D2L tab before giving up.
      r = await this.tabFetch(path);
      if (!/json/i.test(r.contentType)) throw new D2LAuthError();
    }
    return JSON.parse(await r.blob.text()) as T;
  }

  async getVersions(): Promise<{ lp: string; le: string }> {
    if (this.versions) return this.versions;
    const raw = await this.json<RawVersion[]>("/d2l/api/versions/");
    this.versions = { lp: pickVersion(raw, "lp", "1.46"), le: pickVersion(raw, "le", "1.74") };
    return this.versions;
  }

  async whoAmI(): Promise<{ firstName: string; lastName: string }> {
    const { lp } = await this.getVersions();
    const r = await this.json<{ FirstName: string; LastName: string }>(`/d2l/api/lp/${lp}/users/whoami`);
    return { firstName: r.FirstName, lastName: r.LastName };
  }

  async getCourses(): Promise<Course[]> {
    const { lp } = await this.getVersions();
    const out: Course[] = [];
    let bookmark = "";
    for (let page = 0; page < 20; page++) {
      const q = `orgUnitTypeId=3${bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ""}`;
      const r = await this.json<{
        PagingInfo: { Bookmark: string; HasMoreItems: boolean };
        Items: RawEnrollment[];
      }>(`/d2l/api/lp/${lp}/enrollments/myenrollments/?${q}`);
      for (const e of r.Items) {
        if (!e.Access.CanAccess) continue;
        out.push({
          id: e.OrgUnit.Id,
          name: e.OrgUnit.Name,
          code: e.OrgUnit.Code ?? "",
          startDate: e.Access.StartDate,
          endDate: e.Access.EndDate,
          lastAccessed: e.Access.LastAccessed,
          isActive: e.Access.IsActive,
        });
      }
      if (!r.PagingInfo.HasMoreItems) break;
      bookmark = r.PagingInfo.Bookmark;
    }
    return out;
  }

  async getToc(courseId: number): Promise<ContentModule[]> {
    const { le } = await this.getVersions();
    const raw = await this.json<{ Modules: RawModule[] }>(`/d2l/api/le/${le}/${courseId}/content/toc`);
    return parseToc(raw);
  }

  async getTopicFile(courseId: number, topicId: number): Promise<FileResult> {
    const { le } = await this.getVersions();
    return this.request(`/d2l/api/le/${le}/${courseId}/content/topics/${topicId}/file`);
  }

  /** Items with due/end dates across the given courses within a window. */
  async getDueItems(courseIds: number[], start: Date, end: Date): Promise<DueItem[]> {
    const { le } = await this.getVersions();
    const out: DueItem[] = [];
    let next: string | null =
      `/d2l/api/le/${le}/content/myItems/due/?orgUnitIdsCSV=${courseIds.join(",")}` +
      `&startDateTime=${start.toISOString()}&endDateTime=${end.toISOString()}`;
    for (let page = 0; next && page < 20; page++) {
      const r: { Objects: RawScheduledItem[]; Next: string | null } = await this.json(next);
      for (const i of r.Objects) {
        out.push({
          courseId: i.OrgUnitId,
          name: i.ItemName,
          type: String(i.ItemType),
          dueDate: i.DueDate,
          endDate: i.EndDate,
          completed: !!i.DateCompleted,
          url: i.ItemUrl ?? null,
        });
      }
      next = r.Next ? r.Next.replace(this.origin, "") : null;
    }
    return out;
  }

  async getCalendarEvents(courseIds: number[], start: Date, end: Date): Promise<CalendarEvent[]> {
    const { le } = await this.getVersions();
    const out: CalendarEvent[] = [];
    let next: string | null =
      `/d2l/api/le/${le}/calendar/events/myEvents/?orgUnitIdsCSV=${courseIds.join(",")}` +
      `&startDateTime=${start.toISOString()}&endDateTime=${end.toISOString()}`;
    for (let page = 0; next && page < 20; page++) {
      const r: { Objects: RawEvent[]; Next: string | null } = await this.json(next);
      for (const e of r.Objects) {
        out.push({
          courseId: e.OrgUnitId,
          courseName: e.OrgUnitName ?? "",
          title: e.Title,
          description: (e.Description ?? "").slice(0, 500),
          start: e.StartDateTime,
          end: e.EndDateTime,
          allDay: e.IsAllDayEvent,
        });
      }
      next = r.Next ? r.Next.replace(this.origin, "") : null;
    }
    return out;
  }
}
