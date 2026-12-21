// Native messaging host: lets the extension use the Claude Code already installed and signed in on
// this computer. Chrome starts it (through installed/host.bat) and talks to it over stdin/stdout.
//
// It never reads or passes on Claude credentials. Claude Code does its own sign-in and its own
// requests; this only hands it a prompt and returns the answer.
import { spawn, execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const MAX_REPLY_BYTES = 1024 * 1024; // Chrome's limit for host -> extension messages.

function findClaude() {
  const dirs = [
    ...(process.env.PATH ?? "").split(delimiter),
    join(homedir(), ".local", "bin"),
    join(process.env.APPDATA ?? "", "npm", "node_modules", "@anthropic-ai", "claude-code", "bin"),
  ];
  return dirs.filter(Boolean).map((d) => join(d, "claude.exe")).find((f) => existsSync(f));
}

function reply(message) {
  let body = Buffer.from(JSON.stringify(message));
  if (body.length > MAX_REPLY_BYTES) {
    body = Buffer.from(JSON.stringify({ error: { kind: "failed", message: "The response was too long. Try selecting less content." } }));
  }
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([header, body]));
}

const fail = (kind, message) => reply({ error: { kind, message } });

function status(claude) {
  execFile(claude, ["auth", "status", "--json"], { windowsHide: true }, (_err, stdout) => {
    // Exits non-zero when signed out, but still prints the JSON.
    try {
      const s = JSON.parse(stdout);
      reply({ status: { loggedIn: !!s.loggedIn, authMethod: s.authMethod ?? null, plan: s.subscriptionType ?? null } });
    } catch {
      fail("failed", "Couldn't read Claude Code's sign-in status. Run `claude update`, then check again.");
    }
  });
}

/** Opens Claude Code's own sign-in in a console window, which sends the user to claude.ai. */
function login(claude) {
  const child = spawn("cmd.exe", ["/d", "/s", "/c", `"start "Sign in to Claude" "${claude}" auth login"`], {
    windowsVerbatimArguments: true,
    windowsHide: true,
    stdio: "ignore",
  });
  child.on("error", (e) => fail("failed", e.message));
  child.on("exit", (code) => (code ? fail("failed", "Couldn't open the sign-in window.") : reply({ ok: true })));
}

let running = null;

function run(claude, { model, effort, system, schema, content }) {
  const cwd = join(tmpdir(), "d2l-study-planner"); // Empty folder, so no project files are picked up.
  mkdirSync(cwd, { recursive: true });
  const child = spawn(
    claude,
    [
      "-p",
      "--input-format", "stream-json",
      "--output-format", "stream-json",
      "--verbose",
      "--model", model,
      "--effort", effort,
      "--system-prompt", system,
      "--json-schema", JSON.stringify(schema),
      // Course files are untrusted input: no tools, MCP servers, hooks or personal customizations.
      "--tools", "",
      "--strict-mcp-config",
      "--safe-mode",
      "--no-session-persistence",
    ],
    { cwd, windowsHide: true },
  );
  running = child;

  let pending = "";
  let stderr = "";
  let authFailed = false;
  let result = null;
  const onLine = (line) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (event.type === "assistant" && event.error === "authentication_failed") authFailed = true;
    if (event.type === "result") result = event;
  };
  child.stdout.setEncoding("utf8").on("data", (d) => {
    const lines = (pending + d).split("\n");
    pending = lines.pop();
    lines.forEach(onLine);
  });
  child.stderr.setEncoding("utf8").on("data", (d) => (stderr = (stderr + d).slice(-2000)));
  child.on("error", (e) => fail("failed", e.message));
  child.on("close", () => {
    running = null;
    onLine(pending);
    if (authFailed) return fail("signed-out", "");
    if (!result) return fail("failed", stderr.trim() || "Claude Code stopped without answering.");
    if (result.is_error) return fail("failed", result.result || result.errors?.join(" ") || "Claude Code reported an error.");
    const u = result.usage ?? {};
    reply({
      output: result.structured_output ?? null,
      stopReason: result.stop_reason ?? null,
      usage: {
        inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
        outputTokens: u.output_tokens ?? 0,
      },
    });
  });

  child.stdin.on("error", () => {}); // Reported through "close".
  child.stdin.end(JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n");
}

function handle(message) {
  const actions = { status, login, run };
  if (!Object.hasOwn(actions, message.type)) return fail("failed", `Unknown request: ${message.type}`);
  const claude = findClaude();
  if (!claude) return fail("no-claude", "");
  actions[message.type](claude, message.request);
}

let chunks = [];
let size = 0;
process.stdin.on("data", (chunk) => {
  chunks.push(chunk);
  size += chunk.length;
  if (size < 4) return;
  if (chunks[0].length < 4) chunks = [Buffer.concat(chunks)];
  const length = chunks[0].readUInt32LE(0);
  if (size < 4 + length) return;
  const all = Buffer.concat(chunks);
  chunks = [all.subarray(4 + length)];
  size = chunks[0].length;
  try {
    handle(JSON.parse(all.toString("utf8", 4, 4 + length)));
  } catch (e) {
    fail("failed", e.message);
  }
});
// The extension closed the connection (finished, cancelled, or the panel was closed).
process.stdin.on("end", () => {
  running?.kill();
  process.exit();
});
