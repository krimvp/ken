# T7 blind review

I judged every point from the 13 screenshots alone. I read no code and no docs. The screenshot number is in brackets at the start of each point.

## Home (01)

1. **What it is for.** [01] It is the front door. It tells me what the project is, how big it is, what changed lately, and where to go next.
2. **What I would do first.** [01] I would press "Open its brief", because it is the only filled button. It is also the first thing my eye lands on.
3. **The most important thing.** [01] I most need the one-paragraph summary of what the project is. That sits in the second card. The top card is a tour step about one part ("Code sandbox"), and it is bigger. For someone who has lost track of their own project, the summary should come first, or the tour card should say why Code sandbox is the place to start.
4. **What I read twice.**
   - [01] "Go on with the tour: Code sandbox". "Go on" says I started a tour. Nothing on the page shows the tour or how far I got, except "1 of 5 parts opened" further down.
   - [01] "THE MAIN PROCESS / The engine core after the split". I don't know what "the split" is. The label means something only to whoever drew it.
   - [01] "WHAT IT IS, IN ITS OWN WORDS" and "IN KEN'S MODEL'S WORDS". It took me a moment to see that the first is a quote from the README and the second is a rewrite. The two paragraphs say nearly the same thing.
   - [01] "Read what Eval harness does". It is not clear why this link names Eval harness while the big heading names Code sandbox.
   - [01] The README quote ends in "(`@earendil-works/pi-agent-...", with a stray backtick from the markdown source.
   - [01] The CONCEPTS list on the right holds the same five boxes that ARCHITECTURE calls "parts". Two names for one thing.
5. **What could go.** [01] Either the README quote or the model's rewrite could go. They overlap almost word for word. The small diagram in the top card is decoration and says nothing the Architecture card below doesn't. The stats card has a lot of empty space under "Lately".

## Architecture, how the code is split (02)

1. **What it is for.** [02] It shows the five parts of the project and how they use each other.
2. **What I would do first.** [02] I would read the five cards, then click the one I know least. The cards are clear and easy to read.
3. **The most important thing.** [02] The five parts and their one-line descriptions. They are the most prominent thing on the screen, as they should be.
4. **What I read twice.**
   - [02] "grades runs with" on the arrow from Test suite to Eval harness. Read as a sentence it says "Test suite grades runs with Eval harness", and I could not tell which one does the grading.
   - [02] The top-right bar reads "LAYERS  Processes  Changes  What you know". "LAYERS" looks like a fourth button, but it is a label. I could not tell whether these toggle overlays or go to other pages.
   - [02] "Draw it another way". I don't know what it will do or whether it costs a model run.
   - [02] "14 files and folders at this level are in no part." I don't know if I should worry about that.
   - [02] The bar icon beside "New to you" and "Read". It looks like a signal-strength meter, and I had to guess that it means how well I know the part.
   - [02] The small corner icon on each card (arrows pointing inward). Its purpose is not clear.
5. **What could go.** [02] The minimap in the bottom right. All five parts already fit on the screen.

## Architecture, where it runs (03)

1. **What it is for.** [03] It shows which processes and machines the parts run in, and what talks to what at run time.
2. **What I would do first.** [03] I would follow the lines from Plugin engine to "Model endpoint (Ollama Cloud)" to see where the model calls go.
3. **The most important thing.** [03] Which process holds what. The process boxes do that, but the lines cross and bend so much that the picture is harder to read than 02.
4. **What I read twice.**
   - [03] "Code..." in the Sandbox worker thread box and "aigent CLI..." in the middle box are cut off.
   - [03] "Also runs here". I worked out after a while that the dashed card is a second copy of a part that lives elsewhere. A first look reads it as a separate part.
   - [03] "aigent CLI..." has "Eval harness" under it and a small chip icon with no label. I could not tell whether this is the Eval harness part or something else.
   - [03] The "multeval" box is grey and empty. I don't know what it is or why it has no description.
   - [03] "Session transcript files" stands alone with no line to anything.
