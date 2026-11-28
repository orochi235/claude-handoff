// What a session restart costs, measured from interactive transcripts on both sides of a handoff:
// - successor: sessions that open on a handoff (a baton prompt or a staged handoff); calls and cost until its ack
//   (baton) and until its first edit (Edit/Write/NotebookEdit, or a Bash that commits);
// - parent: calls and cost from its handoff or pass-the-baton skill call to its last call.
// Cost per call in input-token equivalents: input 1, cache read 0.1, cache write 2 (1-hour), output 5.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
if (process.argv.slice(2).some((a) => a === '-h' || a === '--help')) { console.log('usage: node reorientCost.mjs [projectsRoot] [since] [records.jsonl]'); process.exit(0); }
if (process.argv.slice(2).some((a) => a.startsWith('-'))) { console.error('unknown flag; usage: node reorientCost.mjs [projectsRoot] [since] [records.jsonl]'); process.exit(2); }

const root = process.argv[2] ?? `${process.env.CLAUDE_CONFIG_DIR ?? `${process.env.HOME}/.claude`}/projects`;
const since = process.argv[3] ?? '2026-10-01';
const out = process.argv[4];
const EDIT = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const HANDOFF_SKILLS = /^(handoff(:handoff)?|pass-the-baton)$/;
const costOf = (u) => (u.input_tokens ?? 0) + 0.1 * (u.cache_read_input_tokens ?? 0) + 2 * (u.cache_creation_input_tokens ?? 0) + 5 * (u.output_tokens ?? 0);
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => p.text ?? '').join(' ') : '');

const records = [];
for (const p of readdirSync(root)) {
  const dir = join(root, p);
  if (!statSync(dir).isDirectory()) continue;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.jsonl'))) {
    let entry = null, start = null, opening = '', handoffAt = -1;
    const calls = []; const seen = new Set();
    for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
      if (!line) continue;
      if (entry === null) { const m = /"entrypoint":"([^"]*)"/.exec(line); if (m) entry = m[1]; }
      let r; try { r = JSON.parse(line); } catch { continue; }
      // The opening: hook context and the first real user messages, before any call.
      if (calls.length === 0 && opening.length < 20000) opening += ` ${line.slice(0, 4000)}`;
      if (r.type !== 'assistant' || !r.message?.usage) continue;
      const id = r.message.id;
      const tools = (r.message.content ?? []).filter((c) => c.type === 'tool_use');
      if (seen.has(id)) { calls.at(-1).tools.push(...tools); continue; }
      seen.add(id); start ??= r.timestamp;
      calls.push({ cost: costOf(r.message.usage), ctx: (r.message.usage.input_tokens ?? 0) + (r.message.usage.cache_read_input_tokens ?? 0) + (r.message.usage.cache_creation_input_tokens ?? 0), tools: [...tools] });
    }
    if (entry !== 'cli' || calls.length < 5 || start < since) continue;
    const firstIdx = (pred) => calls.findIndex((c) => c.tools.some(pred));
    const sum = (a, b) => calls.slice(a, b).reduce((s, c) => s + c.cost, 0);
    const opensOnHandoff = /baton\.mjs ack|HANDOFF\.md|Handoff: \//.test(opening);
    const ack = firstIdx((t) => t.name === 'Bash' && /baton\.mjs ack/.test(t.input?.command ?? ''));
    const edit = firstIdx((t) => EDIT.has(t.name) || (t.name === 'Bash' && /git commit/.test(t.input?.command ?? '')));
    const skill = firstIdx((t) => t.name === 'Skill' && HANDOFF_SKILLS.test(t.input?.skill ?? ''));
    records.push({ file: f, start, calls: calls.length, opensOnHandoff, baton: ack >= 0,
      ackCalls: ack >= 0 ? ack + 1 : null, ackCost: ack >= 0 ? sum(0, ack + 1) : null,
      editCalls: edit >= 0 ? edit + 1 : null, editCost: edit >= 0 ? sum(0, edit + 1) : null,
      firstCtx: calls[0].ctx,
      parentCalls: skill >= 0 ? calls.length - skill : null, parentCost: skill >= 0 ? sum(skill) : null,
      parentCtx: skill >= 0 ? calls[skill].ctx : null });
  }
}
if (out) writeFileSync(out, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
const q = (xs, p) => { const a = xs.filter((x) => x !== null).sort((x, y) => x - y); return a.length ? a[Math.floor(p * (a.length - 1))] : NaN; };
const row = (label, xs, scale = 1, digits = 0) => console.log(`${label.padEnd(36)} ${String(xs.filter((x) => x !== null).length).padStart(4)}  ${[0.25, 0.5, 0.75].map((p) => (q(xs, p) / scale).toFixed(digits).padStart(8)).join('')}`);
const succ = records.filter((r) => r.opensOnHandoff);
const fresh = records.filter((r) => !r.opensOnHandoff);
console.log(`${'measure'.padEnd(36)} ${'n'.padStart(4)}  ${'p25'.padStart(8)}${'median'.padStart(8)}${'p75'.padStart(8)}`);
row('successor: calls to ack', succ.map((r) => r.ackCalls));
row('successor: cost to ack (k)', succ.map((r) => r.ackCost), 1e3, 1);
row('successor: calls to first edit', succ.map((r) => r.editCalls));
row('successor: cost to first edit (k)', succ.map((r) => r.editCost), 1e3, 1);
row('successor: opening context (k)', succ.map((r) => r.firstCtx), 1e3, 1);
row('fresh session: calls to first edit', fresh.map((r) => r.editCalls));
row('fresh session: cost to first edit (k)', fresh.map((r) => r.editCost), 1e3, 1);
row('parent: calls from handoff skill', records.map((r) => r.parentCalls));
row('parent: cost from handoff skill (k)', records.map((r) => r.parentCost), 1e3, 1);
row('parent: context at handoff (k)', records.map((r) => r.parentCtx), 1e3, 1);
