#!/usr/bin/env node
/**
 * App ACL manifest check / fixer.
 *
 * Background (#2717 / round 8): the app-level Tauri ACL
 * (`src-tauri/permissions/app-commands.toml`) is a hand-maintained
 * `commands.allow` list. Twice a newly merged command family was missing from
 * it, causing runtime `not allowed. Command not found` failures that only show
 * in the devtools console (e.g. browser address bar Enter no response).
 *
 * This script makes the mechanism self-maintaining / fail-fast:
 *   - single source of truth = `tauri::generate_handler![ ... ]` in
 *     `src-tauri/src/lib.rs`
 *   - the allowlist is regenerated from that handler list
 *   - frontend `invoke("...")` calls must be registered handlers
 *
 * Usage:
 *   node scripts/check-app-acl.mjs --check   # validate (default)
 *   node scripts/check-app-acl.mjs --fix     # regenerate allowlist from handlers
 *
 * Only Node stdlib. No external deps.
 */

import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

const LIB_RS = join(ROOT, "src-tauri", "src", "lib.rs");
const ACL_TOML = join(ROOT, "src-tauri", "permissions", "app-commands.toml");
const SRC_DIR = join(ROOT, "src");

// ── helpers ────────────────────────────────────────────────────────────────

function readText(path) {
  return readFileSync(path, "utf8");
}

/** Strip // line comments and /* block comments *\/ from Rust source. */
function stripRustComments(src) {
  // Remove block comments first (non-greedy, no nesting support needed here).
  let out = src.replace(/\/\*[\s\S]*?\*\//g, "");
  // Remove line comments (but not inside strings — good enough for the macro
  // body which contains only identifiers and commas).
  out = out.replace(/\/\/[^\n]*/g, "");
  return out;
}

/**
 * Extract the command names from the `tauri::generate_handler![ ... ]` macro.
 * Returns names in handler order, with the last `::` segment taken
 * (e.g. `commands::capture::append_inbox` -> `append_inbox`).
 */
function parseGenerateHandler(libSrc) {
  const cleaned = stripRustComments(libSrc);
  const marker = "tauri::generate_handler![";
  const start = cleaned.indexOf(marker);
  if (start === -1) {
    throw new Error(
      `Could not find "tauri::generate_handler![" in ${relative(ROOT, LIB_RS)}`,
    );
  }
  const bodyStart = start + marker.length;
  // Find the matching closing `]` (macro body has no nested brackets).
  const end = cleaned.indexOf("]", bodyStart);
  if (end === -1) {
    throw new Error(
      `Unterminated "tauri::generate_handler![" in ${relative(ROOT, LIB_RS)}`,
    );
  }
  const body = cleaned.slice(bodyStart, end);
  const names = [];
  for (const raw of body.split(",")) {
    const token = raw.trim();
    if (!token) continue;
    // Take the last `::` segment.
    const last = token.split("::").pop().trim();
    if (last) names.push(last);
  }
  return names;
}

/** Recursively walk a directory, collecting *.ts / *.tsx files. */
function walkTsFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry === "__tests__" || entry === "node_modules") continue;
      results.push(...walkTsFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      if (/\.test\.(ts|tsx)$/.test(entry)) continue;
      results.push(full);
    }
  }
  return results;
}

/**
 * Extract command names from frontend `invoke("name")` /
 * `invoke<...>("name")` calls. Handles single/double quotes and
 * multi-line generic type arguments.
 */
