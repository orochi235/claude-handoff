#!/usr/bin/env node
/**
 * UserPromptSubmit hook: when the session's context has crossed a
 * threshold, tell Claude to offer a handoff — write the doc, stage the
 * resume file, then clear — instead of letting the window fill silently.
 *
 * Tokens-per-turn aren't visible to hooks directly — we estimate by
 * scanning the transcript JSONL for the most recent assistant message and
 * summing `usage.input_tokens + cache_creation_input_tokens +
 * cache_read_input_tokens`. That's the prompt-side context that turn
 * actually consumed; it's the closest proxy for "how full is the window."
 *
 * Throttling: once a session first crosses the threshold we warn, then
 * stay silent for `WARN_COOLDOWN_MS` (15 min) before warning again, even
 * if context keeps growing. State lives in
 * `$CLAUDE_CONFIG_DIR/context-reminder-state.json` keyed by session_id.
 *
 * The threshold is a fraction of the session's context window, not a flat
 * number. Nothing records the window — the model id reads the same for a 1M
 * session and a 200k one — so it is taken as 1M until the session proves
 * otherwise: an automatic compaction records how full the context was when
 * it fired, and that is the real ceiling, so the latest one becomes the
 * window. A guess of 200k nags a long-context session from its first hour.
 *
 * Env:
 *   HANDOFF_NUDGE              set to `off` to silence this hook entirely
 *   HANDOFF_CONTEXT_WINDOW     the window in tokens, when you know it
 *   HANDOFF_CONTEXT_FRACTION   how full before warning (default 0.7)
 *   HANDOFF_CONTEXT_THRESHOLD  absolute token override; skips the fraction
 *   HANDOFF_HOOK_DEBUG         if set, append parse errors to
 *                              $CLAUDE_CONFIG_DIR/handoff-hook.log
 *
 * Output: JSON to stdout per the UserPromptSubmit hook contract; always
 * exits 0 (never blocks the prompt). Silent when under threshold OR when
 * the last warning fired within the cooldown window.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_FRACTION = 0.7;
const DEFAULT_WINDOW = 1_000_000;
const WARN_COOLDOWN_MS = 15 * 60 * 1000;
const CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const STATE_PATH = path.join(CONFIG_DIR, 'context-reminder-state.json');
/** Drop session entries older than this on each write so the file doesn't
 * grow unbounded over time. */
const STATE_PRUNE_MS = 24 * 60 * 60 * 1000;

async function main() {
  if (process.env.HANDOFF_NUDGE === 'off') return;
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  if (!raw.trim()) return;

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return;
  }
  const transcriptPath = payload?.transcript_path ?? payload?.transcriptPath;
  if (typeof transcriptPath !== 'string') return;
  const sessionId = payload?.session_id ?? payload?.sessionId;

  const measured = await estimateContextTokens(transcriptPath);
  if (measured === null) return;
  const { tokens, compactedAt } = measured;
  const window = Number(process.env.HANDOFF_CONTEXT_WINDOW) || compactedAt || DEFAULT_WINDOW;
  const fraction = Number(process.env.HANDOFF_CONTEXT_FRACTION) || DEFAULT_FRACTION;
  const threshold =
    Number(process.env.HANDOFF_CONTEXT_THRESHOLD) || Math.round(window * fraction);
  if (tokens < threshold) return;

  // Throttle: don't re-nag within the cooldown window. First crossing
  // always warns; subsequent ones only after WARN_COOLDOWN_MS elapses.
  const now = Date.now();
  const state = await loadState();
  const last = sessionId ? state[sessionId] : undefined;
  if (typeof last === 'number' && now - last < WARN_COOLDOWN_MS) return;
  if (sessionId) {
    state[sessionId] = now;
    await saveState(pruneState(state, now));
  }

  const message =
    `⚠️ Context is ${Math.round((tokens / window) * 100)}% full ` +
    `(~${formatThousands(tokens)} of a ${formatThousands(window)} window; warns at ${formatThousands(threshold)}). ` +
    'If this prompt starts a substantial new chunk of work (a multi-step task, a new feature, a fresh plan) ' +
    "AND the prior conversation isn't needed to do it, offer a handoff: update the repo's handoff doc, " +
    'stage $CLAUDE_CONFIG_DIR/handoff/<cwd with "/" replaced by "-">.json with a pointer to it and the ' +
    'next action (the handoff skill does both), and only then suggest `/clear`. ' +
    'Never suggest clearing before the handoff is on disk — the fresh session cannot recover what exists ' +
    'only in this one. For trivial questions, quick follow-ups, status checks, or anything continuing ' +
    'in-flight work, just answer normally and do NOT mention any of this.';

  process.stdout.write(
    `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: message,
      },
    })}\n`,
  );
}

/**
 * The context the last assistant turn carried, and how full the context was
 * when the latest automatic compaction fired, if one has.
 * Returns null if no usage record is found.
 */
async function estimateContextTokens(transcriptPath) {
  let raw;
  try {
    raw = await readFile(transcriptPath, 'utf8');
  } catch {
    return null;
  }
  let tokens = null;
  let compactedAt = null;
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec?.subtype === 'compact_boundary') {
      const meta = rec.compactMetadata;
      if (meta?.trigger === 'auto' && Number(meta.preTokens) > 0) compactedAt = Number(meta.preTokens);
      continue;
    }
    if (rec?.type !== 'assistant') continue;
    const usage = rec?.message?.usage;
    if (!usage || typeof usage !== 'object') continue;
    const input = Number(usage.input_tokens) || 0;
    const cacheCreate = Number(usage.cache_creation_input_tokens) || 0;
    const cacheRead = Number(usage.cache_read_input_tokens) || 0;
    tokens = input + cacheCreate + cacheRead;
  }
  return tokens === null ? null : { tokens, compactedAt };
}

async function loadState() {
  try {
    const raw = await readFile(STATE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    /* missing or malformed — start fresh */
  }
  return {};
}

async function saveState(state) {
  try {
    await mkdir(path.dirname(STATE_PATH), { recursive: true });
    await writeFile(STATE_PATH, JSON.stringify(state), 'utf8');
  } catch {
    /* nothing to do — throttling is best-effort */
  }
}

function pruneState(state, now) {
  const out = {};
  for (const [id, ts] of Object.entries(state)) {
    if (typeof ts === 'number' && now - ts < STATE_PRUNE_MS) out[id] = ts;
  }
  return out;
}

function formatThousands(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

main().catch(async (err) => {
  if (!process.env.HANDOFF_HOOK_DEBUG) return;
  try {
    const { appendFile } = await import('node:fs/promises');
    const logPath = path.join(CONFIG_DIR, 'handoff-hook.log');
    await mkdir(path.dirname(logPath), { recursive: true });
    await appendFile(
      logPath,
      `${new Date().toISOString()} context-handoff-nudge: ${err?.stack ?? err}\n`,
      'utf8',
    );
  } catch {
    /* nothing to do */
  }
});

