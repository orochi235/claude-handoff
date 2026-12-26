# Where to cut a session

Tools for choosing the context size at which a Claude Code session should hand off, so a turn uses the fewest tokens.
Each call re-reads the whole context, so calls get dearer as a session runs; each handoff costs the parent's last
calls at full context plus the successor's start. The cheapest cutoff balances the two.

`handoff-point.html` is the interactive model: a curve of cost per call (and per turn, a fixed multiple) against the
cutoff, with turns, calls and cost per session, a comparison table, and every input adjustable. Its defaults come from
the scripts below. It is published as a private Claude artifact, "Handoff Point"; this file is its source.

## Measuring

Every script reads Claude Code transcripts under `$CLAUDE_CONFIG_DIR/projects` (default `~/.claude/projects`), takes
interactive (`cli`) sessions since a date (default `2026-10-01`), and prices tokens in input-token equivalents:
cache read 0.1, 5-minute cache write 1.25, 1-hour write 2, output 5. Pass `-h` for usage. `sessions.mjs` reads the
transcripts for all of them, and `weights.mjs` holds the prices. `parentEff.mjs` alone reads another script's records
and prices a call by the page's defaults, so run it again after changing them.

| Script | Measures | Page default it sets |
|---|---|---|
| `sessionCost.mjs` | Opening context, growth per call, new tokens and output per call | Session shape |
| `turnCost.mjs` | Calls and cost per turn, and the mix of cost by token kind, including the 1-hour / 5-minute write split | Calls per turn; cache write price |
| `reorientCost.mjs` | A successor's calls and cost to its baton ack and to its first edit, against a fresh session's; a parent's calls and cost from the handoff skill to its end | Successor's start; extra rework |
| `parentEff.mjs` | Each parent's handoff cost as calls at its own context, from `reorientCost.mjs`'s records | Parent's calls writing it |
| `callMix.mjs` | What calls do: tools per call, text-only calls, calls sent back to work by a background task or a hook | Nothing; explains calls per turn |

Raw per-session records (`--out` or the records argument) are a few hundred lines; write them to a temp directory.

## Findings (2026-11-28, one work account, 287–341 sessions, 38 handoffs)

These and the page's defaults predate three corrections: `sessionCost.mjs` averaged new tokens and output over sessions
it should have left out, `reorientCost.mjs` priced 5-minute cache writes as 1-hour ones, and it could credit a tool to
the wrong call. They need measuring again.

- The cheapest cutoff at the measured defaults is 175k, about 491k tokens per turn; 300k costs 12.6% more per turn,
  500k 44.8% more.
- A turn is a median 17.6 calls. Three in four calls run Bash; hooks add about 2% of calls and background-task
  wake-ups 6.4%. Only 11.5% of calls batch more than one tool.
- Cache reads are 77% of weighted cost.
- A turn adds about 23.4k of context, so a nudge two turns before a 300k cutoff falls at 253k.
- A successor reaches its first edit in the same calls and tokens as a fresh session, so a handoff costs no catch-up
  beyond its start.
