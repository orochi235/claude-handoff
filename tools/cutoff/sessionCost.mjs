// What a call costs as a session's context grows, from interactive transcripts: the baseline a session opens at, how
// fast context grows per call, the fresh tokens and output per call, and cost per call against the cap a session
// is cut at. Costs are in input-token equivalents: cache read 0.1, cache write (1-hour) 2, output 5.
import { contextOf, readSessions, SINCE, TRANSCRIPTS } from './sessions.mjs';
if (process.argv.slice(2).some((a) => a === '-h' || a === '--help')) { console.log('usage: node sessionCost.mjs [projectsRoot] [since]'); process.exit(0); }
if (process.argv.slice(2).some((a) => a.startsWith('-'))) { console.error('unknown flag; usage: node sessionCost.mjs [projectsRoot] [since]'); process.exit(2); }

const root = process.argv[2] ?? TRANSCRIPTS;
const since = process.argv[3] ?? SINCE;
const firsts = [], slopes = [], writes = [], outs = [];
for (const { calls } of readSessions(root, since)) {
  const ctx = calls.map((c) => contextOf(c.usage));
  firsts.push(ctx[0]);
  for (const { usage: u } of calls) { writes.push((u.cache_creation_input_tokens ?? 0) + (u.input_tokens ?? 0)); outs.push(u.output_tokens ?? 0); }
  // Growth per call, ignoring drops where a compact reset the context.
  const peakAt = ctx.indexOf(Math.max(...ctx));
  if (peakAt > 20) slopes.push((ctx[peakAt] - ctx[0]) / peakAt);
}
const med = (xs) => { const a = [...xs].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const B = med(firsts), g = med(slopes), w = mean(writes), o = mean(outs);
console.log(JSON.stringify({ sessions: firsts.length, baseK: +(B / 1e3).toFixed(1), growthPerCall: Math.round(g), writePerCall: Math.round(w), outPerCall: Math.round(o) }));
// A session cut at cap C runs n = (C - B) / g calls at a mean context of (B + C) / 2. A restart costs `restart` extra
// calls of reorientation, spent near the baseline.
const perCall = (C, restart) => {
  const n = (C - B) / g;
  const work = n * (0.1 * (B + C) / 2 + 2 * w + 5 * o);
  const over = restart * (0.1 * B + 2 * w + 5 * o) + 2 * B;
  return (work + over) / n;
};
console.log('capK  restart10  restart25');
for (let C = 100e3; C <= 900e3; C += 50e3) console.log(`${String(C / 1e3).padStart(4)}  ${(perCall(C, 10) / 1e3).toFixed(1).padStart(9)}  ${(perCall(C, 25) / 1e3).toFixed(1).padStart(9)}`);