5. **What could go.** [03] The minimap again. "Key" could fold into the view itself, since the meaning of dashed boxes and grey boxes should be plain without it.

## Processes (04)

1. **What it is for.** [04] It shows one process, "The engine core after the split", as seven steps in a row. It also offers to draw more processes.
2. **What I would do first.** [04] I would read the seven steps left to right, then press one to see its code.
3. **The most important thing.** [04] The seven steps. They are prominent, but the text in each is a dense fragment that is hard to scan.
4. **What I read twice.**
   - [04] "builds the enabler, passing describeTools in". I could not work this out without the code.
   - [04] Step 1 "builds the pipeline, which gates and runs each resolved call" comes before step 4 "asks it to resolve each call's name and arguments". Running before resolving looks out of order.
   - [04] "restores the records a transcript carried on resume". This reads like a step that only happens on resume, but it sits at the end of the main line.
   - [04] "Its brief" with a clock icon. A clock suggests history or time, not a brief.
   - [04] "As lanes" shows a single lane, so the word "lanes" does not explain itself here.
5. **What could go.** [04] The top-left tile repeats the title of the card below it. With only one process, it adds a large empty band between the tile and the "KEN CAN DRAW" panel.

## Changes (05)

1. **What it is for.** [05] It shows what changed over a span of days, which parts it touched, and lets me pick a pull request or commit to review.
2. **What I would do first.** [05] I would press "Walk me through it" or pick "Pull request #110".
3. **The most important thing.** [05] Which parts changed and by how much. The part map at the bottom does this well. Plugin engine "8 files +693 -495" stands out. The bar chart takes more room than the answer it gives.
4. **What I read twice.**
   - [05] The bar numbers (2, 2, 1, 11, 37, 8, 70, 3, 6, 6) have no unit. I could not tell if they are commits, files or lines.
   - [05] The pull request marks above the bars ("⌥ 1", "⌥ 7", "⌥ 7", "⌥ 21") stack in two rows near 25 Oct and 8 Nov. I could not tell which bar each belongs to.
   - [05] "the span on show: drag across the bars to change where it starts". I had to read this twice.
   - [05] The chart runs from 18 Oct to today, about six weeks. The span buttons only offer "7 days" and "30 days".
   - [05] The tabs "Decisions" and "Live" give no hint of what they hold.
5. **What could go.** [05] "A day earlier" and "A day later" duplicate the drag on the chart. The second row of pull request marks could merge into the first.

## You (06)

1. **What it is for.** [06] It shows which parts I have read, what ken has noted about me, and lets me leave a note on how I like things explained.
2. **What I would do first.** [06] I would look at the map to see that only Plugin engine is "Read", then write a note in the box.
3. **The most important thing.** [06] What I know and don't know yet. The map shows it clearly. The one solid part against four dashed ones reads at a glance.
4. **What I read twice.**
   - [06] "Not right" under each record. I don't know what happens if I press it: does it delete the record, or flag it?
   - [06] The heading "HOW YOU LIKE THINGS SHOWN" sits over the question "What should ken remember for your next questions?" The heading and the question point at different things.
   - [06] "WHERE THESE FILES ARE" prints a long temporary path that breaks in the middle of a word ("smok / e/projects").
5. **What could go.** [06] The full file path. A short "Stored on this computer, outside the project" with a copy button would do.

## The part drawer (07)

1. **What it is for.** [07] It is a short brief on one part (Plugin engine): what it does, where it sits, and the things to know about it, each backed by quotes from the code.
2. **What I would do first.** [07] I would read the "5 THINGS TO KNOW" list.
3. **The most important thing.** [07] The five things to know. They are prominent and well made. The small pictures ("denied", "records", "one way in") help.
4. **What I read twice.**
   - [07] The footer reads "Sideways 4 / What it is next to", "Questions 4 / Worth asking", "Deeper 6 / Inside it". It took me a moment to see these are links to more content and not scores.
   - [07] "an out-of-unit import throws at load". "Out-of-unit" is jargon I could not decode.
   - [07] With the drawer open, the canvas toolbar shrinks to three bare icons with no labels.
