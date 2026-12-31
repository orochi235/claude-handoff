// Calls and cost per user turn in interactive sessions, measured directly, and the token mix behind a call's cost.
// A turn is one message the person typed (not a tool result, hook, command wrapper or baton prompt).
// Costs are in input-token equivalents, by weights.mjs.
// Usage: node turnCost.mjs [projectsRoot] [since] [--out records.jsonl]
import { writeFileSync } from 'node:fs';
import { readSessions, SINCE, TRANSCRIPTS } from './sessions.mjs';
import { pricesOf, tokensOf, total } from './weights.mjs';

const args = process.argv.slice(2);
if (args.includes('-h') || args.includes('--help')) { console.log('usage: node turnCost.mjs [projectsRoot] [since] [--out records.jsonl]'); process.exit(0); }
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? args.splice(outAt, 2)[1] : null;
const root = args[0] ?? TRANSCRIPTS;
const since = args[1] ?? SINCE;

function isTurn(r) {
  if (r.type !== 'user' || r.isMeta || r.message?.role !== 'user') return false;
  const c = r.message.content;
  let s;
  if (typeof c === 'string') s = c;
  else if (Array.isArray(c)) { if (c.some((p) => p.type === 'tool_result')) return false; s = c.map((p) => p.text ?? '').join(' '); }
  else return false;
  s = s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  return !!s && !/^<(command-|local-command|task-notification)|^Caveat:/.test(s) && !/baton\.mjs ack/.test(s);
}

const records = [];
for (const { file, start, calls, events } of readSessions(root, since)) {
  const turns = events.filter((e) => isTurn(e.record)).length;
  if (turns < 3) continue;
  const t = { input: 0, read: 0, w5: 0, w1h: 0, wUnsplit: 0, out: 0 };
  for (const { usage } of calls) for (const [kind, n] of Object.entries(tokensOf(usage))) t[kind] += n;
  const parts = pricesOf(t);
  records.push({ file, start, turns, calls: calls.length, ...t, cost: Math.round(total(parts)), parts });
}
if (out) writeFileSync(out, records.map((r) => JSON.stringify(r)).join('\n') + '\n');

const q = (xs, p) => { const a = xs.filter(Number.isFinite).sort((x, y) => x - y); return a[Math.floor(p * (a.length - 1))]; };
const row = (label, xs, d = 1) => console.log(`${label.padEnd(36)} ${[0.25, 0.5, 0.75].map((p) => q(xs, p).toFixed(d).padStart(9)).join('')}`);
const R = records;
console.log(`${R.length} sessions since ${since}\n${'per session'.padEnd(36)} ${'p25'.padStart(9)}${'median'.padStart(9)}${'p75'.padStart(9)}`);
row('turns', R.map((r) => r.turns), 0);
row('calls', R.map((r) => r.calls), 0);
row('calls per turn', R.map((r) => r.calls / r.turns));
row('cost per call (k)', R.map((r) => r.cost / r.calls / 1e3));
row('cost per turn (k)', R.map((r) => r.cost / r.turns / 1e3));
const sum = (k) => R.reduce((s, r) => s + r[k], 0);
const sumP = (k) => R.reduce((s, r) => s + r.parts[k], 0);
const tot = ['input', 'read', 'w5', 'w1h', 'out'].reduce((s, k) => s + sumP(k), 0);
console.log(`\npooled: ${(sum('calls') / sum('turns')).toFixed(1)} calls per turn, ${(tot / sum('turns') / 1e3).toFixed(1)}k per turn, ${(tot / sum('calls') / 1e3).toFixed(1)}k per call`);
console.log('share of weighted cost:', ['input', 'read', 'w5', 'w1h', 'out'].map((k) => `${k} ${(100 * sumP(k) / tot).toFixed(1)}%`).join(', '));
console.log(`cache writes: 5-minute ${sum('w5').toLocaleString()}, 1-hour ${sum('w1h').toLocaleString()}, unsplit ${sum('wUnsplit').toLocaleString()}`);
console.log(`per call: read ${(sum('read') / sum('calls') / 1e3).toFixed(1)}k, written ${((sum('w5') + sum('w1h') + sum('wUnsplit') + sum('input')) / sum('calls')).toFixed(0)}, output ${(sum('out') / sum('calls')).toFixed(0)}`);