function parseFrontendInvokes(srcDir) {
  const files = walkTsFiles(srcDir);
  /** @type {Map<string, Set<string>>} name -> Set of relative file paths */
  const byName = new Map();
  // Match: invoke  <...>  (  "name"  |  'name'
  // The generic part may span multiple lines; the string may be on a later
  // line. We allow whitespace/newlines between invoke, the generic, and the
  // opening paren, and between the paren and the string.
  const re =
    /\binvoke\s*(?:<[\s\S]*?>)?\s*\(\s*(["'])([A-Za-z0-9_]+)\1/g;
  for (const file of files) {
    const text = readText(file);
    let m;
    while ((m = re.exec(text)) !== null) {
      const name = m[2];
      if (!byName.has(name)) byName.set(name, new Set());
      byName.get(name).add(relative(ROOT, file));
    }
  }
  return byName;
}

/**
 * Parse the `commands.allow = [ ... ]` string array from the ACL TOML.
 * Returns { names, start, end } where start/end are the byte offsets of the
 * array literal (inclusive of `[` and `]`) so --fix can replace it.
 */
function parseAclAllowlist(tomlText) {
  const marker = "commands.allow";
  const idx = tomlText.indexOf(marker);
  if (idx === -1) {
    throw new Error(
      `Could not find "commands.allow" in ${relative(ROOT, ACL_TOML)}`,
    );
  }
  const bracketStart = tomlText.indexOf("[", idx);
  if (bracketStart === -1) {
    throw new Error(
      `Could not find "[" after "commands.allow" in ${relative(ROOT, ACL_TOML)}`,
    );
  }
  const bracketEnd = tomlText.indexOf("]", bracketStart);
  if (bracketEnd === -1) {
    throw new Error(
      `Unterminated "commands.allow" array in ${relative(ROOT, ACL_TOML)}`,
    );
  }
  const body = tomlText.slice(bracketStart + 1, bracketEnd);
  // Strip TOML comment lines (everything from `#` to end of line) so comment
  // lines inside the array don't pollute the parsed entries.
  const bodyNoComments = body.replace(/#[^\n]*/g, "");
  const names = [];
  for (const raw of bodyNoComments.split(",")) {
    const token = raw.trim();
    if (!token) continue;
    // Strip surrounding quotes.
    const unq = token.replace(/^["']|["']$/g, "").trim();
    if (unq) names.push(unq);
  }
  return { names, start: bracketStart, end: bracketEnd };
}

// ── check ──────────────────────────────────────────────────────────────────

function runCheck() {
  const libSrc = readText(LIB_RS);
  const handlers = parseGenerateHandler(libSrc);
  const handlerSet = new Set(handlers);

  const frontend = parseFrontendInvokes(SRC_DIR);

  const aclText = readText(ACL_TOML);
  const acl = parseAclAllowlist(aclText);
  const aclSet = new Set(acl.names);

  const errors = [];

  // (a) frontend-invoked command not registered in generate_handler!
  const unregistered = [];
  for (const [name, files] of frontend) {
    if (!handlerSet.has(name)) {
      unregistered.push({ name, files: [...files].sort() });
    }
  }
  if (unregistered.length > 0) {
    errors.push(
      [
        `Frontend invokes ${unregistered.length} command(s) NOT registered in tauri::generate_handler!:`,
        ...unregistered.map(
          (u) =>
            `  - ${u.name}  (invoked in: ${u.files.join(", ")})`,
        ),
        `  Fix: add the command to the generate_handler! list in ${relative(ROOT, LIB_RS)}.`,
      ].join("\n"),
    );
  }

  // (b) registered handler not in app-commands.toml allowlist
  const missingFromAcl = handlers.filter((h) => !aclSet.has(h));
  if (missingFromAcl.length > 0) {
    errors.push(
      [
        `${missingFromAcl.length} registered handler command(s) NOT in app-commands.toml allowlist:`,
        ...missingFromAcl.map((h) => `  - ${h}`),
        `  Fix: run \`npm run acl:fix\` (or add them to ${relative(ROOT, ACL_TOML)}).`,
      ].join("\n"),
    );
  }

  // (c) allowlist entry not registered in generate_handler! (stale)
  const stale = acl.names.filter((n) => !handlerSet.has(n));
  if (stale.length > 0) {
    errors.push(
      [
        `${stale.length} app-commands.toml allowlist entr(y/ies) NOT registered in generate_handler! (stale):`,
        ...stale.map((s) => `  - ${s}`),
        `  Fix: run \`npm run acl:fix\` to regenerate the allowlist from the handler list.`,
      ].join("\n"),
    );
  }

  if (errors.length > 0) {
    console.error("❌ App ACL manifest check FAILED\n");
    for (const e of errors) {
      console.error(e);
      console.error("");
    }
    console.error(
      `Summary: ${handlers.length} handlers, ${frontend.size} frontend-invoked, ${acl.names.length} allowlist entries.`,
    );
    process.exit(1);
  }

  console.log("✅ App ACL manifest check passed");
  console.log(
    `  ${handlers.length} registered handlers, ${frontend.size} frontend-invoked commands, ${acl.names.length} allowlist entries — all in sync.`,
  );
  process.exit(0);
}

// ── fix ────────────────────────────────────────────────────────────────────

function runFix() {
  const libSrc = readText(LIB_RS);
  const handlers = parseGenerateHandler(libSrc);
  const handlerSet = new Set(handlers);

  const frontend = parseFrontendInvokes(SRC_DIR);

  // Refuse to write if frontend invokes something not registered — we cannot
  // auto-register handlers (that requires editing Rust source).
  const unregistered = [];
  for (const [name, files] of frontend) {
    if (!handlerSet.has(name)) {
      unregistered.push({ name, files: [...files].sort() });
    }
  }
  if (unregistered.length > 0) {
    console.error(
      `❌ Cannot --fix: ${unregistered.length} frontend-invoked command(s) are NOT registered in tauri::generate_handler!:`,
    );
    for (const u of unregistered) {
      console.error(`  - ${u.name}  (invoked in: ${u.files.join(", ")})`);
    }
    console.error(
      `\nAdd them to the generate_handler! list in ${relative(ROOT, LIB_RS)} first, then re-run.`,
    );
    process.exit(1);
  }

  const aclText = readText(ACL_TOML);
  const acl = parseAclAllowlist(aclText);

  // Build the new array literal, preserving handler order.
  const lines = handlers.map((h) => `  "${h}",`);
  const newArray = `[\n${lines.join("\n")}\n]`;

  const before = aclText.slice(0, acl.start);
  const after = aclText.slice(acl.end + 1);

  // Update the description comment to note the allowlist is generated.
  let newBefore = before;
  const descRe = /description = "Allow the existing Biaoyue application commands[^"]*"/;
  if (descRe.test(newBefore)) {
    newBefore = newBefore.replace(
      descRe,
      'description = "Allow the existing Biaoyue application commands on the main and overlay windows. Generated/synced by scripts/check-app-acl.mjs from the tauri::generate_handler! list in src-tauri/src/lib.rs (single source of truth)."',
    );
  }

  const newText = newBefore + newArray + after;

  const changed =
    acl.names.length !== handlers.length ||
    acl.names.some((n, i) => n !== handlers[i]);

  if (newText !== aclText) {
    writeFileSync(ACL_TOML, newText, "utf8");
  }

  if (changed) {
    console.log(
      `✅ Regenerated ${relative(ROOT, ACL_TOML)}: ${handlers.length} entries (was ${acl.names.length}).`,
    );
  } else {
    console.log(
      `✅ ${relative(ROOT, ACL_TOML)} already in sync (${handlers.length} entries).`,
    );
  }
  process.exit(0);
}

// ── main ───────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const mode = args.includes("--fix")
  ? "fix"
  : args.includes("--check") || args.length === 0
    ? "check"
    : null;

if (!mode) {
  console.error(`Unknown argument(s): ${args.join(" ")}`);
  console.error("Usage: node scripts/check-app-acl.mjs [--check|--fix]");
  process.exit(2);
}

if (mode === "fix") runFix();
else runCheck();