#!/usr/bin/env node
// Upload the app with the player-facing README.reddit.md as its Reddit app-page text.
//
// `devvit upload` always reads the project-root README.md as the app's "about" text on
// developers.reddit.com (see @devvit/cli AppVersionUploader#getReadmeContent); there is no flag
// to point it at another file. README.md here is the long GitHub README for developers and
// judges, so this script swaps README.reddit.md in for the upload only and always restores the
// GitHub README afterwards — on success, failure, or Ctrl-C.
//
// Usage: node scripts/upload-reddit.mjs [extra devvit upload args]   (npm run upload does this)
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const readme = join(root, "README.md");
const reddit = join(root, "README.reddit.md");
const backup = join(root, ".README.github.md.bak"); // on disk, so even a SIGKILL leaves a copy

if (!existsSync(reddit)) {
  console.error("README.reddit.md not found; refusing to upload the GitHub README as the app-page text.");
  process.exit(1);
}
if (existsSync(backup)) {
  console.error(".README.github.md.bak exists from an interrupted run: `mv .README.github.md.bak README.md`, then retry.");
  process.exit(1);
}

let restored = false;
const restore = () => {
  if (restored) return;
  restored = true;
  copyFileSync(backup, readme);
  rmSync(backup);
  console.log("README.md restored to the GitHub version.");
};
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => {
    restore();
    process.exit(130);
  });
}

copyFileSync(readme, backup);
copyFileSync(reddit, readme);
console.log("README.reddit.md is in place as README.md for this upload.");

let status = 1;
try {
  const r = spawnSync("npx", ["devvit", "upload", ...process.argv.slice(2)], { cwd: root, stdio: "inherit" });
  status = r.status ?? 1;
} finally {
  restore();
}
process.exit(status);
