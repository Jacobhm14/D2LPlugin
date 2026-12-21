// `npm run connect <extension id>`: registers native/host.mjs with Chrome and Edge for this Windows
// user. The Settings tab shows the command with the right ID filled in.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const HOST = "com.d2lstudyplanner.claude"; // Keep in sync with src/lib/claude-code.ts.
const id = process.argv[2];

if (process.platform !== "win32") {
  console.error("Using a Claude plan is only set up for Windows so far. Use an API key instead.");
  process.exit(1);
}
if (!/^[a-p]{32}$/.test(id ?? "")) {
  console.error("Usage: npm run connect <extension id>\nCopy the full command from the extension's Settings tab.");
  process.exit(1);
}

const dir = join(import.meta.dirname, "installed");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "host.bat"), `@echo off\r\nchcp 65001 >nul\r\n"${process.execPath}" "%~dp0..\\host.mjs" %*\r\n`);
const manifest = join(dir, `${HOST}.json`);
writeFileSync(
  manifest,
  JSON.stringify(
    {
      name: HOST,
      description: "Connects D2L Study & Planner to Claude Code",
      path: "host.bat",
      type: "stdio",
      allowed_origins: [`chrome-extension://${id}/`],
    },
    null,
    2,
  ),
);
for (const browser of ["Google\\Chrome", "Microsoft\\Edge"]) {
  const key = `HKCU\\Software\\${browser}\\NativeMessagingHosts\\${HOST}`;
  execFileSync("reg", ["add", key, "/ve", "/t", "REG_SZ", "/d", manifest, "/f"], { stdio: "ignore" });
}
console.log("Connected. Go back to the extension's Settings tab and click Check connection.");
