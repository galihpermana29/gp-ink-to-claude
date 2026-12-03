---
description: Stop watching for ink (ends /ink or /ink-research) and report what is still open
---
Stop ink-watch mode now. This overrides the rule to keep looping in `/ink` and `/ink-research`.

(This command only runs once the current turn ends, or when I press ctrl+enter to interrupt it. Mid-loop, typing `stop` or creating `.ink/stop` (`touch .ink/stop` in another terminal) works without interrupting.)

1. Don't call `ink_wait` again, and don't start any new subagent.
2. If a build or PR prep subagent is running, it is editing the code the tablet shows: let it finish so nothing is left half-edited. Check its diff as usual, and if it did what I picked, call `ink_resolve` for its batch. Tell me in one line that you are waiting for it.
   Research and Figma subagents only read code or draft in Figma: don't wait for them, and ignore their reports if they arrive later.
   Queued builds that haven't started stay queued: don't start them.
3. Call `ink_list` and tell me what is still open, one line per batch: its label if it had one (B2), its id, and where it stood (waiting for my pick, researched, queued, not yet looked at).
   Don't resolve these: they stay open, so the next `/ink` or `/ink-research` asks whether to pick them up.
4. Say that watching has stopped, that the dev server and tunnel are still running (the tablet still works, and `/ink-research` or `/ink` starts watching again), and that quitting Claude shuts them down.
5. Then end your turn. From here on, answer my messages normally and don't go back to watching unless I run `/ink` or `/ink-research` again.

$ARGUMENTS
