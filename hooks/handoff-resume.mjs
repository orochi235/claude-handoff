#!/usr/bin/env node
/**
 * SessionStart hook — seeds a fresh session with a handoff the previous one staged.
 *
 * Convention: the outgoing session writes
 *   $CLAUDE_CONFIG_DIR/handoff/<cwd-slug>.json   (~/.claude when unset)
 * with shape { initialUserMessage?: string, additionalContext?: string }.
 * cwd-slug is the cwd with `/` replaced by `-`, matching the projects/ directory naming.
 *
 * This hook reads that file, emits its contents as SessionStart hook output, and deletes it.
 * One-shot: a handoff is delivered once and never replayed.
 */
import { readFile, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

function cwdSlug(cwd) {
  return cwd.replace(/\//g, '-');
}

async function main() {
  let payload = {};
  try {
    payload = JSON.parse((await readStdin()) || '{}');
  } catch {}
  const cwd = payload.cwd || process.cwd();
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude');
  const file = path.join(configDir, 'handoff', `${cwdSlug(cwd)}.json`);

  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    return; // no handoff staged — say nothing
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    await unlink(file).catch(() => {});
    return; // a file we cannot parse is a file we cannot deliver
  }

  const out = { hookEventName: 'SessionStart' };
  if (typeof data.additionalContext === 'string' && data.additionalContext) {
    out.additionalContext = data.additionalContext;
  }
  if (typeof data.initialUserMessage === 'string' && data.initialUserMessage) {
    out.initialUserMessage = data.initialUserMessage;
  }

  await unlink(file).catch(() => {});
  process.stdout.write(JSON.stringify({ hookSpecificOutput: out }));
}

main().catch(() => process.exit(0));
