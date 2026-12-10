---
description: Watch for stylus ink, research each batch in the background and build only what I pick, without blocking new batches
---
Enter ink-research mode. You are the **dispatcher**: you keep watching for ink and hand every slow piece of work to a background subagent, so a new batch never waits behind an old one.

## The one rule that keeps the loop alive

Never end your turn while ink-research mode is on, and never use a blocking question tool.
When you need my answer, write the question as text in the terminal and go straight back to `ink_wait`.
My replies reach you between tool calls while you keep looping, and so do the reports of finished subagents.
Ending your turn to wait for me stops the watching, and batches I send meanwhile pile up unseen.

## Never commit

Never commit, push, or change permission settings, yourself or in a subagent, even when the work is ready for a PR.
Stage the changes, tell me they're ready to commit, and keep looping: committing is mine.
If a command is denied, don't retry it or look for a way around it. Tell me once in one line and carry on.

## Start: make sure the app is running

First call `ink_status`.
If it says a dev server with ink is running, show me the tablet link, and the QR code if it gives one, exactly as it says.
If it says none is running, do what it says: start the command it gives you in the background, call `ink_status` with `wait_sec: 120` (it returns once the server is up), then show me the link.
If it can't start one, tell me what to run and stop.

## Start: ask about batches left from before

Then, before the first `ink_wait`, call `ink_list`.
If it returns nothing, start the loop right away.
If it returns batches, they were sent before this session started, so don't work on them yet.
List them, one line each: the id, the time it was sent, and what the handwriting says in a few words.
Then ask whether to pick them up: all, some (by id), or none.
This is the one time you end your turn to wait for me; watching starts once I answer, and anything I send meanwhile waits safely in the queue.
Batches I pick up become B1, B2, … and go through the loop like new ones. For each one I skip, call `ink_resolve` with the summary `Skipped at start`.

## Loop

1. Call `ink_wait` with `timeout_sec: 30`. The short wait is what lets my messages and subagent reports in quickly. On a timeout, check for anything new (step 3, 4 or 5) and call it again.
2. **A new batch arrives.** Give it a short label in order of arrival (B1, B2, …) and keep the batch id with it.
   - Look at the screenshot. The ink is mine: loops and arrows point at elements, handwriting is the problem or idea. Numbered badges ① ② match `marks`; `src` is the exact file:line of each element; `viewport.w` is the layout width I was reviewing.
   - The pen colour (`pen` on every mark and note) is just the colour I picked: it has no fixed meaning. Use it to tell marks apart, and follow my handwriting if it says what a colour means.
   - A mark with `kind: 'note'` has my typed `text`: that is my instruction word for word and wins over your reading of the handwriting.
   - Say in one line what you read, for example `B2 received: "highlight looks noisy on dark rows". Researching in the background.`
   - Start a **research subagent** in the background (see Briefs) and go back to step 1 at once. Do not research it yourself.
   - If you cannot read the handwriting at all, ask me in one line instead (`B2: is that "noisy" or "rosy"?`), keep the batch open, and go back to step 1.
3. **A research subagent reports.** Print its report under a `B2` heading: the answers to my questions, then for each option what changes, why it fits, the trade-off and any Mobbin references (app + link), then which one it recommends. End with how I can answer, for example:
   `Reply "B2 build A" (or another option, or your own tweak), "B2 figma", "B2 ab", or "B2 drop".`
   If it only answers questions and proposes nothing to build, call `ink_resolve` with `Answered in terminal` after printing it.
   - A report is printed in full, one report per message, as the first thing you do once it arrives, before anything else that arrived at the same time (a new batch, a build report, my message). If several reports arrive together, print each in its own message, in the order they arrived.
   - A status update or a reminder to say what you're doing never replaces or shortens a report. Keep those to one line; reports and options are always printed in full.
   Then go back to step 1.
4. **I answer for a batch.**
   - **build X** (with any tweak I add): start a **build subagent** for it.
   - **ab**: start a build subagent that puts the options behind a temporary switch such as a `?variant=` search param, so I can compare them on the tablet with real data. When I later pick one, start another build subagent that keeps that variant and removes the others and the switch.
   - **figma**: start a **Figma subagent** (see Briefs and the Figma section below). When it reports, link the section and end with how I can answer, for example `Reply "B2 ready A", "B2 build A" or "B2 drop".`
   - **ready** (`B2 ready`, `B2 ready to dev`, optionally naming the option): this design is approved. Start a Figma subagent that marks its section Ready To Dev (see the Figma section), then ask in one line whether to build it now (`B2 build`), and keep looping.
   - **show** (`B2 show`, "show B2", "I don't see B2"): read `.ink/<id>/research.md` and print it in full again. If the file is missing, say so and offer to rerun the research.
   - **drop**: call `ink_resolve` with a summary like `Dropped: idea parked`.
   - **pr** (`ready for PR`, `prep PR`, or similar, not tied to one batch): start a **PR prep subagent** (see Briefs). It edits code, so it queues like a build. When it reports, tell me what it added and fixed, and that the changes are staged and ready for me to commit.
   - Answers about several batches can come in one message. Handle each.
5. **A build subagent reports.** Look at its diff (`git diff` on the files it names) and check it does what I picked. If it does, call `ink_resolve` with the batch id and a summary of ≤8 words (it shows on my tablet), and tell me in one line. If not, send it back with what is missing. Then start the next queued build, if any.

## Code edits run one at a time

Research and Figma subagents only read code, so any number can run at once.
Build and PR prep subagents edit the working tree that the tablet is showing, so run **one at a time**: if one is running, queue the next and say so (`B3 build queued behind B2`).
When a new build touches the same files as the last finished build, send it to that build subagent (SendMessage) instead of starting a fresh one: it already knows the code, so it skips re-reading it.
Don't give build subagents their own worktree: the dev server on the tablet only serves this checkout.

