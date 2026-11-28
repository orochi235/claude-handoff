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
 * Throttling: once a session crosses the threshold we warn, then warn again
 * after `WARN_COOLDOWN_MS` (15 min) or once context has grown another
 * `WARN_GROWTH` (50k) tokens, whichever comes first. State lives in
 * `$CLAUDE_CONFIG_DIR/context-reminder-state.json` keyed by session_id.
 *
 * Thresholds are set by cost rather than by room: every turn rereads the whole
 * context, so a turn at 700k costs seven times one at 100k. Three tiers:
 * - past `GENTLE` (175k, the token-cheapest cutoff measured by
 *   tools/cutoff/), once per session, Claude is asked to offer a handoff at the
 *   first stopping point it judges good, without breaking off work;
 * - past the threshold (250k), a nudge to hand off at the next natural
 *   stopping point, throttled as below;
 * - past `URGENT` (300k), finish the step in hand, then hand off.
 *
 * Env:
 *   HANDOFF_NUDGE              set to `off` to silence this hook entirely
 *   HANDOFF_GENTLE_THRESHOLD   tokens before the gentle offer (default 175000)
 *   HANDOFF_CONTEXT_THRESHOLD  tokens before the nudge (default 250000)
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

const DEFAULT_GENTLE = 175_000;
const DEFAULT_THRESHOLD = 250_000;
const URGENT = 300_000;
const WARN_COOLDOWN_MS = 15 * 60 * 1000;
const WARN_GROWTH = 50_000;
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
  const tokens = measured;
  const threshold = Number(process.env.HANDOFF_CONTEXT_THRESHOLD) || DEFAULT_THRESHOLD;
  const gentle = Number(process.env.HANDOFF_GENTLE_THRESHOLD) || DEFAULT_GENTLE;
  if (tokens < Math.min(gentle, threshold)) return;

  const now = Date.now();
  const state = await loadState();
  const last = sessionId ? state[sessionId] : undefined;
  const prior = typeof last === 'object' && last ? last : typeof last === 'number' ? { at: last } : {};

  if (tokens < threshold) {
    // The gentle offer comes once per session; without a session id it can't be kept to once.
    if (!sessionId || prior.gentleAt) return;
    state[sessionId] = { ...prior, gentleAt: now };
    await saveState(pruneState(state, now));
    emit(
      `🌱 Context is ~${formatThousands(tokens)} tokens, past ${formatThousands(gentle)}, where a handoff costs ` +
        'fewest tokens per turn. No need to stop now: keep going, and at the first good stopping point you judge ' +
        '(a task finished, a commit made, a wait on a job), offer the user a handoff in one line. If they agree, ' +
        "update the repo's handoff doc and stage the resume file (the handoff skill does both), then suggest `/clear`.",
    );
    return;
  }

  // Throttle: warn on the first crossing, then again after the cooldown or
  // once context has grown WARN_GROWTH past the last warning.
  if (typeof prior.at === 'number' && now - prior.at < WARN_COOLDOWN_MS && tokens - (prior.tokens ?? 0) < WARN_GROWTH) return;
  if (sessionId) {
    state[sessionId] = { ...prior, at: now, tokens };
    await saveState(pruneState(state, now));
  }

  const how =
    "update the repo's handoff doc and stage $CLAUDE_CONFIG_DIR/handoff/<cwd with \"/\" replaced by \"-\">.json " +
    'with a pointer to it and the next action (the handoff skill does both), then suggest `/clear`. ' +
    'Never suggest clearing before the handoff is on disk: the fresh session cannot recover what exists only in this one.';
  const message = tokens >= URGENT
    ? `🛑 Context is ~${formatThousands(tokens)} tokens. Every turn rereads all of it, so each now costs about ` +
      `${(tokens / 100_000).toFixed(0)}× a turn at 100k. Finish the step in hand, then hand off before taking on more: ${how} ` +
      'Tell the user in one line that you are doing this and why.'
    : `⚠️ Context is ~${formatThousands(tokens)} tokens (nudges from ${formatThousands(threshold)}). Every turn rereads all of it, ` +
      'so long sessions cost far more per turn than fresh ones. At the next natural stopping point (a task finished, a ' +
      `commit made, a wait on a job), hand off: ${how} Don't break off in-flight work to do it; say in one line that you ` +
      'will hand off at the next stopping point.';

  emit(message);
}

function emit(message) {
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
 * The context the last assistant turn since the latest compaction carried.
 * Returns null if no such usage record is found.
 */
async function estimateContextTokens(transcriptPath) {
  let raw;
  try {
    raw = await readFile(transcriptPath, 'utf8');
  } catch {
    return null;
  }
  let tokens = null;
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec?.subtype === 'compact_boundary') {
      tokens = null;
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
  return tokens;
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
  for (const [id, entry] of Object.entries(state)) {
    const at = typeof entry === 'number' ? entry : Math.max(entry?.at ?? 0, entry?.gentleAt ?? 0);
    if (now - at < STATE_PRUNE_MS) out[id] = entry;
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

