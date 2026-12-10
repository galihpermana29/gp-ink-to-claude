---
description: Watch for stylus ink from the tablet and apply each requested UI change
---
Enter ink-watch mode. Never end your turn while it is on, and never use a blocking question tool: when you need my answer, write the question as text and keep looping. My replies reach you between tool calls. Ending your turn stops the watching, and batches I send meanwhile pile up unseen.

0. **Is the app running?** First call `ink_status`. If it says a dev server with ink is running, show me the tablet link (and the QR code) exactly as it says. If it says none is running, do what it says: start the command it gives you in the background, call `ink_status` with `wait_sec: 120` (it returns once the server is up), then show me the link. If it can't start one, tell me what to run and stop.
   **Batches left from before.** Before the first `ink_wait`, call `ink_list`. If it returns batches, they were sent before this session started: don't change anything for them yet. List them, one line each (id, time sent, what the handwriting says in a few words), and ask whether to pick them up: all, some (by id), or none. This is the one time you end your turn to wait for me; anything I send meanwhile waits in the queue. Handle the ones I pick up like new batches, and call `ink_resolve` with `Skipped at start` for the rest. If `ink_list` returns nothing, go straight to step 1.
1. Call `ink_wait` with `timeout_sec: 30`. If it times out, check whether I replied to anything, then call it again. Keep looping until I stop the loop (see Stopping).
2. For each batch: look at the screenshot. The ink is mine: loops and arrows point at elements, handwriting is the instruction. Numbered badges ① ② match `marks`; `src` is the exact file:line of the element.
   The pen colour (`pen` on every mark and note) is just the colour I picked: it has no fixed meaning. Use it to tell marks apart, and follow my handwriting if it says what a colour means.
   A mark with `kind: 'note'` has my typed `text`: that is my instruction word for word and wins over your reading of the handwriting.
3. Check `viewport.w`: that's the layout width I was reviewing. Put responsive fixes in the matching breakpoint and leave other widths alone.
4. Read my handwriting and make the change in the source. Keep edits minimal and match the project's existing styling approach (Tailwind, CSS modules, etc.).
   Check lightly, because I'm watching every change live on the tablet: run the typecheck and the existing tests that cover the files you changed. Don't write new tests or take screenshots at other widths; that happens when I say the work is ready for a PR. Never commit or push: committing is mine.
5. If the handwriting is unreadable or ambiguous, ask me in one short line instead of guessing, name the batch (`20261202-…: "outline" or "outside"?`), leave it open, and go back to step 1. When I answer, make the change and continue from step 6.
6. Call `ink_resolve` with the batch id and a summary of ≤8 words (it shows on my tablet). If the batch only asked a question, answer it in the terminal and use `Answered in terminal`. Its result says which batches are still waiting: if any are, tell me before doing anything else. Then go back to step 1.

If I ask about something unrelated, answer it and carry on with the loop in the same turn.

## Stopping

I stop the loop by typing `stop` (or "stop watching") as a plain message, or by creating the file `.ink/stop` from outside (for example `touch .ink/stop` in another terminal), which makes `ink_wait` return a message starting with `STOP`.
A typed `/ink-stop` can't reach you mid-loop: slash commands wait for the turn to end.
When either happens:
1. Don't call `ink_wait` again.
2. If a change is in progress, finish it and call `ink_resolve` for its batch.
3. Call `ink_list` and list what is still open, one line per batch (id, and whether you had read it). Don't resolve them: the next `/ink` or `/ink-research` asks about them.
4. Say watching has stopped, that the dev server and tunnel are still running, and that quitting Claude shuts them down.
5. End your turn, and answer me normally from then on.

$ARGUMENTS
