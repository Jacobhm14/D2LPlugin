import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { getPlanStatus, openPlanSignIn, PlanSetupError, type PlanStatus } from "../lib/claude-code";
import { errorMessage } from "./hooks";
import { Icon } from "./parts";

type State = { status: PlanStatus } | { needs: PlanSetupError["needs"] } | { error: string } | null;

/** Shows whether the user's Claude plan is connected, and the next step if it isn't. */
export function PlanConnection() {
  const [state, setState] = useState<State>(null);
  const [signInOpened, setSignInOpened] = useState(false);
  const [copied, setCopied] = useState(false);
  const command = `npm run connect ${chrome.runtime.id}`;

  async function check() {
    setState(null);
    try {
      const status = await getPlanStatus();
      setState(status.loggedIn ? { status } : { needs: "sign-in" });
    } catch (e) {
      setState(e instanceof PlanSetupError ? { needs: e.needs } : { error: errorMessage(e) });
    }
  }
  useEffect(() => void check(), []);

  async function signIn() {
    try {
      await openPlanSignIn();
      setSignInOpened(true);
    } catch (e) {
      setState({ error: errorMessage(e) });
    }
  }

  let body: ComponentChildren;
  if (!state) {
    body = <p class="small muted">Checking your Claude plan…</p>;
  } else if ("error" in state) {
    body = <p class="error">{state.error}</p>;
  } else if ("status" in state) {
    const { authMethod, plan } = state.status;
    body =
      authMethod === "claude.ai" ? (
        <p class="confirmed">
          <Icon name="check" />
          Connected to your Claude {plan ? plan[0].toUpperCase() + plan.slice(1) : ""} plan
        </p>
      ) : (
        <p class="error">
          Claude Code is signed in, but not with a Claude plan, so requests may be billed separately. To switch, run{" "}
          <code>claude auth login</code> in a terminal and remove any <code>ANTHROPIC_API_KEY</code> variable.
        </p>
      );
  } else if (state.needs === "helper") {
    body = (
      <>
        <p>Claude isn't connected yet. Open a terminal in this extension's project folder and run:</p>
        <div class="row">
          <code class="command grow">{command}</code>
          <button
            class="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(command);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy command"}
          </button>
        </div>
      </>
    );
  } else if (state.needs === "claude-code") {
    body = (
      <p>
        Your plan is used through Claude Code, which isn't installed yet.{" "}
        <a href="https://code.claude.com/docs/en/setup" target="_blank" rel="noreferrer">
          Install Claude Code
        </a>
        , then check again.
      </p>
    );
  } else {
    body = (
      <>
        <p>
          {signInOpened
            ? "Finish signing in with the window that opened, then check again."
            : "Sign in with the Claude account that has your plan. Claude Code handles the sign-in; this extension never sees it."}
        </p>
        <button class="primary start" onClick={signIn}>
          Sign in to Claude
        </button>
      </>
    );
  }

  return (
    <div class="stack">
      {body}
      <button class="secondary start" disabled={!state} onClick={check}>
        Check connection
      </button>
    </div>
  );
}
