// Signs in to Google, and keeps files in the app's own hidden folder in the student's Google Drive.
// Only this extension can open that folder, and it can't open anything else in the Drive.

/**
 * The Google client ID that comes with the extension (README, "Sync between devices"). It isn't a secret.
 * With one here, syncing takes a single click. While it's empty, Settings asks for one.
 */
export const CLIENT_ID: string = "633144558064-34gdfadir583e07lbvcbjo1n68ft1l6g.apps.googleusercontent.com";

const SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const FILES = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
/** The largest upload Google takes in one request. */
const MAX_SINGLE_UPLOAD = 5e6;

export class SignInNeededError extends Error {
  constructor(message = "Sign in to Google again to keep syncing.") {
    super(message);
  }
}

export class DriveError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// ---------------- Sign-in ----------------

/** The address Google sends the student back to. It has to be listed in the OAuth client's settings. */
export const redirectAddress = (): string => chrome.identity.getRedirectURL();

/**
 * Copies from a store all share one address, which is listed already. One loaded from a folder has its own,
 * so whoever loaded it has to list it. Only stores add an update address to the manifest.
 */
export const hasOwnAddress = (): boolean => !chrome.runtime.getManifest().update_url;

interface Token {
  token: string;
  expiresAt: number;
}

export interface SignIn {
  clientId: string;
  /** The account to use, once it's known. */
  email?: string;
}

// Kept in memory only, and shared with the background worker. It's gone when the browser closes.
const TOKEN = "googleToken";
export const forgetToken = (): Promise<void> => chrome.storage.session.remove(TOKEN);

/**
 * Google only gives browser extensions tokens that last an hour. While the student is signed in to Google
 * in this browser, a new one comes without showing anything.
 */
export async function getToken(who: SignIn): Promise<string> {
  const stored = (await chrome.storage.session.get(TOKEN))[TOKEN] as Token | undefined;
  return stored && stored.expiresAt > Date.now() ? stored.token : requestToken(who, false);
}

export async function requestToken({ clientId, email }: SignIn, interactive: boolean): Promise<string> {
  const state = crypto.randomUUID();
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectAddress(),
    response_type: "token",
    scope: SCOPE,
    state,
    prompt: interactive ? "select_account" : "none",
    ...(email && { login_hint: email }),
  })}`;
  let back: string | undefined;
  try {
    back = await chrome.identity.launchWebAuthFlow({ url, interactive });
  } catch (e) {
    if (navigator.onLine === false || /could not be loaded/i.test(String(e))) throw new TypeError("offline");
    if (!interactive) throw new SignInNeededError();
  }
  const answer = new URLSearchParams(new URL(back ?? "https://x/").hash.slice(1));
  const token = answer.get("access_token");
  if (!token || answer.get("state") !== state) {
    if (!interactive) throw new SignInNeededError();
    throw new SignInNeededError(
      hasOwnAddress()
        ? "Google sign-in didn't finish. If Google showed an error, check the client ID and that this copy's address is in its settings, then try again."
        : "Google sign-in didn't finish. Try again.",
    );
  }
  if (!answer.get("scope")?.split(" ").includes(SCOPE)) {
    throw new SignInNeededError("Syncing needs the Google Drive permission. Sign in again and allow it.");
  }
  const seconds = Number(answer.get("expires_in")) || 3600;
  // A minute early, so it doesn't run out on the way.
  await chrome.storage.session.set({ [TOKEN]: { token, expiresAt: Date.now() + (seconds - 60) * 1000 } satisfies Token });
  return token;
}

// ---------------- Drive ----------------

export interface DriveFile {
  id: string;
  name: string;
  appProperties?: Record<string, string>;
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const BUSY = new Set([429, 500, 502, 503, 504]);

export class Drive {
  constructor(private readonly who: SignIn) {}

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    let renewed = false;
    for (let attempt = 0; ; attempt++) {
      const headers = { ...(init.headers as Record<string, string>), Authorization: `Bearer ${await getToken(this.who)}` };
      const res = await fetch(url, { ...init, headers });
      if (res.ok) return res;
      const body = await res.text();
      if (res.status === 401 && !renewed) {
        renewed = true;
        await forgetToken();
        continue;
      }
      if (res.status === 401) throw new SignInNeededError();
      const reason = body.match(/"reason":\s*"(\w+)"/)?.[1] ?? "";
      if ((BUSY.has(res.status) || /rateLimitExceeded/i.test(reason)) && attempt < 3) {
        await wait(1000 * 2 ** attempt);
        continue;
      }
      throw new DriveError(res.status, explain(res.status, reason));
    }
  }

  async email(): Promise<string> {
    const res = await this.request("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)");
    return ((await res.json()) as { user: { emailAddress: string } }).user.emailAddress;
  }

  async list(): Promise<DriveFile[]> {
    const files: DriveFile[] = [];
    let pageToken = "";
    do {
      const query = new URLSearchParams({
        spaces: "appDataFolder",
        pageSize: "1000",
        fields: "nextPageToken,files(id,name,appProperties)",
        ...(pageToken && { pageToken }),
      });
      const page = (await (await this.request(`${FILES}?${query}`)).json()) as { files: DriveFile[]; nextPageToken?: string };
      files.push(...page.files);
      pageToken = page.nextPageToken ?? "";
    } while (pageToken);
    return files;
  }

  async read(fileId: string): Promise<unknown> {
    return (await this.request(`${FILES}/${fileId}?alt=media`)).json();
  }

  async remove(fileId: string): Promise<void> {
    await this.request(`${FILES}/${fileId}`, { method: "DELETE" });
  }

  /** Creates a file, or replaces the one with `fileId`. Content and properties change together. */
  async write(file: { fileId?: string; name: string; appProperties: Record<string, string>; content: unknown }): Promise<void> {
    const { fileId, name, appProperties } = file;
    const metadata = JSON.stringify(fileId ? { appProperties } : { name, appProperties, parents: ["appDataFolder"] });
    const content = new Blob([JSON.stringify(file.content)], { type: "application/json" });
    const url = (type: string) => `${UPLOAD}${fileId ? `/${fileId}` : ""}?uploadType=${type}&fields=id`;
    const method = fileId ? "PATCH" : "POST";
    if (content.size <= MAX_SINGLE_UPLOAD) {
      const boundary = crypto.randomUUID();
      const part = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`;
      const body = new Blob([part, metadata, "\r\n", part, content, `\r\n--${boundary}--`]);
      await this.request(url("multipart"), { method, body, headers: { "Content-Type": `multipart/related; boundary=${boundary}` } });
      return;
    }
    const started = await this.request(url("resumable"), {
      method,
      body: metadata,
      headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": "application/json" },
    });
    const session = started.headers.get("Location");
    if (!session) throw new DriveError(500, "Google Drive didn't accept a large upload. It will be tried again.");
    await this.request(session, { method: "PUT", body: content });
  }
}

function explain(status: number, reason: string): string {
  if (reason === "storageQuotaExceeded") return "Your Google Drive is full. Free up space there, then sync again.";
  if (reason === "accessNotConfigured" || reason === "SERVICE_DISABLED") {
    return "The Google Drive API isn't turned on for your Google Cloud project. Turn it on there, then sync again.";
  }
  if (BUSY.has(status)) return "Google Drive is busy. Syncing will be tried again soon.";
  return `Google Drive couldn't do that (error ${status}${reason && `, ${reason}`}).`;
}
