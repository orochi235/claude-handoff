#!/usr/bin/env node
/**
 * SessionStart hook — seeds a fresh session with a handoff the previous one staged.
 *
 * The outgoing session stages a JSON file of { cwd, initialUserMessage?, additionalContext? } under
 * $CLAUDE_CONFIG_DIR/handoff (~/.claude when unset); staged-files.mjs says what it is named. A file
 * that says it is for another directory is left for that directory's session. Of several for this
 * one, the newest is delivered and the older ones are dropped.
 *
 * This hook claims that file by renaming it, so two sessions starting at once cannot both deliver
 * it, emits its contents as SessionStart hook output, and deletes the claim once the output is
 * written. A failure before then puts the file back. One-shot: a handoff is delivered once and
 * never replayed.
 */
import { readFile, rename, stat, unlink } from 'node:fs/promises';
import { candidateFiles, isFor, resolveDir, stagedFor } from './staged-files.mjs';

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

async function main() {
  let payload = {};
  try {
    payload = JSON.parse((await readStdin()) || '{}');
  } catch {}
  const cwd = payload.cwd || process.cwd();
  const resolved = await resolveDir(cwd);

  const staged = [];
  for (const file of await candidateFiles(cwd)) {
    if ((await stagedFor(file, resolved)) === 'another') continue;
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

    if (!isFor(data, resolved)) {
      await restore(claimed); // staged by another directory since it was looked at
      return;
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