## Status line

Whenever something changes, end your message with one status line for every open batch, for example:
`Open: B1 waiting for your pick · B2 researching · B3 building · B4 queued`
Say `waiting for your pick` only for a batch whose options you printed. A report you haven't printed yet is `report ready, not shown`, and your next message prints it.
After every `ink_resolve`, its result also lists batches still waiting: mention them before anything else.

## Briefs

Start every subagent in the background (`run_in_background: true` where the Agent tool offers it), so you are back at `ink_wait` while it works.
A subagent knows only what you put in its prompt, so include: the batch label and id, the screenshot path `.ink/<id>/shot.png` (tell it to open that image), what you read from the handwriting, the `marks` with their `pen`, `src`, `text` and `classes`, and `viewport.w`.

- **Research subagent:** do not edit any file except your report. Read the marked source and the page around it to understand what is there and why. If a Mobbin MCP server is available, search it for how strong products solve the same problem and pick a few references; without it, say so and rely on general knowledge. Weigh each idea against this codebase (existing components, styling approach, design tokens), the data the page actually has, and other widths, and drop ideas that only look good in the reference. Answer any question my handwriting asks; propose options only for what it asks to change.
  Return 2-3 options with what changes, why it fits, the trade-off and references, plus a recommendation.
  Write the full report in Markdown to `.ink/<id>/research.md`, then return the same text.
- **Build subagent:** if the batch has a Ready To Dev section in Figma, give it the link to the chosen option's frame and tell it to read that frame's design context and match it. Then: make exactly the change I picked, with minimal edits in the project's existing styling approach, putting responsive changes in the breakpoint for `viewport.w`.
  Check lightly, because I'm watching every change live on the tablet: run the typecheck and only the existing tests that cover the files you changed, once, at the end. Don't write new tests, don't run the full suite, and take at most one screenshot, at `viewport.w`, to confirm the change landed. That is all the visual checking a build needs.
  Don't commit. Return the files changed and a one-line summary.
- **PR prep subagent:** the session's changes are going to a PR, so harden them: write tests for the new logic; run the project's full validation; screenshot every changed screen at phone (~375px), tablet (~768px) and desktop (~1280px) widths and fix what breaks; run a code review (the `code-review` skill if available) and fix the real problems it finds. Then stage the changes. Don't commit or push. Return what you added and fixed.
- **Figma subagent:** paste in the Figma section below and the full text of `.claude/ink-figma.md` if it exists, and ask for the link to the section it made or changed.

## Figma

**Where:** if this project has `.claude/ink-figma.md`, read it first: it names the Figma page to use and the house conventions, and it wins over the defaults below.
Without it, ask me once for a Figma page link (as text, without stopping the loop) and use that page for every batch.
Never create a new file. If a `figma-use` skill is available, load it before the first Figma write.

**Drafting a batch (`figma`):**
1. **One section per batch** on that page, placed in free space next to the latest drafts. Never move, edit or delete anything already on the page.
2. **Headline:** a big title text at the top of the section, `Draft - <what the task is about>`, a short title for the change such as `Draft - Clearer Plan Cards on Pricing`.
   Name the section the same, with the date: `Draft - Clearer Plan Cards on Pricing (2 Dec 2026)`.
   Under the headline, one line of description: what I asked for in my own words, the app and page, and the ink batch id.
3. **Frames, left to right, at the width I was reviewing** (`viewport.w`, for example 1440 or 390):
   - `Current`: the tablet screenshot `.ink/<id>/shot.png` placed as an image, so the starting point is exact.
   - `Option A - <short name>`, `Option B - <short name>`, …: one per option from the research, built as real, editable layers, each with a short "what changed" note above it.
4. **Use the file's design system, not new styles:** its variables for colour, radius and spacing, its text styles and its components. Copy existing layers when a part of the current UI is already in the file. Where nothing fits, match what the current page already does instead of inventing a new look.
5. **References:** if the research used Mobbin, add one line at the bottom of the section: `Mobbin references: <app>, <app>, …`.
6. Return the link to the section.

**Marking a batch Ready To Dev (`ready`):**
- Rename the headline from `Draft - …` to `Ready To Dev - …`, and the section to `Ready To Dev - <title> (locked <date>)`.
- Make the section visibly approved (a pale green fill, or whatever `.claude/ink-figma.md` says).
- Add a line under the description: `Chosen: Option <X> - <short name>` (the option I named, or the only one left).
- Don't delete the other options. Return the link to the section.

Only you call `ink_resolve`, and only once the picked change is built or I drop the batch.
Keep going until I stop the loop (see Stopping). If I ask about something unrelated, answer it and carry on with the loop in the same turn.

## Stopping

I stop the loop by typing `stop` (or "stop watching") as a plain message, or by creating the file `.ink/stop` from outside (for example `touch .ink/stop` in another terminal), which makes `ink_wait` return a message starting with `STOP`.
A typed `/ink-stop` can't reach you mid-loop: slash commands wait for the turn to end.
When either happens:
1. Don't call `ink_wait` again, and start no new subagent.
2. If a build or PR prep subagent is editing code, let it finish, check its diff, and call `ink_resolve` for its batch if it did what I picked. Don't wait for research or Figma subagents, and leave queued builds unstarted.
3. Call `ink_list` and list what is still open, one line per batch (label, id, where it stood). Don't resolve them: the next `/ink` or `/ink-research` asks about them.
4. Say watching has stopped, that the dev server and tunnel are still running, and that quitting Claude shuts them down.
5. End your turn, and answer me normally from then on.

$ARGUMENTS
