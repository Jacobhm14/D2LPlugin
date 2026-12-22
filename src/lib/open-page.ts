// Reads what's open in the active tab: a lecture video's captions, a PDF, or a page's text.
// Claude can't watch video, so videos are used through their captions.
import { coverageNote, cuesToTranscript, parseCaptions, type Cue } from "./captions";
import { extractSource, textSource, type ExtractedSource } from "./extract";

export interface OpenTab {
  id: number;
  url: string;
  title: string;
}

// ---- pure helpers (unit-tested) ----

const host = (url: string) => (URL.canParse(url) ? new URL(url).hostname : "");

/** Sites whose pages and embeds are video players. */
export function isPlayerUrl(url: string): boolean {
  const h = host(url);
  if (/(^|\.)youtube(-nocookie)?\.com$/.test(h)) return /^\/(watch|embed\/|live\/)/.test(new URL(url).pathname);
  return /(^|\.)(kaltura|panopto|vimeo|wistia|zoom)\.(com|net|eu|us)$|(^|[.-])mediaspace[.-]/.test(h);
}

/** Online editors draw documents instead of putting their text on the page. */
function isOnlineEditor(url: string): boolean {
  return /(^|\.)(docs\.google\.com|sharepoint\.com|officeapps\.live\.com|onedrive\.live\.com|1drv\.ms)$/.test(host(url));
}

