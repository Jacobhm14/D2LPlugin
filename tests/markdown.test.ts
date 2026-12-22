import { describe, expect, it } from "vitest";
import { parseMarkdown, type Block, type List } from "../src/ui/markdown";

/** One line per block or item, indented by depth and numbered the way it's shown. */
function outline(blocks: (Block | string)[], depth = 0): string[] {
  const pad = "  ".repeat(depth);
  return blocks.flatMap((b) => {
    if (typeof b === "string") return [pad + b];
    if (!("items" in b)) return [pad + "#".repeat(b.level) + b.text];
    return b.items.flatMap(([first, ...rest], i) => [
      `${pad}${b.ordered ? `${b.start + i}.` : "-"} ${first}`,
      ...outline(rest as (List | string)[], depth + 1),
    ]);
  });
}
const show = (...lines: string[]) => outline(parseMarkdown(lines.join("\n")));

describe("parseMarkdown", () => {
  it("puts indented bullets under the item above them", () => {
    expect(show("- a", "  - b", "    - c", "  - d", "- e")).toEqual(["- a", "  - b", "    - c", "  - d", "- e"]);
    expect(show("- a", "\t- b", "- c")).toEqual(["- a", "  - b", "- c"]);
  });

  it("keeps counting numbered steps past sub-bullets, blank lines and text", () => {
    expect(show("1. a", "   - x", "   - y", "2. b", "", "3. c")).toEqual(["1. a", "  - x", "  - y", "2. b", "3. c"]);
    expect(show("1. a", "- x", "2. b")).toEqual(["1. a", "- x", "2. b"]);
    expect(show("1. a", "", "Then:", "", "2. b")).toEqual(["1. a", "Then:", "2. b"]);
  });

  it("starts at 1 again for a new list", () => {
    expect(show("1. a", "2. b", "## Next", "1. c")).toEqual(["1. a", "2. b", "##Next", "1. c"]);
  });

  it("keeps indented text with its item, and ends the list at other text", () => {
    expect(show("1. a", "   more", "", "   later", "2. b", "after")).toEqual(["1. a more", "  later", "2. b", "after"]);
  });

  it("reads headings, paragraphs and rules", () => {
    expect(show("# T", "one", "two", "", "three", "---", "- a")).toEqual(["#T", "one two", "three", "- a"]);
  });
});
