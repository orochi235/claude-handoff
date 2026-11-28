// Calls and cost per user turn in interactive sessions, measured directly, and the token mix behind a call's cost.
// A turn is one message the person typed (not a tool result, hook, command wrapper or baton prompt).
// Cost in input-token equivalents: input 1, cache read 0.1, 5-minute cache write 1.25, 1-hour write 2, output 5.
// Usage: node turnCost.mjs [projectsRoot] [since] [--out records.jsonl]
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
if (args.includes('-h') || args.includes('--help')) { console.log('usage: node turnCost.mjs [projectsRoot] [since] [--out records.jsonl]'); process.exit(0); }
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? args.splice(outAt, 2)[1] : null;
const root = args[0] ?? `${process.env.CLAUDE_CONFIG_DIR ?? `${process.env.HOME}/.claude`}/projects`;
const since = args[1] ?? '2026-10-01';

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
for (const p of readdirSync(root)) {
  const dir = join(root, p);
  if (!statSync(dir).isDirectory()) continue;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.jsonl'))) {
    let entry = null, start = null, turns = 0, calls = 0;
    const t = { input: 0, read: 0, w5: 0, w1h: 0, wUnsplit: 0, out: 0 };
    const seen = new Set();
    for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
      if (!line) continue;
      if (entry === null) { const m = /"entrypoint":"([^"]*)"/.exec(line); if (m) entry = m[1]; }
      let r; try { r = JSON.parse(line); } catch { continue; }
      if (isTurn(r)) { turns++; continue; }
      const u = r.message?.usage;
      if (r.type !== 'assistant' || !u || seen.has(r.message.id)) continue;
      seen.add(r.message.id); start ??= r.timestamp; calls++;
      t.input += u.input_tokens ?? 0; t.read += u.cache_read_input_tokens ?? 0; t.out += u.output_tokens ?? 0;
      const cc = u.cache_creation;
      if (cc && (cc.ephemeral_5m_input_tokens != null || cc.ephemeral_1h_input_tokens != null)) {
        t.w5 += cc.ephemeral_5m_input_tokens ?? 0; t.w1h += cc.ephemeral_1h_input_tokens ?? 0;
      } else t.wUnsplit += u.cache_creation_input_tokens ?? 0;
    }
    if (entry !== 'cli' || calls < 30 || !start || start < since || turns < 3) continue;
    const parts = { input: t.input, read: 0.1 * t.read, w5: 1.25 * t.w5, w1h: 2 * (t.w1h + t.wUnsplit), out: 5 * t.out };
    const cost = Object.values(parts).reduce((a, b) => a + b, 0);
    records.push({ file: f, start, turns, calls, ...t, cost: Math.round(cost), parts });
  }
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
