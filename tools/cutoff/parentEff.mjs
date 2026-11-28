// Each parent's handoff cost as calls at its handoff context, priced like the page: 0.1 read, 1.8 write, 5 output.
import { readFileSync } from 'node:fs';
if (process.argv.slice(2).some((a) => a === '-h' || a === '--help')) { console.log('usage: node parentEff.mjs <records.jsonl from reorientCost.mjs>'); process.exit(0); }
if (process.argv.slice(2).some((a) => a.startsWith('-'))) { console.error('unknown flag; usage: node parentEff.mjs <records.jsonl from reorientCost.mjs>'); process.exit(2); }
const call = (ctx) => 0.1 * ctx + 1.8 * 2906 + 5 * 609;
const xs = readFileSync(process.argv[2], 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => r.parentCost != null);
const eff = xs.map((r) => r.parentCost / call(r.parentCtx)).sort((a, b) => a - b);
const q = (p) => eff[Math.floor(p * (eff.length - 1))];
console.log(`n ${eff.length}  effective calls p25 ${q(0.25).toFixed(1)}  median ${q(0.5).toFixed(1)}  p75 ${q(0.75).toFixed(1)}`);
const ratio = xs.map((r) => r.parentCost / r.parentCalls / call(r.parentCtx)).sort((a, b) => a - b);
console.log(`a parent call costs ${ratio[Math.floor(ratio.length / 2)].toFixed(2)}x a call at its context (median)`);
