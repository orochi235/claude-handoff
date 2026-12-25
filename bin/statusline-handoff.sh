#!/bin/bash
# A minimal Claude Code statusline that shows the handoff badges.
#
# Run it as-is (settings.json: "statusLine": {"type":"command","command":"~/.claude/statusline-handoff.sh"})
# or lift the lines under "the badges" into a statusline you already have.
#
# ⏏ means a handoff is staged for this directory, so the next /clear will
# resume from it; the resume hook deletes the file as it fires, so it clears
# itself. ⏻ means there is nothing to carry: no handoff staged and the tracked
# tree is clean. Neither can see the conversation — a plan agreed and not yet
# written down is invisible to both, so dark is not a promise.

DIM=$'\033[2m'
RESET=$'\033[0m'

input=$(cat)
cwd=$(printf '%s' "$input" | jq -r '.workspace.current_dir // .cwd // ""' 2>/dev/null)
[ -z "$cwd" ] && cwd="$PWD"

# --- the badges ---
# These are the rules of hooks/staged-files.mjs. A staged file is named by the
# cwd with its slashes as dashes, or by a hash when another directory has that
# name, and records the directory it is for. One that records none was staged by
# 0.4.0 or earlier and goes by its name alone. (That name is NOT the
# slashes-and-dots rule Claude Code uses for transcript paths.)
handoff=""
staging="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/handoff"
here=$(cd "$cwd" 2>/dev/null && pwd -P) || here="$cwd"
slug() { printf '%s' "$1" | tr '/' '-'; }
for hf in "$staging/$(slug "$cwd").json" "$staging/$(slug "$here").json" "$staging"/[0-9a-f]*.json; do
  [ -f "$hf" ] || continue
  owner=$(jq -r '.cwd // ""' "$hf" 2>/dev/null)
  case "$hf" in "$staging"/-*) owner=${owner:-$here} ;; esac
  if [ "$owner" = "$here" ]; then
    handoff=" ${DIM}⏏${RESET}"
    break
  fi
done

# Untracked files are ignored: scratch is normal, and counting it keeps ⏻ dark.
ready=""
if [ -z "$handoff" ] && git -C "$cwd" rev-parse --git-dir >/dev/null 2>&1 \
  && [ -z "$(git -C "$cwd" status --porcelain --untracked-files=no 2>/dev/null)" ]; then
  ready=" ${DIM}⏻${RESET}"
fi

printf '%s%s%s' "$(basename "$cwd")" "$handoff" "$ready"

