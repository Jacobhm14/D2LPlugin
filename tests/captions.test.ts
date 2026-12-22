import { describe, expect, it } from "vitest";
import { coverageNote, cuesToTranscript, formatTime, parseCaptions } from "../src/lib/captions";
import { extractSource } from "../src/lib/extract";

const vtt = `WEBVTT
Kind: captions

NOTE made by a machine

intro
00:01.500 --> 00:04.000 align:start position:0%
<v Dr. Lee>Welcome to <c.yellow>week 3</c> &amp; buffers

00:00:04.000 --> 00:00:07.250
today we cover pKa

01:02:03.000 --> 01:02:05.000
See you Thursday
`;
const srt = "﻿1\r\n00:00:01,000 --> 00:00:03,500\r\nFirst line\r\nsecond line\r\n\r\n2\r\n00:01:10,000 --> 00:01:12,000\r\nNext topic\r\n";

describe("captions", () => {
  it("reads WebVTT, with or without hours, speakers and styling", () => {
    expect(parseCaptions(vtt)).toEqual([
      { start: 1.5, end: 4, text: "Dr. Lee: Welcome to week 3 & buffers" },
      { start: 4, end: 7.25, text: "today we cover pKa" },
      { start: 3723, end: 3725, text: "See you Thursday" },
    ]);
  });

  it("reads SRT with Windows line endings", () => {
    expect(parseCaptions(srt)).toEqual([
      { start: 1, end: 3.5, text: "First line\nsecond line" },
      { start: 70, end: 72, text: "Next topic" },
    ]);
  });

  it("returns nothing for other files", () => {
    expect(parseCaptions("<html>Sign in</html>")).toEqual([]);
  });

  it("groups cues into timed paragraphs and drops lines repeated by live captions", () => {
    const cues = [
      { start: 0, end: 2, text: "so the" },
      { start: 2, end: 4, text: "so the\nderivative of x" },
      { start: 4, end: 6, text: "derivative of x\nis one" },
      { start: 61, end: 63, text: "next" },
    ];
    expect(cuesToTranscript(cues)).toBe("[0:00] so the derivative of x is one\n\n[1:01] next");
  });

  it("formats times", () => {
    expect([formatTime(5), formatTime(754), formatTime(3754)]).toEqual(["0:05", "12:34", "1:02:34"]);
  });

  it("warns only when captions miss much of the video", () => {
    const cues = [{ start: 0, end: 60, text: "a" }];
    expect(coverageNote("Lecture", cues, 600)).toBe('The captions for "Lecture" only cover 0:00 to 1:00 of 10:00.');
    expect(coverageNote("Lecture", cues, 65)).toBeUndefined();
    expect(coverageNote("Lecture", cues, null)).toBeUndefined();
  });

  it("accepts a caption file added by hand, and explains video files", async () => {
    const file = (name: string, body: string, contentType = "") => ({ blob: new Blob([body]), contentType, fileName: name });
    const source = await extractSource("week3.srt", file("week3.srt", srt), null);
    expect(source).toMatchObject({ title: "week3.srt (video transcript)", blocks: [{ source: { data: "[0:01] First line second line\n\n[1:10] Next topic" } }] });
    await expect(extractSource("empty.vtt", file("empty.vtt", "WEBVTT"), null)).rejects.toThrow(/no captions/);
    await expect(extractSource("Lecture", file("a.mp4", "", "video/mp4"), null)).rejects.toThrow(/is a video/);
  });
});
