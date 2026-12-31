// What interactive calls do: tools per call by name, calls that end a turn with text only, and calls that follow a
// hook (a blocked tool, or a stop hook that sent the model back to work).
// Usage: node callMix.mjs [projectsRoot] [since]
import { readSessions, SINCE, TRANSCRIPTS } from './sessions.mjs';

const args = process.argv.slice(2);
if (args.includes('-h') || args.includes('--help')) { console.log('usage: node callMix.mjs [projectsRoot] [since]'); process.exit(0); }
const root = args[0] ?? TRANSCRIPTS;
const since = args[1] ?? SINCE;

const byTool = {}; let calls = 0, textOnly = 0, parallel = 0, afterHook = 0, sessions = 0;
const hookKinds = {};
for (const session of readSessions(root, since)) {
  sessions++; calls += session.calls.length;
  for (const { tools } of session.calls) {
    if (!tools.length) textOnly++;
    if (tools.length > 1) parallel++;
    const names = new Set(tools.map((t) => (t.name.startsWith('mcp__') ? t.name.split('__').slice(0, 2).join('__') : t.name)));
    for (const nm of names) byTool[nm] = (byTool[nm] ?? 0) + 1;
  }
  let pendingHook = null, stopped = null;
  for (const { record: r, line, opensCall } of session.events) {
    // A stop_hook_summary closes every turn. A call after one, with no message from the person in between, was
    // sent back to work: by a background task's notification, a blocking stop hook, or something else injected.
    if (r.type === 'system' && r.subtype === 'stop_hook_summary') { stopped = r.preventedContinuation || (r.hookErrors ?? []).length ? 'stop hook' : 'other'; continue; }
    if (r.type === 'user' && stopped) {
      const c = r.message?.content; const t = typeof c === 'string' ? c : Array.isArray(c) ? c.map((q) => q.text ?? (q.type === 'tool_result' ? '<tool_result>' : '')).join(' ') : '';
      if (/<task-notification>/.test(t)) stopped = 'background task';
      else if (/Stop hook/i.test(t) || r.isMeta) stopped = stopped === 'other' ? 'hook or meta message' : stopped;
      else if (t.trim() && !/^<tool_result>/.test(t)) stopped = null;
      continue;
    }
    if (r.type !== 'assistant' && /PreToolUse.*(blocked|denied)|blocking error/i.test(line)) { pendingHook = 'blocked tool'; continue; }
    if (!opensCall) continue;
    if (stopped) { pendingHook = stopped; stopped = null; }
    if (pendingHook) { afterHook++; hookKinds[pendingHook] = (hookKinds[pendingHook] ?? 0) + 1; pendingHook = null; }
  }
}
const pct = (x) => `${(100 * x / calls).toFixed(1).padStart(5)}%`;
console.log(`${sessions} sessions, ${calls.toLocaleString()} calls since ${since}`);
console.log(`text only (no tool): ${pct(textOnly)}   several tools in one call: ${pct(parallel)}   sent back to work after a stop, or after a blocked tool: ${pct(afterHook)} ${JSON.stringify(hookKinds)}`);
console.log('\nshare of calls using each tool');
for (const [k, v] of Object.entries(byTool).sort((a, b) => b[1] - a[1]).slice(0, 22)) console.log(`${pct(v)}  ${k}`);
