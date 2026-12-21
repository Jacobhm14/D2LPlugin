// Runs Claude requests through the Claude Code installed on this computer, so they count toward the
// Claude plan it's signed in to. native/host.mjs is the other end. No credentials pass through here.
import type { SourceBlock } from "./extract";
import type { ModelId } from "./storage";

const HOST = "com.d2lstudyplanner.claude"; // Keep in sync with native/install.mjs.
// The Claude API rejects requests over 32 MB, and Chrome closes the connection at 64 MiB.
const MAX_REQUEST_CHARS = 32e6;

export class ClaudeError extends Error {}

/** `needs` says which setup step is missing. */
export class PlanSetupError extends ClaudeError {
  constructor(
    readonly needs: "helper" | "claude-code" | "sign-in",
    message: string,
  ) {
    super(message);
  }
}

export interface PlanStatus {
  loggedIn: boolean;
  /** "claude.ai" when signed in with a Claude plan. */
  authMethod: string | null;
  /** e.g. "pro" */
  plan: string | null;
}

export interface PlanRequest {
  model: ModelId;
  effort: "low" | "medium" | "high";
  system: string;
  schema: unknown;
  content: SourceBlock[];
}

export interface PlanResult {
  output: unknown;
  stopReason: string | null;
  usage: { inputTokens: number; outputTokens: number };
}

interface HostError {
  error?: { kind: "failed" | "no-claude" | "signed-out"; message: string };
}

function send<T>(message: { type: string; request?: PlanRequest }, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ClaudeError("Cancelled."));
    const port = chrome.runtime.connectNative(HOST);
    const finish = (settle: () => void) => {
      signal?.removeEventListener("abort", onAbort);
      port.disconnect(); // Ends the helper, and Claude Code with it if it's still running.
      settle();
    };
    const onAbort = () => finish(() => reject(new ClaudeError("Cancelled.")));
    signal?.addEventListener("abort", onAbort);
    port.onMessage.addListener((reply: T & HostError) =>
      finish(() => (reply.error ? reject(toError(reply.error)) : resolve(reply))),
    );
    port.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message ?? "";
      finish(() =>
        reject(
          /not found|forbidden/i.test(reason)
            ? new PlanSetupError("helper", "Connect your Claude plan in Settings first.")
            : new ClaudeError("Lost the connection to Claude Code. Try again."),
        ),
      );
    });
    port.postMessage(message);
  });
}

function toError(e: NonNullable<HostError["error"]>): ClaudeError {
  if (e.kind === "no-claude") return new PlanSetupError("claude-code", "Install Claude Code to use your Claude plan. See Settings.");
  if (e.kind === "signed-out") return new PlanSetupError("sign-in", "Sign in to Claude in Settings first.");
  return new ClaudeError(e.message);
}

export async function getPlanStatus(): Promise<PlanStatus> {
  return (await send<{ status: PlanStatus }>({ type: "status" })).status;
}

/** Opens Claude Code's own sign-in window. Resolves once it's open, not once sign-in is done. */
export async function openPlanSignIn(): Promise<void> {
  await send({ type: "login" });
}

export function runOnPlan(request: PlanRequest, signal?: AbortSignal): Promise<PlanResult> {
  if (JSON.stringify(request).length > MAX_REQUEST_CHARS) {
    return Promise.reject(new ClaudeError("That's too much content for one request. Try selecting fewer files."));
  }
  return send<PlanResult>({ type: "run", request }, signal);
}
