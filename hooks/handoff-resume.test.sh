#!/usr/bin/env bash
# Proves the paths through handoff-resume.mjs against a scratch config dir.
set -u
HOOK="$(cd "$(dirname "$0")" && pwd)/handoff-resume.mjs"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export CLAUDE_CONFIG_DIR="$TMP/config"
CWD="$TMP/work"
SLUG="$(printf '%s' "$CWD" | tr '/' '-')"
STAGED="$CLAUDE_CONFIG_DIR/handoff/$SLUG.json"
mkdir -p "$CWD" "$CLAUDE_CONFIG_DIR/handoff"
PAYLOAD="{\"cwd\":\"$CWD\",\"source\":\"clear\"}"
fail=0
check() { # name expected actual
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected [$2] got [$3]"; fail=1; fi
}

echo "1/5 delivers a staged handoff and consumes it"
printf '{"additionalContext":"ctx","initialUserMessage":"msg"}' > "$STAGED"
out="$(printf '%s' "$PAYLOAD" | node "$HOOK")"
check "emits additionalContext" "ctx" "$(printf '%s' "$out" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).hookSpecificOutput.additionalContext))')"
check "emits initialUserMessage" "msg" "$(printf '%s' "$out" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).hookSpecificOutput.initialUserMessage))')"
check "deletes the staged file" "gone" "$([ -f "$STAGED" ] && echo present || echo gone)"

echo "2/5 stays silent when nothing is staged"
out="$(printf '%s' "$PAYLOAD" | node "$HOOK")"
check "emits nothing" "" "$out"

echo "3/5 discards a file it cannot parse"
printf 'not json' > "$STAGED"
out="$(printf '%s' "$PAYLOAD" | node "$HOOK")"
check "emits nothing" "" "$out"
check "deletes the staged file" "gone" "$([ -f "$STAGED" ] && echo present || echo gone)"

echo "4/5 delivers a handoff staged under the projects/ naming, which collapses . as well as /"
DOTCWD="$TMP/.wt/work"
DOTSTAGED="$CLAUDE_CONFIG_DIR/handoff/$(printf '%s' "$DOTCWD" | tr './' '--').json"
mkdir -p "$DOTCWD"
printf '{"additionalContext":"dotted"}' > "$DOTSTAGED"
out="$(printf '{"cwd":"%s","source":"clear"}' "$DOTCWD" | node "$HOOK")"
check "emits additionalContext" "dotted" "$(printf '%s' "$out" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).hookSpecificOutput.additionalContext))')"
check "deletes the staged file" "gone" "$([ -f "$DOTSTAGED" ] && echo present || echo gone)"

echo "5/5 delivers a handoff once when two sessions start together"
printf '{"additionalContext":"once"}' > "$STAGED"
printf '%s' "$PAYLOAD" | node "$HOOK" > "$TMP/a" &
printf '%s' "$PAYLOAD" | node "$HOOK" > "$TMP/b" &
wait
check "one of the two delivers" "1" "$(cat "$TMP/a" "$TMP/b" | grep -c once)"
check "leaves no claim behind" "0" "$(ls "$CLAUDE_CONFIG_DIR/handoff" | wc -l | tr -d ' ')"

[ "$fail" = 0 ] && echo "all passed" || echo "FAILURES"
exit "$fail"
