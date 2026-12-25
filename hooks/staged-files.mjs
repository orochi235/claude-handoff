/**
 * Where a handoff for a directory is staged. The skill's writer (bin/stage-handoff.mjs) and the
 * SessionStart hook share this; bin/statusline-handoff.sh follows the same rules in shell.
 *
 * A staged file is named by its directory's slug, the path with `/` turned into `-`. Two
 * directories can share a slug (`/a/b-c` and `/a-b/c`), so the file records its directory as
 * `cwd`, and one whose slug another directory is using is named by a hash of its path instead.
 *
 * The slug stays the first choice because it is the only name that 0.4.0 and earlier read, and a
 * session keeps the hook it started with when the plugin is updated under it. Those versions also
 * stage without a `cwd`, so a file that has none belongs to whoever's slug it is.
 */
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

export function stagingDir() {
  return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude'), 'handoff');
}

/** The directory's own path, whatever symlinks it was reached through. */
export async function resolveDir(dir) {
  return realpath(dir).catch(() => path.resolve(dir));
}

export function slugFile(dir) {
  return path.join(stagingDir(), `${dir.replace(/\//g, '-')}.json`);
}

export function hashFile(resolvedDir) {
  return path.join(stagingDir(), `${createHash('sha256').update(resolvedDir).digest('hex')}.json`);
}

/**
 * Every file a handoff for `dir` may be waiting in. Claude Code's own projects/ directory
 * collapses `.` to `-` as well as `/`, and a writer copying that naming stages a name the plain
 * rule never finds, so that spelling is read too.
 */
export async function candidateFiles(dir) {
  const resolved = await resolveDir(dir);
  const spellings = [dir, resolved].flatMap((d) => [d, d.replace(/\./g, '-')]);
  return [...new Set([...spellings.map(slugFile), hashFile(resolved)])];
}

/** Whether a staged file's contents are for this directory, as far as they say. */
export function isFor(staged, resolvedDir) {
  return typeof staged?.cwd !== 'string' || staged.cwd === resolvedDir;
}

/**
 * Which directory the file at `file` says it is for: this one ('us'), 'another', or 'unstated' for
 * one that records none, cannot be read, or is not there.
 */
export async function stagedFor(file, resolvedDir) {
  let staged;
  try {
    staged = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return 'unstated';
  }
  if (!isFor(staged, resolvedDir)) return 'another';
  return typeof staged?.cwd === 'string' ? 'us' : 'unstated';
}