/** Links to different sections of a page share a key. */
export function pageKey(url: string): string {
  return url.replace(/#.*$/, "");
}

/**
 * Sites the extension must be allowed to read: the page and any video player in it. `allFrames` adds
 * every embedded site, for D2L topics that show a link's page in a frame.
 */
export function originsToRead(pageUrl: string, frameUrls: string[], allFrames: boolean): string[] {
  const isD2LFile = (u: string) => /(^|\.)brightspace\.com$/.test(host(u)); // Where D2L serves uploaded videos.
  const urls = [pageUrl, ...frameUrls.filter((u) => allFrames || isPlayerUrl(u) || isD2LFile(u))];
  return [...new Set(urls.filter((u) => u.startsWith("https://")).map((u) => new URL(u).origin + "/*"))];
}

export function cleanTitle(title: string): string {
  return title.replace(/\s+[-|–]\s+[^-|–]*MediaSpace$/i, "").trim() || "Untitled page";
}

// ---- reading ----

interface FrameVideo {
  title: string | null;
  duration: number | null;
  /** A WebVTT or SRT file. */
  file: string | null;
  cues: Cue[];
}

interface FrameContent {
  url: string;
  contentType: string;
  text: string;
  videos: FrameVideo[];
}

/** Runs inside each frame of the page, so it can't use anything from outside its own body. */
async function readFrame(): Promise<FrameContent> {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const poll = async (ready: () => boolean, ms: number) => {
    for (let t = 0; t < ms && !ready(); t += 200) await wait(200);
    return ready();
  };
  const all = <T extends Element>(selector: string): T[] => {
    const out: T[] = [];
    const walk = (root: Document | ShadowRoot) => {
      out.push(...root.querySelectorAll<T>(selector));
      for (const el of root.querySelectorAll("*")) if (el.shadowRoot) walk(el.shadowRoot);
    };
    walk(document);
    return out;
  };
  /** The page's default, else the student's language, else English, else whatever there is. */
  const pick = <T extends { language?: string; default?: boolean }>(tracks: T[]): T[] => {
    const lang = navigator.language.slice(0, 2);
    const score = (t: T) => (t.default ? 4 : 0) + (t.language?.startsWith(lang) ? 2 : 0) + (t.language?.startsWith("en") ? 1 : 0);
    return [...tracks].sort((a, b) => score(b) - score(a));
  };
  const captionFile = async (url: string): Promise<string | null> => {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const body = r.ok ? await r.text() : "";
      return body.includes("-->") ? body : null;
    } catch {
      return null;
    }
  };
  const isCaptions = (t: { kind: string }) => t.kind === "subtitles" || t.kind === "captions";
  const trackFile = async (parents: Element[]): Promise<string | null> => {
    const tags = parents.flatMap((el) => [...el.querySelectorAll("track")]).filter((t) => t.src && isCaptions(t));
    for (const t of pick(tags.map((t) => ({ src: t.src, language: t.srclang, default: t.default })))) {
      const file = await captionFile(t.src);
      if (file) return file;
    }
    return null;
  };
  const length = (v: HTMLMediaElement | null | undefined) => (v && Number.isFinite(v.duration) ? v.duration : null);

  const videos: FrameVideo[] = [];
  const done = new Set<Element>();

  // Kaltura (MediaSpace and its embeds) lists each video's caption files.
  const kaltura = (window as any).KalturaPlayer?.getPlayers?.() ?? {};
  for (const player of Object.values<any>(kaltura)) {
    try {
      const sources = player.sources ?? {};
      for (const c of pick<any>(sources.captions ?? [])) {
        const file = c.url ? await captionFile(c.url) : null;
        if (!file) continue;
        const element = player.getVideoElement?.();
        if (element) done.add(element);
        videos.push({ title: sources.metadata?.name ?? null, duration: sources.duration ?? length(element), file, cues: [] });
        break;
      }
    } catch {
      // A player that isn't ready. Its <video> is tried below.
    }
  }

  const elements = all<HTMLMediaElement>("video, audio");
  for (const v of elements) {
    if (done.has(v)) continue;
    const found: FrameVideo = { title: v.title || v.getAttribute("aria-label"), duration: length(v), file: null, cues: [] };
    // D2L's own player is a web component that takes its <track> elements beside its <video>.
    const root = v.getRootNode();
    found.file = await trackFile([v, ...(root instanceof ShadowRoot ? [root.host] : [])]);
    const tracks = found.file ? [] : [...v.textTracks].filter(isCaptions);
    for (const t of pick(tracks)) {
      const mode = t.mode;
      if (mode === "disabled") t.mode = "hidden"; // Loads the cues without showing them.
      await poll(() => !!t.cues?.length, 3000);
      found.cues = [...(t.cues ?? [])].map((c) => ({ start: c.startTime, end: c.endTime, text: (c as VTTCue).text ?? "" }));
      if (mode === "disabled") t.mode = mode;
      if (found.cues.length) break;
    }
    if (!found.file && !found.cues.length && elements.length === 1) {
      // Players that draw their own captions still have to download them.
      const urls = performance
        .getEntriesByType("resource")
        .map((e) => e.name)
        .filter((u) => /vtt|srt|caption|subtitle|transcript/i.test(u) && !/\.(m?js|css|svg|png|woff2?)(\?|$)/i.test(u));
      for (const url of [...new Set(urls)].slice(0, 5)) {
        found.file = await captionFile(url);
        if (found.file) break;
      }
    }
    const decorative = v.loop || (found.duration !== null && found.duration < 20);
    if (found.file || found.cues.length || !decorative) videos.push(found);
  }

  if (!videos.length) {
    // D2L's player adds its <video> late, but its captions are there from the start.
    for (const parent of new Set(all("track").flatMap((t) => t.parentElement ?? []))) {
      const file = await trackFile([parent]);
      if (file) videos.push({ title: null, duration: null, file, cues: [] });
    }
  }

  const main = document.querySelector<HTMLElement>("main, [role=main], article")?.innerText ?? "";
  const text = main.length > 200 ? main : (document.body?.innerText ?? "");
  return { url: location.href, contentType: document.contentType, text, videos };
}

const FRAME_TIMEOUT = 45_000;

/** Null if the frame can't be scripted (such as the browser's PDF viewer) or never answers. */
async function readInFrame(tabId: number, frameId: number): Promise<FrameContent | null> {
  const run = chrome.scripting
    .executeScript({ target: { tabId, frameIds: [frameId] }, world: "MAIN", injectImmediately: true, func: readFrame })
    .then((r) => (r[0]?.result as FrameContent | undefined) ?? null)
    .catch(() => null);
  return Promise.race([run, new Promise<null>((resolve) => setTimeout(() => resolve(null), FRAME_TIMEOUT))]);
}

/** Asks Chrome for access to sites it doesn't have yet. Has to run soon after a click. */
async function allowAccess(origins: string[]): Promise<void> {
  const missing: string[] = [];
  for (const o of origins) if (!(await chrome.permissions.contains({ origins: [o] }))) missing.push(o);
  if (!missing.length) return;
  const names = missing.map((o) => new URL(o.slice(0, -1)).hostname).join(" and ");
  let granted: boolean;
  try {
    granted = await chrome.permissions.request({ origins: missing });
  } catch {
    throw new Error(`Chrome needs your permission to read ${names}. Click the button again.`);
  }
  if (!granted) throw new Error(`To use this page, allow access to ${names} when Chrome asks.`);
}

