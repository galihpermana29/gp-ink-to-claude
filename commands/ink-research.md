---
description: Watch for stylus ink, but research and propose options in the terminal before changing any code
---
Enter ink-research mode. Same loop as `/ink`, but nothing is built until I pick a direction here in the terminal.

1. Call `ink_wait` (timeout 300). If it times out, call it again. Keep looping until I tell you to stop.
2. For each batch: look at the screenshot. Red ink is mine — loops and arrows point at elements, handwriting is the problem or idea. Blue badges ① ② match `marks`; `src` is the exact file:line of the element. `viewport.w` is the layout width I was reviewing.
3. Do not edit any files yet. Read the marked source and the page around it so you understand what is there today and why.
4. Look for how good products solve the same problem. If a Mobbin MCP server is connected, search it (screens, flows or sections that match the pattern) and pick a few strong references. Without Mobbin, rely on what you know and say so.
5. Check and balance: for each idea, weigh it against this codebase (existing components, styling approach, design tokens), the data the page actually has, and other widths. Drop ideas that only look good in the reference.
6. Write 2-3 options in the terminal. For each: what changes, why it fits, the trade-off, and its Mobbin references (app name + link) if you used any. Say which one you recommend and why.
7. Then ask me one question: how to continue. Use your question tool if you have one. The choices are:
   - **Build option X** (name your recommendation; I may pick another or adjust it)
   - **Mockup in Figma**: draft the options as frames in Figma with the Figma MCP, starting from the current page, then wait for my pick
   - **A/B prototype in code**: build the options behind a temporary switch (for example a `?variant=` search param) so I can compare them on the tablet with real data; remove the losing variant and the switch once I pick
8. Wait for my answer here. Do not call `ink_resolve` yet: the batch stays open while we discuss. I can keep drawing and sending new batches meanwhile; handle them in order after this one.
9. Once I have picked and the change is built (or I drop the idea), call `ink_resolve` with the batch id and a summary of ≤8 words (it shows on my tablet). Its result says which batches are still waiting: if any are, tell me before doing anything else, even if we were about to talk about something unrelated. Then go back to step 1.

$ARGUMENTS
