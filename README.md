# handoff

A Claude Code plugin that carries work across a `/clear`.

Claude Code can already resume a session (`--continue`, `--resume`) and compact one. What it has no
convention for is the deliberate reset: you clear because the context is full or the thread has
wandered, and everything the session knew that was not written down goes with it. This plugin adds
the missing half — a session stages a handoff before it clears, and the next session in that
directory wakes up already holding it.

## Install

```
/plugin marketplace add orochi235/claude-handoff
/plugin install handoff
```

Requires `node` on your `PATH`. Without it the hook exits silently and nothing else changes.

## What it does

**A skill** (`/handoff`) that fires when a session is about to end — before Claude suggests
`/clear`, a compact, or a fresh session. It writes the handoff into whatever document your repo
already uses, then stages a small JSON pointer.

**A `SessionStart` hook** that reads that pointer, hands its contents to the new session, and
deletes it. Delivery happens once; a handoff is never replayed.

The staged file lives at `$CLAUDE_CONFIG_DIR/handoff/<cwd-with-slashes-as-dashes>.json`, or under a
hash of the directory's path when another directory already has that name. `bin/stage-handoff.mjs`
writes it. It records which directory it is for, so a session anywhere else leaves it alone, and
holds two strings, either of which can be left out:

```json
{
  "cwd": "/Users/ada/src/widget",
  "additionalContext": "Injected as context in the new session.",
  "initialUserMessage": "Delivered as if the user typed it, so the successor starts working."
}
```

The two strings map to fields Claude Code's `SessionStart` hook output already supports. The plugin is a
convention on top of a native mechanism, not a workaround.

**A `UserPromptSubmit` hook** with three tiers. Past 175k tokens, the token-cheapest place to hand off (measured in
`tools/cutoff/`), it asks Claude once per session to offer a handoff at the first stopping point it judges good,
without breaking off work. Past 250k it tells Claude to hand off at its next stopping point, and again after 15
minutes or another 50k tokens; past 300k, to finish the step in hand and hand off. The trigger is cost, not room:
every turn rereads the whole context, so a turn at 700k costs seven times one at 100k.
`HANDOFF_GENTLE_THRESHOLD` moves the gentle offer, `HANDOFF_CONTEXT_THRESHOLD` the nudge, and `HANDOFF_NUDGE=off`
silences it.

**A statusline badge** (`bin/statusline-handoff.sh`). `⏏` means a handoff is staged, so the next
clear resumes from it; `⏻` means there is nothing to carry — nothing staged and the tracked tree is
clean. A plugin cannot set your statusline, so point `statusLine` in `settings.json` at the script
in the installed plugin, or lift the lines under `--- the badges ---` into the statusline you have.

## What makes a handoff worth reading

The skill carries the rules, but two are worth stating up front, because they are what separates a
handoff that works from one that reads well and helps nobody.

**Its content is the decisions that exist nowhere else.** Not a summary of the diff — the successor
can read the diff. What it cannot recover is why you chose this approach over the one you spent an
hour on, what the user said they wanted, and which of the obvious next steps is already ruled out.

**Never write a number the act of writing invalidates.** "Three commits ahead of origin" is false by
the time anyone reads it, and the successor believes it. Name the branch and let the reader run
`git log --oneline @{u}..HEAD`.

## Scope

The handoff document is the durable artifact; the staged JSON is a convenience that gets the next
session to it. If you move the work to a different directory, the pointer strands unread — write
the document into the repo where the work lives.

MIT licensed.

Run each `hooks/*.test.sh` to prove the hooks, the writer, and the badge against a scratch config dir, and
`node --test tools/cutoff/*.test.mjs` to prove the measuring scripts on made-up transcripts.
