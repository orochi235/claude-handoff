// Runs the measuring scripts on made-up transcripts. Run with: node --test tools/cutoff/*.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const scratch = mkdtempSync(join(tmpdir(), 'cutoff-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const run = (script, ...args) => execFileSync(process.execPath, [join(import.meta.dirname, script), ...args], { encoding: 'utf8' });

const user = (text, more = {}) => ({ type: 'user', message: { role: 'user', content: text }, ...more });
const call = (id, usage, tools = [], timestamp = '2026-11-01T00:00:00Z') => ({
  type: 'assistant', timestamp,
  message: { id, usage, content: tools.map(([name, input = {}]) => ({ type: 'tool_use', name, input })) },
});
const calls = (n, usage, timestamp) => Array.from({ length: n }, (_, i) => call(`m${i}`, usage(i), [], timestamp));
const usage = (read, write, out, more = {}) => ({ input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: out, ...more });

/** A projects root holding these sessions, each a name and its records. */
function transcripts(sessions, entrypoint = {}) {
  const root = mkdtempSync(join(scratch, 'root-'));
  mkdirSync(join(root, 'p'));
  for (const [name, records] of Object.entries(sessions)) {
    const lines = [{ type: 'system', entrypoint: entrypoint[name] ?? 'cli' }, ...records].map((r) => JSON.stringify(r));
    writeFileSync(join(root, 'p', `${name}.jsonl`), `${lines.join('\n')}\n`);
  }
  return root;
}
const records = (script, root, ...flag) => {
  const out = join(scratch, 'records.jsonl');
  run(script, root, '2026-10-01', ...flag, out);
  return readFileSync(out, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
};
const sessionShape = (root) => JSON.parse(run('sessionCost.mjs', root).split('\n')[0]);

test('sessionCost averages only the sessions its other figures count', () => {
  const root = transcripts({
    counted: calls(30, (i) => usage(1000 * i, 2000, 500)),
    headless: calls(30, () => usage(0, 90000, 9000)),
    short: calls(5, () => usage(0, 90000, 9000)),
    old: calls(30, () => usage(0, 90000, 9000), '2026-09-01T00:00:00Z'),
  }, { headless: 'sdk-cli' });
  assert.deepEqual(sessionShape(root), { sessions: 1, baseK: 2, growthPerCall: 1000, writePerCall: 2000, outPerCall: 500 });
});

test('reorientCost credits a tool to the call that ran it, not the latest one', () => {
  const root = transcripts({
    s: [
      call('a', usage(0, 1000, 0)),
      call('b', usage(0, 1000, 0)),
      call('a', usage(0, 1000, 0), [['Edit']]),
      ...calls(5, () => usage(0, 1000, 0)),
    ],
  });
  assert.equal(records('reorientCost.mjs', root)[0].editCalls, 1);
});

test('every script leaves out a session with no date', () => {
  const root = transcripts({
    dated: [user('one'), user('two'), user('three'), ...calls(30, () => usage(0, 2000, 500))],
    undated: [user('one'), user('two'), user('three'), ...calls(30, () => usage(0, 4000, 500), null)],
  });
  assert.equal(sessionShape(root).sessions, 1);
  assert.equal(records('reorientCost.mjs', root).length, 1);
  assert.equal(records('turnCost.mjs', root, '--out').length, 1);
  assert.match(run('callMix.mjs', root), /^1 sessions/);
});

const shortLived = (write) => ({ cache_creation: { ephemeral_5m_input_tokens: write, ephemeral_1h_input_tokens: 0 } });

test('reorientCost prices a cache write by its lifetime', () => {
  const costToEdit = (more) => {
    const root = transcripts({ s: [call('edit', usage(0, 1000, 0, more), [['Edit']]), ...calls(5, () => usage(0, 0, 0))] });
    return records('reorientCost.mjs', root)[0].editCost;
  };
  assert.equal(costToEdit(shortLived(1000)), 1250);
  assert.equal(costToEdit({}), 2000);
});

test('sessionCost prices new tokens by kind and lifetime', () => {
  const costAt100k = (each) => {
    const root = transcripts({ s: calls(31, (i) => each(10000 + 1000 * i)) });
    return Number(/^ 100 +(\S+)/m.exec(run('sessionCost.mjs', root))[1]);
  };
  const longLived = costAt100k((read) => usage(read, 4000, 0));
  assert.equal(costAt100k((read) => usage(read, 4000, 0, shortLived(4000))) < longLived, true);
  assert.equal(costAt100k((read) => usage(read, 0, 0, { input_tokens: 4000 })) < longLived, true);
});

test("parentEff prices a call by the page's defaults", () => {
  const file = join(scratch, 'parents.jsonl');
  writeFileSync(file, `${JSON.stringify({ parentCalls: 10, parentCost: 70000, parentCtx: 100000 })}\n`);
  assert.match(run('parentEff.mjs', file), /^n 1 .* median \d+\.\d /);

  const copy = join(scratch, 'page');
  mkdirSync(copy);
  copyFileSync(join(import.meta.dirname, 'parentEff.mjs'), join(copy, 'parentEff.mjs'));
  writeFileSync(join(copy, 'handoff-point.html'), 'const MEASURED = { B: 1, w: 1000, o: 100, pr: 0.2, pw: 10, po: 50 };');
  assert.match(execFileSync(process.execPath, [join(copy, 'parentEff.mjs'), file], { encoding: 'utf8' }), /^n 1 .* median 2\.0 .*\na parent call costs 0\.20x/);
});
