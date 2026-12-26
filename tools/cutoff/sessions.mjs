// Reads Claude Code transcripts for the scripts here: which sessions count, and what each call in them used.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const TRANSCRIPTS = `${process.env.CLAUDE_CONFIG_DIR ?? `${process.env.HOME}/.claude`}/projects`;
export const SINCE = '2026-10-01';

/** The context a call read: everything in its prompt, cached or not. */
export const contextOf = (usage) => (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);

/**
 * Every interactive session under `root` that made its first call on or after `since` and made at least `minCalls`:
 * - `file`, its name, and `start`, the time of its first call;
 * - `calls`, each `{ usage, tools }`, where `tools` holds its tool_use blocks;
 * - `events`, every record in order as `{ record, line, opensCall }`, for what happens between calls.
 */
export function* readSessions(root, since, { minCalls = 30 } = {}) {
  for (const project of readdirSync(root)) {
    const dir = join(root, project);
    if (!statSync(dir).isDirectory()) continue;
    for (const file of readdirSync(dir).filter((n) => n.endsWith('.jsonl'))) {
      const { entrypoint, start, calls, events } = readSession(join(dir, file));
      if (entrypoint !== 'cli' || calls.length < minCalls || !start || start < since) continue;
      yield { file, start, calls, events };
    }
  }
}

function readSession(path) {
  let entrypoint = null, start = null;
  const calls = new Map(), events = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line) continue;
    entrypoint ??= /"entrypoint":"([^"]*)"/.exec(line)?.[1] ?? null;
    let record; try { record = JSON.parse(line); } catch { continue; }
    let opensCall = false;
    if (record.type === 'assistant' && record.message?.usage) {
      // A call is written as one record per content block, each repeating its message id and usage.
      const { id, usage, content } = record.message;
      opensCall = !calls.has(id);
      if (opensCall) { calls.set(id, { usage, tools: [] }); start ??= record.timestamp; }
      calls.get(id).tools.push(...(content ?? []).filter((c) => c.type === 'tool_use'));
    }
    events.push({ record, line, opensCall });
  }
  return { entrypoint, start, calls: [...calls.values()], events };
}
