import { describe, expect, it } from "vitest";
import { cleanTitle, isPlayerUrl, originsToRead, pageKey, videoSources } from "../src/lib/open-page";

describe("open page", () => {
  it("recognizes video pages and embedded players", () => {
    for (const u of [
      "https://www.youtube.com/watch?v=abc",
      "https://www.youtube-nocookie.com/embed/abc",
      "https://mediaspace.kennesaw.edu/media/Lecture+3/1_abc",
      "https://cdnapisec.kaltura.com/p/1/embedPlaykitJs/uiconf_id/2",
      "https://1728581-1.kaf.kaltura.com/browseandembed",
      "https://player.vimeo.com/video/1",
    ]) expect(isPlayerUrl(u), u).toBe(true);
    for (const u of ["https://www.youtube.com/", "https://notkaltura.com/", "https://en.wikipedia.org/wiki/Vimeo", "about:blank"]) {
      expect(isPlayerUrl(u), u).toBe(false);
    }
  });

  it("asks only for the page and its players, unless the frame is the content", () => {
    const frames = ["https://ads.example/x", "https://cdnapisec.kaltura.com/p/1", "about:blank", "https://cdnapisec.kaltura.com/p/2"];
    expect(originsToRead("https://school.edu/a", frames, false)).toEqual(["https://school.edu/*", "https://cdnapisec.kaltura.com/*"]);
    expect(originsToRead("https://school.edu/a", frames, true)).toContain("https://ads.example/*");
  });

  it("can read videos D2L serves from its own domain", () => {
    const frames = ["https://us-east-1.content-service.brightspace.com/x", "https://notbrightspace.com/x"];
    expect(originsToRead("https://school.edu/a", frames, false)).toEqual(["https://school.edu/*", "https://us-east-1.content-service.brightspace.com/*"]);
  });

  it("treats sections of a page as the same page", () => {
    expect(pageKey("https://x.edu/notes#part-2")).toBe("https://x.edu/notes");
  });

  it("cleans up tab titles", () => {
    expect(cleanTitle("Acids and bases - Part 1")).toBe("Acids and bases - Part 1");
    expect(cleanTitle("Lecture 4 - KSU MediaSpace")).toBe("Lecture 4");
    expect(cleanTitle("")).toBe("Untitled page");
  });

  it("makes one transcript per captioned video and says which were left out", () => {
    const cues = [{ start: 0, end: 9, text: "Hello" }];
    const v = { title: null, duration: 10, file: null, cues };
    expect(videoSources("Week 1", [v]).map((s) => s.title)).toEqual(["Week 1 (video transcript)"]);
    const out = videoSources("Week 1", [v, { ...v, cues: [] }, { ...v, title: "Demo", cues: [], file: "WEBVTT\n\n00:01.000 --> 00:09.000\nHi" }]);
    expect(out.map((s) => s.title)).toEqual(["Week 1 (video 1) (video transcript)", "Demo (video transcript)"]);
    expect(out.map((s) => s.note)).toEqual(['1 other video on "Week 1" had no captions and was left out.', undefined]);
  });
});