5. **What could go.** [07] The mini map of parts in the drawer repeats the big map that is still visible to the left. On desktop it could go. On the phone (11) it earns its place.

## The reply thread (08)

1. **What it is for.** [08] It is ken's answer to "Walk me through the merge of pull request #110". It shows which folders the change touched, then walks through it step by step. A right column says what ken checked.
2. **What I would do first.** [08] I would read the yellow "May be out of date" note, then open "src", since it holds most of the change.
3. **The most important thing.** [08] What the change did. The folder grid answers "where", but the step-by-step part that answers "what" starts below the fold.
4. **What I read twice.**
   - [08] "The change touched 3 of the project's 6 parts. The parts are the top folders: nobody has named the parts of this project yet." Every other screen shows five named parts.
   - [08] "ken found all 47 quotes in git." followed by "No quote shows the 58 changed blocks, in src/engine.ts, ...". I could not tell if this is good news or a warning.
   - [08] "The change touched 11 names that other code uses, in 93 places. No quote shows them. Details names them." I read this three times.
   - [08] "6 more folders / 1 file: 12 lines added, 9 removed". Six folders for one file seems odd.
   - [08] At the top, a line of text is cut off under the header: "How should ken explain engine modules and tarball packaging to you?"
5. **What could go.** [08] "Files at the top / Not touched" and the other "Not touched" tiles. The change only touched three, so the empty ones could shrink to one line.

## The error (13)

1. **What it is for.** [13] It tells me that ken's model did not answer my question, and why.
2. **What I would do first.** [13] I would press "Ask again".
3. **The most important thing.** [13] That it failed, and that it is safe to retry. The card says so, and "Ask again" is clear.
4. **What I read twice.**
   - [13] "If it names the key, the address or the model, fix that setting and restart ken open." The message is "The model endpoint is busy: 429.", which names none of those. That advice does not fit a busy server. Waiting and retrying is the right advice here.
   - [13] Above the question it says "ken's model wrote the explanations, and ken did not check them. In a boxed card, ken found each quoted line in git." There are no explanations and no cards on this screen.
   - [13] The page title is "A reply" and the top right says "ken is done." Neither is true in a plain sense. Nothing replied, and nothing got done.
   - [13] The question is underlined like a link. I could not tell what pressing it would do.
5. **What could go.** [13] The "Nothing to check" column. It takes half the screen to say there is nothing to say. The disclaimer paragraph at the top could go too.

## Phone (09, 10, 11)

- [09] The bottom bar labels "Architecture" and "Processes" nearly touch. They are the widest words, and the tap targets look narrow.
- [09] The chat and theme buttons in the top bar are icons only. The chat icon gives no hint that it means "Ask ken".
- [09] The link "Review the merge of pull request #110: 10 files, 2 parts" breaks across two lines in the middle of "10 files". It reads as two links.
- [09] The README quote is cut short at "skills and hook...".
- [10] The diagram runs off the right edge. The edge labels "ex..." and "r..." are cut off, and the curves leave the screen. I would have to pan sideways to follow them.
- [10] The phone layout stacks parts in a column, but the side lines still go off to the right. The vertical lines read well, the side ones do not.
- [10] The per-card corner button is small and sits at the top right of each card, a hard reach for a right thumb on a tall phone.
- [11] The close button sits in the top right corner, the hardest spot to reach with one hand.
- [11] The third "thing to know" is hidden behind the footer buttons. Only "The plugin is the engine's only" shows.
- [11] The footer buttons drop their subtitles ("What it is next to", "Worth asking", "Inside it"). Without them, "Sideways 4" means even less than on desktop.
- [11] The "Pictures first / Balanced / More words" control is at the top. It is easy to read but hard to reach.

## Dark (12)

