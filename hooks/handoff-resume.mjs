#!/usr/bin/env node
/**
 * SessionStart hook — seeds a fresh session with a handoff the previous one staged.
 *
 * Convention: the outgoing session writes
 *   $CLAUDE_CONFIG_DIR/handoff/<cwd-slug>.json   (~/.claude when unset)
 * with shape { initialUserMessage?: string, additionalContext?: string }.
 * cwd-slug is the cwd with `/` replaced by `-`. Claude Code's own projects/ directory collapses
 * `.` to `-` as well, and a writer copying that naming stages a name the plain rule never finds,
 * so both spellings are read and both are deleted.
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
  const drop = () => Promise.all(files.map((f) => unlink(f).catch(() => {})));

  let raw;
  for (const file of files) {
    try {
      raw = await readFile(file, 'utf8');
      break;
    } catch {}
  }
  if (raw === undefined) return; // no handoff staged — say nothing

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    await drop();
    return; // a file we cannot parse is a file we cannot deliver
  }

  const out = { hookEventName: 'SessionStart' };
  if (typeof data.additionalContext === 'string' && data.additionalContext) {
    out.additionalContext = data.additionalContext;
  }
  if (typeof data.initialUserMessage === 'string' && data.initialUserMessage) {
    out.initialUserMessage = data.initialUserMessage;
  }

  await drop();
  process.stdout.write(JSON.stringify({ hookSpecificOutput: out }));
}

main().catch(() => process.exit(0));
