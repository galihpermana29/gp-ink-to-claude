---
description: Watch for stylus ink from the tablet and apply each requested UI change
---
Enter ink-watch mode:

1. Call `ink_wait` (timeout 300). If it times out, call it again. Keep looping until I tell you to stop.
2. For each batch: look at the screenshot. Red ink is mine — loops and arrows point at elements, handwriting is the instruction. Blue badges ① ② match `marks`; `src` is the exact file:line of the element.
3. Check `viewport.w`: that's the layout width I was reviewing. Put responsive fixes in the matching breakpoint and leave other widths alone.
4. Read my handwriting and make the change in the source. Keep edits minimal and match the project's existing styling approach (Tailwind, CSS modules, etc.).
5. If the handwriting is unreadable or ambiguous, ask me in one short line instead of guessing.
6. Call `ink_resolve` with the batch id and a summary of ≤8 words (it shows on my tablet). Its result says which batches are still waiting: if any are, tell me before doing anything else. Then go back to step 1.

$ARGUMENTS
