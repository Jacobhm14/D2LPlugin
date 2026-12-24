import { useEffect, useId, useRef, useState } from "preact/hooks";
import { CLIENT_ID, hasOwnAddress, redirectAddress } from "../lib/google";
import { connect, disconnect, syncNow, type SyncState } from "../lib/sync";
import { errorMessage } from "./hooks";
import { Icon } from "./parts";
import { useSyncProgress, useSyncState } from "./useSync";

const SETUP_STEPS = "https://github.com/Jacobhm14/D2LPlugin#sync-between-devices";

/** Settings > Memory: keeps saved work the same on the student's devices, through their Google Drive. */
export function SyncSection() {
  const state = useSyncState();
  const section = useRef<HTMLElement>(null);

  // Turning it on or off swaps what's here, so keep keyboard users in place.
  const on = state?.on;
  const wasOn = useRef(on);
  useEffect(() => {
    const swapped = wasOn.current !== undefined && wasOn.current !== on;
    wasOn.current = on;
    if (swapped && document.activeElement === document.body) section.current?.focus({ preventScroll: true });
  }, [on]);

  return (
    <section ref={section} class="section" tabIndex={-1} style={{ outline: "none" }}>
      <h3>Sync between devices</h3>
      {state && (state.on ? <Syncing state={state} /> : <Setup clientId={state.clientId} />)}
    </section>
  );
}

function Setup({ clientId }: { clientId: string }) {
  const [id, setId] = useState(CLIENT_ID || clientId);
  const [error, setError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();

  async function signIn() {
    if (!id.trim().endsWith(".apps.googleusercontent.com")) {
      setError("Enter the client ID from Google. It ends with .apps.googleusercontent.com");
      input.current?.focus();
      return;
    }
    setError(null);
    setSigningIn(true);
    try {
      // This view goes away once the student is signed in, while the first sync is still running.
      await connect(id.trim());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSigningIn(false);
    }
  }

  return (
    <>
      <p class="muted">
        Your study sets, quiz progress, tutoring sessions, plans, added files and textbooks are kept the same on every device with
        this extension, in a private folder in your Google Drive.
      </p>
      {!CLIENT_ID && (
        <p>
          To set this up, Google needs a client ID for the extension. You create it once and use it on all your devices.{" "}
          <a href={SETUP_STEPS} target="_blank" rel="noreferrer">
            See how to create a client ID
          </a>
        </p>
      )}
      {hasOwnAddress() && <OwnAddress />}
      <form
        class="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void signIn();
        }}
      >
        {!CLIENT_ID && (
          <label class="field">
            <span>Google client ID</span>
            <input
              ref={input}
              type="text"
              autocomplete="off"
              spellcheck={false}
              value={id}
              placeholder="…apps.googleusercontent.com"
              aria-describedby={error ? errorId : undefined}
              onInput={(e) => {
                setId(e.currentTarget.value);
                setError(null);
              }}
            />
          </label>
        )}
        {error && (
          <p id={errorId} class="error wrap-anywhere" role="alert">
            {error}
          </p>
        )}
        <button type="submit" class="primary start" disabled={signingIn}>
          {signingIn ? "Signing in…" : "Sign in with Google"}
        </button>
      </form>
    </>
  );
}

/** For copies loaded from a folder. Google only signs in extensions whose address it has been given. */
function OwnAddress() {
  const [copied, setCopied] = useState(false);
  const address = redirectAddress();
  return (
    <>
      <p>
        This copy was loaded from a folder, so it has its own address. Before you sign in for the first time, add it to the Google
        client's "Authorized redirect URIs".
      </p>
      <div class="row">
        <code class="command grow">{address}</code>
        <button
          class="secondary"
          onClick={async () => {
            await navigator.clipboard.writeText(address);
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy address"}
        </button>
      </div>
    </>
  );
}

function Syncing({ state }: { state: SyncState }) {
  const progress = useSyncProgress();
  /** Asked for here. It may have to wait for a sync in another window, which `progress` doesn't show. */
  const [busy, setBusy] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const { email, needsSignIn, lastSynced } = state;
  const syncing = !!progress || (busy && !needsSignIn);
  const error = signInError ?? state.error;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setSignInError(null);
    try {
      await action();
    } catch (e) {
      setSignInError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  let status = lastSynced && `Last synced ${friendlyTime(lastSynced)}`;
  if (syncing) status = progress?.total ? `Syncing ${progress.done} of ${progress.total}…` : "Syncing…";

  return (
    <>
      {needsSignIn ? (
        <p class="wrap-anywhere">Syncing with {email} is paused.</p>
      ) : (
        <p class="confirmed">
          <Icon name="check" />
          <span class="wrap-anywhere">Syncing with {email}</span>
        </p>
      )}
      <p class="small muted" role="status" hidden={!status}>
        {status}
      </p>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <div class="row">
        {needsSignIn ? (
          <button class="primary" disabled={busy} onClick={() => run(() => connect(CLIENT_ID || state.clientId))}>
            {busy ? "Signing in…" : "Sign in to Google again"}
          </button>
        ) : (
          <button class="secondary" disabled={syncing} onClick={() => run(syncNow)}>
            Sync now
          </button>
        )}
        <button class="quiet" onClick={() => void disconnect()}>
          Stop syncing
        </button>
      </div>
      <p class="small muted">
        Settings and your API key aren't synced. If you change the same thing on two devices before they sync, the latest change is
        kept.
      </p>
    </>
  );
}

function friendlyTime(iso: string): string {
  const d = new Date(iso);
  const day = d.toDateString() === new Date().toDateString() ? "today" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${day} at ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}