- [12] Most text reads well. The teal button and white text have good contrast.
- [12] The Architecture boxes at the bottom keep their light pastel fills (pink, mint, pale cyan) on a dark page. They glare, and they don't match the dark thumbnail in the top card, which uses dark fills.
- [12] The grey "and 11 more" and the gray section labels ("WHAT IT IS, IN ITS OWN WORDS", "minutes to read") are on the dim side, but still readable.

## Contradictions

- [01] "Lately: 30 commits and merges landed on the main branch in the last 30 days ... The newest is from yesterday." In [05] there is a bar of 6 at "today", and the header reads "6 commits ... 22 Nov to today".
- [01] "30 commits and merges ... in the last 30 days". In [05] the bars inside the last 30 days read 8, 70, 3, 6 and 6, and the pull request marks there add up to more than 20. If the bars are commits, the totals do not match. If they are not commits, the chart needs a unit.
- [05] "Walk me through it / One run of ken's model, a minute or two." The same promise appears in [04] and [13]. In [08] the walk-through of the same pull request reads "8 min 33 s".
- [01] "Review the merge of pull request #110: 10 files, 2 parts". [05] agrees with "2 parts" plus "1 changed file is in no part". [08] says "The change touched 3 of the project's 6 parts" and "nobody has named the parts of this project yet".
- [01], [06] "1 of 5 parts opened" and "aigent / 5 parts". [08] "the project's 6 parts".
- [01] The list is headed "CONCEPTS". The same five items are "parts" in [01] ARCHITECTURE, [02], [06] and [07] ("PART").
- [13] "ken's model wrote the explanations ... In a boxed card, ken found each quoted line in git." The same screen says "This reply has no cards, so there is no quote to check."
- [13] "ken is done." The card says "ken's model did not reply".
- [03] "Model endpoint (Ollama Cloud)". [02], [07] and [01] say "any OpenAI-compatible model". That is not a hard clash, but a reader may wonder if Ollama is the only option.

## Text cut off or running out of its box

- [01] The README quote ends in "(`@earendil-works/pi-agent-...".
- [09] The README quote ends in "skills and hook...".
- [03] "Code..." in the Sandbox worker thread box.
- [03] "aigent CLI..." in the middle cyan box.
- [03] In the "Session transcript files" cylinder, the word "Session" sits on the top rim of the shape.
- [06] The file path breaks mid-word across lines ("smok / e/projects", "b0824 / fd1c").
- [08] A line of text is cut off by the header at the top of the thread ("How should ken explain engine modules and tarball packaging to you?").
- [10] Edge labels "ex..." and "r..." are cut by the screen edge.
- [11] The third "thing to know" is cut off by the footer buttons.
- [05] "Tell its story" is cut off at the bottom of the page. That is likely just the scroll position.

## The three things I would change first

1. **Make the numbers agree.** The count of parts (5, 2, 3 of 6), the count of commits (30 in 30 days, a bar of 70, "newest is from yesterday" next to a bar at today), and the promised run time ("a minute or two" against 8 min 33 s) all clash [01, 05, 08]. A reader who sees two of these will stop trusting the rest.
2. **Fix the failure screen.** Give advice that matches the error, which here is "wait and ask again". Drop the paragraph about cards and quotes, and don't say "ken is done" [13].
3. **Label what is unlabelled.** Give the bar chart a unit, explain the bar icon next to "New to you" and "Read", and say what "Sideways 4", "Questions 4", "Deeper 6", "Not right" and "Draw it another way" do [02, 05, 06, 07, 11].

## The three things that work best

1. **The part map in [02].** Five colored cards, each with one plain sentence and a "New to you" or "Read" tag, tell me what the project is made of in ten seconds.
2. **The part drawer in [07] and [11].** "5 THINGS TO KNOW", each with a small picture and "Show the 7 quotes it rests on", is the most useful thing on the page. It reads well on the phone too.
3. **The "You" map in [06] and the changed-parts map in [05].** Each shows at a glance where I stand: which part I have read, and which parts a change touched and by how much ("8 files +693 -495").