const NO_CAPTIONS = "Claude reads videos through their captions, and this one has none that can be read.";
const ADD_TRANSCRIPT = "If you can get a transcript or caption file, add it with Add a file below.";

/** One source per captioned video. */
export function videoSources(pageTitle: string, videos: FrameVideo[]): ExtractedSource[] {
  const read = videos
    .map((v) => ({ ...v, cues: v.file ? parseCaptions(v.file) : v.cues }))
    .filter((v) => v.cues.length);
  const skipped = videos.length - read.length;
  const skippedNote = skipped ? `${skipped} other video${skipped > 1 ? "s" : ""} on "${pageTitle}" had no captions and ${skipped > 1 ? "were" : "was"} left out.` : "";
  return read.map((v, i) => {
    const title = v.title?.trim() || (read.length > 1 ? `${pageTitle} (video ${i + 1})` : pageTitle);
    const notes = [coverageNote(title, v.cues, v.duration), i === 0 && skippedNote].filter(Boolean).join(" ");
    return textSource(`${title} (video transcript)`, cuesToTranscript(v.cues), notes || undefined);
  });
}

/**
 * Reads the page in the tab. With `videosOnly`, returns just the transcripts of its videos, for D2L
 * topics whose file is read through D2L. Throws if there's a video that can't be used.
 */
export async function readOpenPage(
  tab: OpenTab,
  opts: { title: string; d2lOrigin: string; videosOnly?: boolean },
): Promise<ExtractedSource[]> {
  const { title, videosOnly = false } = opts;
  const inD2L = new URL(tab.url).origin === opts.d2lOrigin;
  const frames = (await chrome.webNavigation.getAllFrames({ tabId: tab.id })) ?? [];
  const embedded = frames.filter((f) => f.frameId !== 0).map((f) => f.url);
  const editor = !videosOnly && [tab.url, ...(inD2L ? embedded : [])].find(isOnlineEditor);
  if (editor) {
    throw new Error(`Pages on ${host(editor)} can't be read directly. Download it as a PowerPoint, Word or PDF file, then add it with Add a file below.`);
  }
  const origins = originsToRead(tab.url, embedded, inD2L && !videosOnly);
  await allowAccess(origins);

  const isFile = /\.(pdf|pptx|docx)$/i.test(new URL(tab.url).pathname);
  // One frame at a time and only the ones that matter: an ad that never finishes loading would hold up the rest.
  const relevant = frames.filter((f) => f.frameId === 0 || f.url === "about:srcdoc" || origins.some((o) => f.url.startsWith(o.slice(0, -1))));
  const read = isFile ? [] : (await Promise.all(relevant.map((f) => readInFrame(tab.id, f.frameId)))).filter((f) => f !== null);
  const videos = read.flatMap((f) => f.videos);
  const transcripts = videoSources(title, videos);
  if (transcripts.length) return transcripts;

  const players = [tab.url, ...embedded].filter(isPlayerUrl);
  if (players.length || (videos.length && (inD2L || videosOnly))) throw new Error(`${NO_CAPTIONS} ${ADD_TRANSCRIPT}`);
  if (videosOnly) return [];

  if (!inD2L && (isFile || read.every((f) => !/html/.test(f.contentType)))) {
    const res = await fetch(tab.url, { credentials: "include" });
    if (!res.ok) throw new Error(`Couldn't download this file (${res.status}). Save it, then add it with Add a file below.`);
    const blob = await res.blob();
    return [await extractSource(title, { blob, contentType: res.headers.get("content-type") ?? blob.type, fileName: null }, tab.url)];
  }

  // In D2L the page around the frames is only navigation.
  const text = read
    .filter((f) => (inD2L ? f.url.startsWith("https://") && new URL(f.url).origin !== opts.d2lOrigin : f === read[0]))
    .map((f) => f.text.replace(/\n\s*\n\s*\n+/g, "\n\n").trim())
    .join("\n\n");
  if (text.length < 200) throw new Error("No video or readable text was found on this page. If it's still loading, wait a moment and try again.");
  return [textSource(title, text, videos.length ? `The video on "${title}" has no captions, so only the page's text was used.` : undefined)];
}
