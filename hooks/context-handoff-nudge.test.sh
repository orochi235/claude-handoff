#!/usr/bin/env bash
# Proves the tiers of context-handoff-nudge.mjs against a scratch config dir and fake transcripts.
set -u
HOOK="$(cd "$(dirname "$0")" && pwd)/context-handoff-nudge.mjs"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export CLAUDE_CONFIG_DIR="$TMP/config"
unset HANDOFF_CONTEXT_THRESHOLD HANDOFF_GENTLE_THRESHOLD HANDOFF_NUDGE
mkdir -p "$CLAUDE_CONFIG_DIR"
fail=0
check() { # name expected actual
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected [$2] got [$3]"; fail=1; fi
}
at() { # session tokens -> the hook's additionalContext, or nothing
  local t="$TMP/$1.jsonl"
  printf '{"type":"assistant","message":{"usage":{"input_tokens":0,"cache_read_input_tokens":%s,"cache_creation_input_tokens":0}}}\n' "$2" > "$t"
  printf '{"session_id":"%s","transcript_path":"%s"}' "$1" "$t" | node "$HOOK" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{if(s.trim())process.stdout.write(JSON.parse(s).hookSpecificOutput.additionalContext)})'
}
tier() { case "$1" in *"🛑"*) echo urgent ;; *"⚠️"*) echo nudge ;; *"🌱"*) echo gentle ;; "") echo none ;; *) echo other ;; esac; }

echo "1/6 stays silent under the cheapest handoff point"
check "170k" none "$(tier "$(at s1 170000)")"

echo "2/6 offers a handoff gently once past it, and only once"
check "180k" gentle "$(tier "$(at s1 180000)")"
check "200k" none "$(tier "$(at s1 200000)")"
check "240k" none "$(tier "$(at s1 240000)")"

echo "3/6 nudges at 250k even right after the gentle offer"
check "250k" nudge "$(tier "$(at s1 250000)")"
check "260k, inside the cooldown" none "$(tier "$(at s1 260000)")"

echo "4/6 presses past 300k once context has grown 50k"
check "305k" urgent "$(tier "$(at s1 305000)")"

echo "5/6 a session that jumps past 250k gets the nudge, not the gentle offer"
check "255k" nudge "$(tier "$(at s2 255000)")"

echo "6/6 the thresholds move by env, and HANDOFF_NUDGE=off silences every tier"
check "gentle at 100k" gentle "$(HANDOFF_GENTLE_THRESHOLD=100000 tier "$(HANDOFF_GENTLE_THRESHOLD=100000 at s3 120000)")"
check "nudge at 150k" nudge "$(tier "$(HANDOFF_CONTEXT_THRESHOLD=150000 at s4 160000)")"
check "off" none "$(tier "$(HANDOFF_NUDGE=off at s5 400000)")"

[ "$fail" = 0 ] && echo "all passed" || echo "FAILURES"
exit "$fail"
