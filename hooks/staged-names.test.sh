#!/usr/bin/env bash
# Proves which directory gets a staged handoff: the writer, the hook, and the badge agree on names,
# and each still works beside a 0.4.0 counterpart, since a session keeps the hook it started with
# when the plugin is updated under it.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STAGE="$ROOT/bin/stage-handoff.mjs"
BADGE="$ROOT/bin/statusline-handoff.sh"
NEW="$ROOT/hooks/handoff-resume.mjs"
OLD="$ROOT/hooks/fixtures/handoff-resume-0.4.0.mjs"
TMP="$(cd "$(mktemp -d)" && pwd -P)"
trap 'rm -rf "$TMP"' EXIT
export CLAUDE_CONFIG_DIR="$TMP/config"
DIR="$CLAUDE_CONFIG_DIR/handoff"
# Two directories with one slug, and a third that only the dotted spelling confuses with DASHED.
A="$TMP/a/b-c"
B="$TMP/a-b/c"
DOTTED="$TMP/a/.b"
DASHED="$TMP/a/-b"
mkdir -p "$A" "$B" "$DOTTED" "$DASHED"
ln -s "$A" "$TMP/link"
fail=0
check() { # name expected actual
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected [$2] got [$3]"; fail=1; fi
}
fresh() { rm -rf "$DIR"; mkdir -p "$DIR"; }
old_name() { printf '%s/%s.json' "$DIR" "$(printf '%s' "$1" | tr '/' '-')"; }
old_skill() { printf '{"additionalContext":"%s"}' "$2" > "$(old_name "$1")"; } # directory text
new_skill() { printf '{"additionalContext":"%s"}' "$2" | node "$STAGE" "$1" > /dev/null; }
starts() { # hook directory -> the additionalContext a session starting there gets, or nothing
  printf '{"cwd":"%s","source":"clear"}' "$2" | node "$1" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{if(s)process.stdout.write(JSON.parse(s).hookSpecificOutput.additionalContext)})'
}
badge() { # directory -> staged, or dark
  case "$(printf '{"cwd":"%s"}' "$1" | bash "$BADGE")" in *⏏*) echo staged ;; *) echo dark ;; esac
}
left() { ls "$DIR" | wc -l | tr -d ' '; }

echo "1 two directories that share a slug each get their own"
fresh; new_skill "$A" "for a"; new_skill "$B" "for b"
check "badge for a" staged "$(badge "$A")"
check "badge for b" staged "$(badge "$B")"
check "b's session" "for b" "$(starts "$NEW" "$B")"
check "badge for b, delivered" dark "$(badge "$B")"
check "badge for a, still waiting" staged "$(badge "$A")"
check "a's session" "for a" "$(starts "$NEW" "$A")"
check "nothing left" 0 "$(left)"

echo "2 a handoff for one directory is not delivered to the other"
fresh; new_skill "$A" "for a"
check "b's session" "" "$(starts "$NEW" "$B")"
check "badge for b" dark "$(badge "$B")"
check "a's session" "for a" "$(starts "$NEW" "$A")"
fresh; new_skill "$DASHED" "for dashed"
check "dotted session" "" "$(starts "$NEW" "$DOTTED")"
check "dashed session" "for dashed" "$(starts "$NEW" "$DASHED")"

echo "3 staging again replaces the last one, whichever name it had"
fresh; new_skill "$A" "for a"; new_skill "$B" "stale"; starts "$NEW" "$A" > /dev/null
new_skill "$B" "current"
check "one file" 1 "$(left)"
check "b's session" "current" "$(starts "$NEW" "$B")"
check "b's next session" "" "$(starts "$NEW" "$B")"

echo "4 old skill, new hook"
fresh; old_skill "$A" "old"
check "badge" staged "$(badge "$A")"
check "session" "old" "$(starts "$NEW" "$A")"
check "nothing left" 0 "$(left)"
fresh; new_skill "$A" "first"; touch -d '1 minute ago' "$DIR"/*.json 2>/dev/null || touch -A -0100 "$DIR"/*.json
old_skill "$A" "second"
check "old skill staging over new" "second" "$(starts "$NEW" "$A")"
check "nothing left" 0 "$(left)"

echo "5 new skill, old hook"
fresh; new_skill "$A" "new"
check "old badge's test" present "$([ -f "$(old_name "$A")" ] && echo present || echo gone)"
check "session" "new" "$(starts "$OLD" "$A")"
check "the next session, on the new hook" "" "$(starts "$NEW" "$A")"
fresh; old_skill "$A" "first"; new_skill "$A" "second"
check "new skill staging over old" "second" "$(starts "$OLD" "$A")"
check "nothing left" 0 "$(left)"

echo "6 a symlink to the directory is the same directory"
fresh; new_skill "$TMP/link" "linked"
check "badge" staged "$(badge "$TMP/link")"
check "session in the real path" "" "$(starts "$NEW" "$B")"
check "session through the link" "linked" "$(starts "$NEW" "$TMP/link")"
fresh; new_skill "$A" "real"
check "badge through the link" staged "$(badge "$TMP/link")"
check "session through the link" "real" "$(starts "$NEW" "$TMP/link")"

echo "7 the writer refuses what the hook could not deliver"
fresh
for bad in 'not json' '{}' '{"additionalContext":3}' '{"initialUserMessage":""}'; do
  printf '%s' "$bad" | node "$STAGE" "$A" > /dev/null 2>&1
  check "$bad" 1 "$?"
done
printf '{"additionalContext":"x"}' | node "$STAGE" relative > /dev/null 2>&1
check "a relative directory" 1 "$?"
check "nothing staged" 0 "$(left)"

[ "$fail" = 0 ] && echo "all passed" || echo "FAILURES"
exit "$fail"
