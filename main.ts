// Entrypoint for the predicted-options-all-week-01 bounty.
//
// The graded artifact of this entry is the bind receipt: a
// PREDICTED.json file at the repository root that links this entry to
// the predicted.gg agent that actually trades. This program's single
// job is to copy that file from the bot directory to the output
// directory, byte for byte, so the grader reads exactly what was
// committed — no re-serialisation, no reformatting, no surprises.
//
// Plain JavaScript syntax only (no type annotations), so the file runs
// as-is under Node's type-stripping and passes a plain syntax check.

import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";

// The output directory must be world-readable/executable (0755) so the
// grader process, which may run as a different user, can read the
// receipt. Setting the umask up front and passing an explicit mode to
// mkdirSync makes that true from the moment the directory is created,
// instead of relying on a later chmod that sandboxes may refuse.
process.umask(0o022);

const botDir = process.env.BOT_DIR || "/bot";
const outputDir = process.env.OUTPUT_DIR || "/output";
const sourcePath = join(botDir, "PREDICTED.json");
const targetPath = join(outputDir, "PREDICTED.json");

// A missing receipt is a hard failure, not something to paper over:
// without it there is no agent to grade, and exiting nonzero makes
// that visible instead of silently producing an empty output.
if (!existsSync(sourcePath)) {
  console.error("PREDICTED.json not found at " + sourcePath);
  process.exit(1);
}

try {
  mkdirSync(outputDir, { recursive: true, mode: 0o755 });
  copyFileSync(sourcePath, targetPath);
} catch (err) {
  console.error("failed to copy PREDICTED.json: " + err.message);
  process.exit(1);
}

const size = statSync(targetPath).size;
console.log(
  "copied PREDICTED.json (" + size + " bytes) from " + sourcePath +
    " to " + targetPath
);
