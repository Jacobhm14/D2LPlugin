// Turns D2L topic files into Claude content blocks.
// PDFs and images go to Claude natively; Word, PowerPoint and HTML are
// converted to text locally first.

import type Anthropic from "@anthropic-ai/sdk";
import JSZip from "jszip";
import { cuesToTranscript, parseCaptions } from "./captions";
import type { FileResult } from "./d2l";

export type SourceBlock = Anthropic.Beta.BetaContentBlockParam;

export interface ExtractedSource {
  title: string;
  /** "pdf" | "image" | "text" */
  kind: "pdf" | "image" | "text";
  blocks: SourceBlock[];
  /** Rough size, for warnings and cost estimates. */
  approxChars: number;
  note?: string;
}

const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_CHARS = 400_000;

export function detectKind(contentType: string, fileName: string | null, url: string | null): string {
  const name = (fileName ?? url ?? "").toLowerCase();
  const ct = contentType.toLowerCase();
  if (ct.includes("pdf") || name.endsWith(".pdf")) return "pdf";
  if (ct.includes("wordprocessingml") || name.endsWith(".docx")) return "docx";
  if (ct.includes("presentationml") || name.endsWith(".pptx")) return "pptx";
  if (ct.includes("html") || /\.html?$/.test(name)) return "html";
  if (ct.includes("text/vtt") || /\.(vtt|srt)$/.test(name)) return "captions";
  if (ct.startsWith("video/") || ct.startsWith("audio/") || /\.(mp4|m4v|mov|webm|avi|wmv|mp3|m4a|wav)$/.test(name)) return "video";
  if (/image\/(png|jpe?g|gif|webp)/.test(ct) || /\.(png|jpe?g|gif|webp)$/.test(name)) return "image";
  if (ct.startsWith("text/") || /\.(txt|md|csv)$/.test(name)) return "text";
  return "unknown";
}

export function htmlToText(html: string): string {
  // DOMParser exists in the side panel; tests use the regex path.
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script,style,noscript").forEach((n) => n.remove());
    doc.querySelectorAll("br,p,div,li,h1,h2,h3,h4,h5,h6,tr").forEach((n) => n.append("\n"));
    return collapse(doc.body?.textContent ?? "");
  }
  return collapse(
    html
      .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, "")
      .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'"),
  );
}

function collapse(s: string): string {
  return s
    .replace(/[ \t ]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

/** Pulls slide text out of a .pptx in slide order. */
export async function pptxToText(buf: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const slides = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)![1]) - Number(b.match(/(\d+)\.xml$/)![1]));
  const parts: string[] = [];
  for (const [i, name] of slides.entries()) {
    const xml = await zip.files[name].async("string");
    const paras = xml.split(/<\/a:p>/).map((p) =>
      [...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => decodeXml(m[1])).join(""),
    );
    const notesName = `ppt/notesSlides/notesSlide${name.match(/(\d+)\.xml$/)![1]}.xml`;
    let notes = "";
    if (zip.files[notesName]) {
      const nx = await zip.files[notesName].async("string");
      notes = [...nx.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => decodeXml(m[1])).join(" ");
    }
    parts.push(
      `--- Slide ${i + 1} ---\n${paras.filter((p) => p.trim()).join("\n")}` +
        (notes.trim() ? `\n[Speaker notes] ${notes.trim()}` : ""),
    );
  }
  return parts.join("\n\n");
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) {
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export function textSource(title: string, text: string, note?: string): ExtractedSource {
  let body = text;
  let n = note;
  if (body.length > MAX_TEXT_CHARS) {
    body = body.slice(0, MAX_TEXT_CHARS);
    n = `${note ? note + " " : ""}Only the first ${MAX_TEXT_CHARS.toLocaleString()} characters were used.`;
  }
  return {
    title,
    kind: "text",
    approxChars: body.length,
    note: n,
    blocks: [
      {
        type: "document",
        source: { type: "text", media_type: "text/plain", data: body || "(empty)" },
        title,
      },
    ],
  };
}

export async function extractSource(title: string, file: FileResult, url: string | null): Promise<ExtractedSource> {
  const kind = detectKind(file.contentType, file.fileName, url);
  switch (kind) {
    case "pdf": {
      if (file.blob.size > MAX_PDF_BYTES) {
        throw new Error(`"${title}" is ${(file.blob.size / 1e6).toFixed(1)} MB, which is over the 20 MB limit for PDFs.`);
      }
      return {
        title,
        kind: "pdf",
        approxChars: file.blob.size,
        blocks: [
          {
            type: "document",
            source: { type: "base64", media_type: "application/pdf", data: await blobToBase64(file.blob) },
            title,
          },
        ],
      };
    }
    case "image": {
      const mt = (file.contentType.match(/image\/(png|jpeg|gif|webp)/)?.[0] ?? "image/png") as
        | "image/png"
        | "image/jpeg"
        | "image/gif"
        | "image/webp";
      return {
        title,
        kind: "image",
        approxChars: file.blob.size,
        blocks: [
          { type: "text", text: `Image: ${title}` },
          { type: "image", source: { type: "base64", media_type: mt, data: await blobToBase64(file.blob) } },
        ],
      };
    }
    case "docx": {
      const mammoth = await import("mammoth");
      const { value } = await mammoth.extractRawText({ arrayBuffer: await file.blob.arrayBuffer() });
      return textSource(title, collapse(value));
    }
    case "pptx":
      return textSource(title, await pptxToText(await file.blob.arrayBuffer()));
    case "html":
      return textSource(title, htmlToText(await file.blob.text()));
    case "text":
      return textSource(title, await file.blob.text());
    case "captions": {
      const cues = parseCaptions(await file.blob.text());
      if (!cues.length) throw new Error(`"${title}" has no captions in it.`);
      return textSource(`${title} (video transcript)`, cuesToTranscript(cues));
    }
    case "video":
      throw new Error(`"${title}" is a video. Open it in D2L, then click Use this video at the top of the Study tab.`);
    default:
      throw new Error(
        `"${title}" is a file type I can't read yet (${file.contentType || "unknown type"}). PDF, Word, PowerPoint, HTML, text, caption files and images work.`,
      );
  }
}
