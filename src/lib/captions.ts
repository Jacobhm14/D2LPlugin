// Turns video captions (WebVTT, SRT or cues read from a player) into a transcript Claude can use.

export interface Cue {
  /** Seconds from the start of the video. */
  start: number;
  end: number;
  text: string;
}

const TIMING = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;

/** Reads WebVTT or SRT. Returns an empty list for anything else. */
export function parseCaptions(raw: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/)) {
    const lines = block.split("\n");
    const at = lines.findIndex((l) => TIMING.test(l));
    if (at < 0) continue;
    const m = lines[at].match(TIMING)!;
    const text = lines.slice(at + 1).map(cleanLine).filter(Boolean).join("\n");
    if (text) cues.push({ start: seconds(m, 1), end: seconds(m, 5), text });
  }
  return cues;
}

function seconds(m: RegExpMatchArray, i: number): number {
  return Number(m[i] ?? 0) * 3600 + Number(m[i + 1]) * 60 + Number(m[i + 2]) + Number(m[i + 3].padEnd(3, "0")) / 1000;
}

function cleanLine(line: string): string {
  return line
    .replace(/<v(?:\.[^\s>]*)?\s+([^>]+)>/g, "$1: ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&(?:lrm|rlm);/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

/** 754 -> "12:34", 3754 -> "1:02:34" */
export function formatTime(total: number): string {
  const s = Math.max(0, Math.floor(total));
  const h = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(mm).padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}

const PARAGRAPH_SECONDS = 60;

/** Paragraphs of about a minute, each starting with its time, e.g. "[12:34] So the derivative…" */
export function cuesToTranscript(cues: Cue[]): string {
  const paragraphs: { start: number; lines: string[] }[] = [];
  let last = "";
  for (const cue of [...cues].sort((a, b) => a.start - b.start)) {
    // Live captions repeat the previous line while the next one is typed.
    const lines = cue.text
      .split("\n")
      .map((l) => cleanLine(l).replace(/\s+/g, " "))
      .filter((l) => {
        const isNew = !!l && l !== last;
        if (isNew) last = l;
        return isNew;
      });
    if (!lines.length) continue;
    const current = paragraphs.at(-1);
    if (!current || cue.start - current.start >= PARAGRAPH_SECONDS) paragraphs.push({ start: cue.start, lines });
    else current.lines.push(...lines);
  }
  return paragraphs.map((p) => `[${formatTime(p.start)}] ${p.lines.join(" ")}`).join("\n\n");
}

/** Says so when the captions stop well before the video does. Some players load captions as they play. */
export function coverageNote(title: string, cues: Cue[], duration: number | null): string | undefined {
  if (!duration || !Number.isFinite(duration)) return undefined;
  const first = Math.min(...cues.map((c) => c.start));
  const end = Math.max(...cues.map((c) => c.end));
  if (first < duration * 0.2 && end > duration * 0.8) return undefined;
  return `The captions for "${title}" only cover ${formatTime(first)} to ${formatTime(end)} of ${formatTime(duration)}.`;
}
