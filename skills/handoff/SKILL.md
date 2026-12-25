---
name: handoff
description: Write a handoff so work survives into a fresh session, and stage it so that session wakes up holding it. Use before suggesting /clear, a compact, or a new session; when context is running out with work unfinished; and on "write a handoff", "hand this off", "pick this up later".
---

# Handoff

A handoff is what a session leaves behind so the next one does not have to be re-taught the task.
It is written to a file, and staged as JSON that this plugin's SessionStart hook delivers to
whichever session next starts in this directory.

## Never suggest clearing before the handoff is on disk

`/clear`, `/compact` and "start a fresh session" all discard the conversation. A cleared session
with no handoff loses the task entirely and the user re-explains it from scratch.

So the order is fixed: **write the handoff, stage it, and only then say clearing is safe.** Not
"clear and I'll pick it up" — the next session cannot, unless something durable says how.

## 1. Write it where the repo already keeps one

Find the existing handoff and edit it. A second one is a second place for the same thing to rot.
In order: a file the repo already has (`docs/HANDOFF.md`, `HANDOFF.md`, `NOTES.md`), whatever the
user's `CLAUDE.md` specifies, then `docs/HANDOFF.md` as the default.

It names the branch or worktree, what is done, what is next, and **every decision made in
conversation that is not in the code**. That last one is the whole point. The rest is recoverable
from git; a decision that exists only in a transcript is not.

### Never write a number the act of writing invalidates

"Three commits ahead of origin" becomes false the moment you commit the sentence saying it, and
the successor takes it at face value. The same goes for file counts, test counts and line numbers.
State what stays true independent of the commit you are about to make, or name the command that
recomputes it — `git log --oneline @{u}..HEAD` beats any number you could write.

## 2. Stage the resume file

Give the plugin's writer the directory the next session will start in, normally the one this
session started in, and the handoff on stdin:

```sh
node "${CLAUDE_PLUGIN_ROOT}/bin/stage-handoff.mjs" /Users/ada/src/widget <<'JSON'
{
  "additionalContext": "Points at the handoff doc and names the branch.",
  "initialUserMessage": "The first thing the next session should do."
}
JSON
```

It prints the file it staged. Let it choose the name: two directories can share the obvious one, and
it records which directory the handoff is for, so that no other directory's session is given it.

If the command cannot run, write the file yourself. It is
`$CLAUDE_CONFIG_DIR/handoff/<directory with / replaced by ->.json`, where `$CLAUDE_CONFIG_DIR`
defaults to `~/.claude`, so `~/.claude/handoff/-Users-ada-src-widget.json` here. Only `/` becomes
`-`; a dot stays a dot. Add the directory's real path, with symlinks resolved, as a third field,
`"cwd"`. If that file is there already with a different `cwd`, it is another directory's: leave it,
and say that this handoff is in the doc but not staged.

Either field can be left out, and both are plain text. `additionalContext` is injected as context;
`initialUserMessage` is delivered as if the user had typed it, so the successor starts working
rather than waiting.

**It is a pointer, never a copy.** If it restates the handoff doc, cut the restatement and link.
Its only job is to get the successor to the doc and tell it what to do first.

The hook delivers this once and deletes it. A handoff is never replayed.

## 3. Then say clearing is safe

Only now. Mention the file you wrote and the branch it concerns.

## Trap: an unconsumed handoff strands silently

The file is consumed by the next session that starts *in that same directory*. Start the successor
somewhere else and the handoff sits there unread, looking staged and being dead. If the work is
moving to a different worktree, write the doc into the repo where the work lives — the staged JSON
is a convenience, and the doc is what actually survives.
