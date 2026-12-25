#!/usr/bin/env node
/**
 * SessionStart hook — seeds a fresh session with a handoff the previous one staged.
 *
 * Convention: the outgoing session writes
 *   $CLAUDE_CONFIG_DIR/handoff/<cwd-slug>.json   (~/.claude when unset)
 * with shape { initialUserMessage?: string, additionalContext?: string }.
 * cwd-slug is the cwd with `/` replaced by `-`. Claude Code's own projects/ directory collapses
 * `.` to `-` as well, and a writer copying that naming stages a name the plain rule never finds,
 * so both spellings are read: the newer is delivered and an older one beside it is dropped.
 *
 * This hook claims that file by renaming it, so two sessions starting at once cannot both deliver
 * it, emits its contents as SessionStart hook output, and deletes the claim once the output is
 * written. A failure before then puts the file back. One-shot: a handoff is delivered once and
 * never replayed.
 */
import { readFile, rename, stat, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

function cwdSlugs(cwd) {
  return [...new Set([cwd.replace(/\//g, '-'), cwd.replace(/[/.]/g, '-')])];
}

async function main() {
  let payload = {};
  try {
    payload = JSON.parse((await readStdin()) || '{}');
  } catch {}
  const cwd = payload.cwd || process.cwd();
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude');
  const files = cwdSlugs(cwd).map((slug) => path.join(configDir, 'handoff', `${slug}.json`));

  const staged = [];
  for (const file of files) {
    try {
      staged.push({ file, mtime: (await stat(file)).mtimeMs });
    } catch {}
  }
  staged.sort((a, b) => b.mtime - a.mtime);

  let claimed;
  for (const { file, mtime } of staged) {
    const claim = `${file}.claimed-${process.pid}`;
    try {
      await rename(file, claim);
    } catch {
      continue; // another session claimed it first
    }
    claimed = { file, claim, mtime };
    break;
  }
  if (!claimed) return; // no handoff staged — say nothing

  for (const { file, mtime } of staged) {
    if (file !== claimed.file && mtime <= claimed.mtime) await unlink(file).catch(() => {});
  }

  try {
    const raw = await readFile(claimed.claim, 'utf8');
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      await unlink(claimed.claim).catch(() => {});
      return; // a file we cannot parse is a file we cannot deliver
    }

    const out = { hookEventName: 'SessionStart' };
    if (typeof data.additionalContext === 'string' && data.additionalContext) {
      out.additionalContext = data.additionalContext;
    }
    if (typeof data.initialUserMessage === 'string' && data.initialUserMessage) {
      out.initialUserMessage = data.initialUserMessage;
    }

    await new Promise((resolve, reject) =>
      process.stdout.write(JSON.stringify({ hookSpecificOutput: out }), (e) =>
        e ? reject(e) : resolve(),
      ),
    );
  } catch (e) {
    await restore(claimed);
    throw e;
  }
  await unlink(claimed.claim).catch(() => {});
}

/** Puts a claimed handoff back where it was staged, unless a newer one has been staged since. */
async function restore({ file, claim }) {
  try {
    await stat(file);
    return;
  } catch {}
  await rename(claim, file).catch(() => {});
}

main().catch(() => process.exit(0));
