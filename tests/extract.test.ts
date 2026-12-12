import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { detectKind, htmlToText, pptxToText } from "../src/lib/extract";

describe("extract", () => {
  it("detects file kinds from content type or name", () => {
    expect(detectKind("application/pdf", null, null)).toBe("pdf");
    expect(detectKind("application/octet-stream", "Notes.DOCX", null)).toBe("docx");
    expect(detectKind("", null, "/content/ch1.pptx")).toBe("pptx");
    expect(detectKind("text/html; charset=utf-8", null, null)).toBe("html");
    expect(detectKind("image/jpeg", null, null)).toBe("image");
    expect(detectKind("application/zip", "a.zip", null)).toBe("unknown");
  });

  it("strips HTML to readable text", () => {
    const t = htmlToText("<html><style>p{}</style><body><h1>Title</h1><p>One &amp; two</p><script>x()</script><ul><li>a</li><li>b</li></ul></body></html>");
    expect(t).toContain("Title");
    expect(t).toContain("One & two");
    expect(t).not.toContain("x()");
    expect(t).not.toContain("p{}");
  });

  it("pulls slide text and speaker notes from pptx in slide order", async () => {
    const zip = new JSZip();
    const slide = (txt: string) => `<p:sld><a:p><a:r><a:t>${txt}</a:t></a:r></a:p><a:p><a:r><a:t>Second &amp; line</a:t></a:r></a:p></p:sld>`;
    zip.file("ppt/slides/slide2.xml", slide("Beta"));
    zip.file("ppt/slides/slide10.xml", slide("Gamma"));
    zip.file("ppt/slides/slide1.xml", slide("Alpha"));
    zip.file("ppt/notesSlides/notesSlide1.xml", "<a:t>Remember this</a:t>");
    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const text = await pptxToText(buf);
    expect(text.indexOf("Alpha")).toBeLessThan(text.indexOf("Beta"));
    expect(text.indexOf("Beta")).toBeLessThan(text.indexOf("Gamma"));
    expect(text).toContain("Second & line");
    expect(text).toContain("[Speaker notes] Remember this");
  });
});
