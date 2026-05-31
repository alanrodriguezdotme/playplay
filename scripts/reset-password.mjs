#!/usr/bin/env node
// PlayPlay — Admin Password Reset
//
// Offline recovery for a forgotten admin email/password. Requires access to
// the machine running PlayPlay (that access is what authorizes the reset —
// there is no email service). Mirrors the setup wizard's split: this script
// prompts interactively, then hands answers to the compiled server writer.
//
//   node scripts/reset-password.mjs
import { existsSync, writeFileSync, unlinkSync } from "node:fs";
import { execSync } from "node:child_process";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const __filename = fileURLToPath(import.meta.url);
const ROOT = resolvePath(dirname(__filename), "..");
const SERVER_DIR = join(ROOT, "packages", "server");
const WRITER = join(SERVER_DIR, "dist", "scripts", "resetPassword.js");

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

async function main() {
  // The writer is a compiled artifact. If it's missing, the app hasn't been
  // built — point the operator at setup rather than guessing.
  if (!existsSync(WRITER)) {
    fail(
      "PlayPlay isn't built yet. Run setup first:\n" +
        "  pnpm setup\n" +
        "(or double-click scripts/launchers/setup.command).",
    );
  }

  // Read the current venue name + login email to show/prefill.
  let current;
  try {
    const out = execSync(`node ${JSON.stringify(WRITER)} --info`, {
      cwd: SERVER_DIR,
      stdio: ["ignore", "pipe", "pipe"],
    });
    current = JSON.parse(out.toString().trim());
  } catch (err) {
    const detail = (err.stderr?.toString() || err.message || "").trim();
    if (detail.includes("No venues found")) {
      fail(
        "PlayPlay isn't configured yet — there's no admin account to reset.\n" +
          "Run setup first:  pnpm setup",
      );
    }
    fail(`Couldn't read the current configuration:\n  ${detail}`);
  }

  const p = await import("@clack/prompts");

  p.intro("PlayPlay — Admin Password Reset");
  p.note(
    `Venue:       ${current.venueName}\nLogin email: ${current.email}`,
    "Current admin account",
  );

  const adminEmail = await p.text({
    message: "Admin login email",
    initialValue: current.email,
    validate: (v) => (/.+@.+\..+/.test(v) ? undefined : "Enter a valid email"),
  });
  if (p.isCancel(adminEmail)) { p.cancel("Reset cancelled."); process.exit(0); }

  const adminPassword = await p.password({
    message: "New admin password (8+ chars)",
    validate: (v) => (v && v.length >= 8 ? undefined : "At least 8 characters"),
  });
  if (p.isCancel(adminPassword)) { p.cancel("Reset cancelled."); process.exit(0); }

  const adminPasswordConfirm = await p.password({
    message: "Confirm new password",
    validate: (v) => (v === adminPassword ? undefined : "Passwords do not match"),
  });
  if (p.isCancel(adminPasswordConfirm)) { p.cancel("Reset cancelled."); process.exit(0); }

  const spinner = p.spinner();
  spinner.start("Updating admin credentials");

  // Plaintext password lives only in a 0600 temp file, deleted in `finally`.
  const answers = { adminEmail: adminEmail.trim(), adminPassword };
  const answersFile = join(tmpdir(), `playplay-reset-${Date.now()}.json`);
  writeFileSync(answersFile, JSON.stringify(answers), { mode: 0o600 });
  try {
    execSync(`node ${JSON.stringify(WRITER)} ${JSON.stringify(answersFile)}`, {
      cwd: SERVER_DIR,
      stdio: "pipe",
    });
  } catch (err) {
    spinner.stop("Reset failed");
    fail((err.stderr?.toString() || err.stdout?.toString() || err.message || "").trim());
  } finally {
    try { unlinkSync(answersFile); } catch { /* ignore */ }
  }

  spinner.stop("Credentials updated");
  p.outro(`Done. Log in at /admin with ${adminEmail.trim()} and your new password.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
