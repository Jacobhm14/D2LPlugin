import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gradeShortAnswer } from "../src/lib/claude";
import { DEFAULT_SETTINGS, loadUsage, type ModelId } from "../src/lib/storage";

const question = { question: "Q", modelAnswer: "A", rubric: "R" };
const grade = { verdict: "correct", score: 100, feedback: "Good." };
let sent: Record<string, any>;

/** Answers the next API request with a stream of these text blocks. */
function respond(texts: string[], stopReason: string) {
  const events = [
    {
      type: "message_start",
      message: {
        id: "msg_1", type: "message", role: "assistant", model: "m", content: [],
        stop_reason: null, stop_sequence: null, usage: { input_tokens: 1_000_000, output_tokens: 0 },
      },
    },
    ...texts.flatMap((text, index) => [
      { type: "content_block_start", index, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index, delta: { type: "text_delta", text } },
      { type: "content_block_stop", index },
    ]),
    { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 1_000_000 } },
    { type: "message_stop" },
  ];
  const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    sent = JSON.parse(init.body as string);
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  });
}

const run = (model: ModelId) =>
  gradeShortAnswer({ ...DEFAULT_SETTINGS, connection: "apiKey", apiKey: "test", model }, question, "A");

beforeEach(() => {
  const data: Record<string, unknown> = {};
  vi.stubGlobal("chrome", {
    storage: { local: { get: async (k: string) => ({ [k]: data[k] }), set: async (v: object) => void Object.assign(data, v) } },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("API key requests", () => {
  it.each([
    ["claude-opus-5-6", 24],
    ["claude-sonnet-5-6", 12],
  ] as const)("sends %s and counts its cost", async (model, cost) => {
    respond([JSON.stringify(grade)], "end_turn");
    expect(await run(model)).toEqual(grade);
    expect(sent).toMatchObject({ model, fallbacks: "default", output_config: { effort: "low", format: { type: "json_schema" } } });
    expect((await loadUsage()).costUsd).toBeCloseTo(cost);
  });

  it("reads the last text block when an earlier one is unfinished", async () => {
    respond(['{"verdict": "cor', JSON.stringify(grade)], "end_turn");
    expect(await run("claude-opus-5-6")).toEqual(grade);
  });

  it.each([
    ["refusal", /declined/],
    ["max_tokens", /cut off/],
    ["schema_enforcement_failed", /couldn't be read/],
  ])("explains a %s stop with unfinished JSON", async (stopReason, message) => {
    respond(['{"verdict": "cor'], stopReason);
    await expect(run("claude-opus-5-6")).rejects.toThrow(message);
  });
});
