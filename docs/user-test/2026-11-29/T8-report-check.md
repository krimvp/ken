# T8: a second reader checks the report against its sources

Read: report.md, T1 to T5, T7, decisions.tsv (15 rows when I finished, so 4 more than when I started). I also read the `history.jsonl` files under `UT/homes/`, `UT/evidence/smoke-ask.txt` and `t6-jobs.log`, ran git in the repo copies, and opened 30 cited places in `/home/user/ken/src` (ken HEAD is 1595237, the commit the report names). "Report N" means line N of report.md.

Kinds: **num** is a wrong or unsourced number, **quote** is a quote that is not word for word, **cause** is a wrong file or line, **strength** is a claim stronger than its source, **sev** is severity or a missing finding, **verdict** is about the verdict or the five fixes, **log** is about how the test ran, **plain** is about plain words.

## Problems, most serious first

1. **log, strength. Report 5.** "Each major finding below was seen again by a second party: I re-ran it, or read the code it points at, or checked it against git."
   The log's verify rows cover T5-8, T5-14 (a minor), the 429 line, T4-1, T4-17, T2-1, T2-2, T3-7 and the token sums. Nothing in the log or in the report's text shows a second check of finding 5 (T3-3 to T3-6), finding 6, finding 8 (T5-21) or finding 9 (T1-4).
   I have now read the code for those four. `reader-knows.ts:99-106`, `question-desk.ts:713`, `take-sent.ts:37`, `reader-knows.ts:133`, `main.js:1049`, `describe-call.ts:102` and `processes.ts:51` each do what the tester says. That is a code read only. Nobody re-ran them.
   Should say: "Findings 1, 2, 3, 4, 7 and 10 I checked again myself. For findings 5, 6, 8 and 9 a second reader read the code the tester cites (T8). Nobody re-ran them."

2. **verdict, strength. Report 9 and 65.** "Every file count, line count and commit count on a change matched `git diff --numstat`." Report 65 adds "a span of days".
   T3's checks table: `"62 commits" for "7 days", "22 Nov to today" | ... git log --since='7 days ago' --no-merges: 2 | False`. T3-4: "31 commits touched the folders the Core application moved to ... and ken says 5". The report's own finding 10 says counts "disagree with git". `--numstat` does not count commits anyway.
   Should say: "On T2's four kinds of change, every file and line count matched `git diff --numstat`, and the commit counts matched `git log`. Commit counts go wrong after a merge commit (finding 10) and after a move (finding 5)."

3. **verdict, strength. Report 9.** "What ken says about your code holds." The proof given is the quotes, plus "one was wrong" out of about 40 sentences.
   The 40 sentences are click only (T1-7). On aigents the model's own words were wrong three times: "did two jobs", "Before this pull request, aigent ran only from a checkout", and "would compile" (T2-1, T2-6). On itsdangerous it was wrong once: "the open point is the docs wording" (T4-1). All four are in the report's own table of false statements (report 257-270).
   Should say: "Every quote ken showed was real: 402 of 402. The model's own sentences held on click, with 1 wrong in about 40. On aigents it got the scope of a pull request and one risk wrong (finding 4)."

4. **verdict, strength. Report 12.** "Every model run is slow ... and kept trying."
   Report 58 and 94 give opus at 49 s and 30 s. T3 "What worked well": "On sonnet the naming run took 1 min 35 s and the working explain run 1 min 29 s". On "kept trying", T2-7 says: "ken does not wait and try again on a 429: each failed run ended in 0.2 s." The retry T1 saw is for ken's own background runs (`RETRY_WAITS` at `src/jobs/queue.ts:100`). T5 says: "A failing endpoint is not hammered."
   Should say: "Every run on glm-5.3 is slow ... When the quota ran out, ken said 'The model endpoint is busy: 429.' It kept retrying its own background runs every few minutes."

5. **num, strength. Report 42.** "Under load the same model gave 21 to 123. So the times below are two to ten times what one user alone would see on this model."
   The history files give 23 glm-5.3 runs under load at 18 to 210 output tokens a second. The low end is a live note, T4: 8,943 out in 486.6 s, which is 18. The high end is the first naming run of aigents, homes/smoke: 84,114 out in 400.2 s, which is 210, within 15% of the 243 seen alone. T1's Help and errors run gave 188 (72,047 in 383 s). "Two to ten times" is an inference, and it does not hold at the top of that range.
   Should say: "Under load the same model gave 18 to 210 output tokens a second." Label the slowdown as an estimate. You could also add: "Even at 243 a second, the 77,100 output tokens of click's naming run take over 5 minutes, so finding 1 holds without the load." That is my arithmetic, not a measurement.

6. **num. Report 91 and 92.** "The story of pull request #110 | 7 min 5 s | about 440,000" and "Walk me through it ... | 8 min 33 s | about 440,000".
   T2's `history.jsonl` gives 302,144 input for the story (424.6 s) and 381,133 for the walkthrough (513.2 s). No findings file gives 440,000.
   Should say: 302,144 and 381,133.

7. **num. Report 85 to 94.** The column is headed "Input tokens", but the live note rows give in plus out. "About 143,000" is 144,698 and 143,341 in and out. The input alone is 135,755 and 133,970. "140,602" for opus is in plus out, with 138,890 in (T4-2).
   Should say: give input only (135,755, 133,970, 138,890), or head the column "Tokens" and say it means in plus out for these rows.

8. **num. Report 97, and 12 and 51.** "ken's first read of click by itself: 9 runs in 36 minutes, 3,560,900 input tokens".
   T1 line 7: "9 finished (8 that ken started, 1 that I asked) ... Tokens for the 10 runs that reached the model: 3,560,900". It also says "I stopped 4 queued runs to stay near the budget." The 3,560,900 includes the tester's own question (313,328) and a failed follow-up (9,493).
   Should say: "8 runs of ken's own in 36 minutes, 3,238,079 input tokens. The tester stopped 4 more and 3 were still in line, so the full first read costs more." Fix 3.6 to 3.2 in report 12 and 51.

9. **strength, log. Report 96.** "ken's first read of aigents by itself, with default settings: 6 runs, 28 minutes, 2,955,386 input tokens."
   The number is right (homes/smoke). But decisions.tsv row 7 says "while 5 other ken instances shared the model key". It ran from 15:55:55 to 16:23:51, alongside every tester.
   Should say: add "under shared load", as the table above it does.

10. **cause, strength. Report 120.** "I found no time limit on a model call." Report 115 quotes the timeout itself: "costs 300 s, then prints 'configure a matching undici fetch ...'". T5-16: "Request timed out. Node.js fetch timed out waiting for response headers".
    Should say: "ken sets no time limit of its own. The only one is the SDK's 300 s wait for the first headers. Whether that limit catches a run that goes quiet midway (T3-1) was not traced." The last sentence keeps it a guess.

11. **quote, num. Report 116.** "A naming run on comitia stopped at 47 actions after 9 minutes. At 22 minutes the page still counted '18 min 32 s so far, 47 actions'."
    T3-1: "At 18 minutes the page still said 'ken is naming its main parts now, 18 min 32 s so far.' `/api/jobs` showed `"actions":47` at ... 16:20:59 UTC, 22 minutes after the start." The page text and the 22-minute reading come from two sources, and the quote is not ken's words. T3-1 also says "this may have been the provider slowing down".
    Should say: "At 18 minutes the page said 'ken is naming its main parts now, 18 min 32 s so far.' At 22 minutes the run was still at 47 actions. The provider may have slowed. ken gave no sign either way."

12. **cause. Report 119.** "For the live note, `src/server/live-runner.ts:106-109`."
    Lines 106 to 109 build the `facts` object. The behaviour is at 112 to 114: line 112 sets `said = 'There is no note on the last change.'` and line 114 runs `return apply({ kind: 'noted' })`. T4-17 has the same wrong lines.
    Should say: `src/server/live-runner.ts:112-114`.

13. **cause. Report 22 (fix 4) and 158.** "Follow renames: for a part's commit count, for the reader's map, and for 'Update this brief' and 'Not right' (`reader-knows.ts:99-106`, `question-desk.ts:713`, `take-sent.ts:37`)."
    I opened all three. `reader-knows.ts:99-106` (`looksAt`) matches seen lines to a part's paths. That is the reader's map, not the commit count. `question-desk.ts:713` makes the "There is no part ... here" refusal, and `take-sent.ts:37` makes the "is not in the project" refusal. All three match T3-3, T3-5 and T3-6. T3-4, the commit count and the files shown as removed, has no cause in T3, and the report gives none either.
    Should say: name the three causes against their three effects, and add "the commit count and the removed lines: cause not traced."

14. **cause. Report 19 and 20 (fixes 1 and 2).** Fix 2 cites only `src/jobs/queue.ts:98`. That line is `FIRST_GUESS = 60`, which covers the time guess. No cited line covers showing the tokens or asking first, and T1-3 says "Cause: not looked for." Fix 1 asks to "stop retrying on a spent quota" but cites only `modelError`. The retry is `RETRY_WAITS` at `queue.ts:100`.
    Should say: fix 1 cites `start-chat.ts:606-611` and `queue.ts:100`. Fix 2 cites `queue.ts:98` for the time and says "not traced" for the tokens.

15. **strength. Report 10 and 73.** "ken is safe to run ... Its server refused every request with a foreign Host or Origin."
    T5 says a foreign page "can make ken answer GET requests, so ken does the work of reading git, and it cannot read one byte of the answers". Only the POSTs and the other writes got 403. T5-14 shows ken printing a key it was given by mistake and serving it from `/api/state`. T5 "Not tested" says "What a model run writes is known only from the earlier `ken since` run, where I checked `git status` ... but had no strace." The traced `ask` wrote nothing at all.
    Should say: "Its server refused every write from a foreign Host or Origin. A foreign page can make it answer a GET but cannot read the answer." Also name T5-14 next to "safe", or link to it.

16. **strength. Report 71.** "printed as '[hidden by ken]' in `ken sessions`, in its `--json`, and in live mode."
    T4: "`ken live` cut the prompt before it."
    Should say: "and live mode cut the prompt before the token."

17. **log, strength. Report 57 and 15.** "Both notes were true, and one caught the agent going against the owner." Report 15 also says "A real coding agent logged its design choice unasked".
    T4 line 339: "The commit a270019 and the later docs edits are mine, written to look like agent work. Five of the six decisions in the record were logged by me". The commit the note "caught" carries the tester's own message, "The owner asked for the docs to be left out for now." The unasked decision came from 1 of 1 agent runs (T4-10).
    Should say: "one note caught a commit, staged by the tester, whose message said it went against the owner." Report 15 should say "in its one run".

18. **sev, strength. Report 51.** "Get on board to a new project | Yes, for a price".
    T1: "For how to work on click, no: docs/, README.md, pyproject.toml and the workflows are in no part, and the brief on the tests never came."
    Should say: "Yes for how the code works, no for how to work on it, for a price."

19. **strength. Report 60.** "Most other mistakes get a vague line or a Node stack trace."
    T5 goal 1: "Every wrong value exits non-zero on stderr and most messages are exact, but `--help` and a missing argument print the wrong reason, and a path that does not exist is accepted".
    Should say: "Most wrong arguments get an exact line. `--help`, a missing argument, a path that does not exist, and a folder ken cannot write do not."

20. **strength. Report 14, 153 and 154.** "refused both 'Update this brief' and 'Not right' on every moved part."
    Four parts moved. T3-5 tried 3 parts ("3 of 3") and T3-6 tried 2 ("2 of 2").
    Should say: "on each moved part tried: 3 of 3 and 2 of 2."

21. **log. Report 25 to 43, "How the test ran".** It leaves out things the owner needs to weigh the findings.
    - The return track was staged within an hour. T3 set main back to 78582b1, read the briefs for 14 s each, and merged `future` with a merge commit, a choice it made itself (T3 lines 7 to 8). The "62 commits" of finding 10 depend on that choice: the fast-forward staging said "1 commit".
    - T4 staged its decisions and its commits, and removed two lines from `decisions.jsonl` by hand (T4 line 339).
    - T2, T3 and T4 set `KEN_BACKGROUND=off`. T1 stopped 4 queued runs. T2 had a budget of 14 runs and T3 one of 8. So only T1 and the aigents first read show ken's own background cost.
    - The testers read ken's source and cite its lines. Only T7 was blind.
    - The log's timestamps are batched. Row 6, stamped 16:26:21, says "launched five testers", but T1 opened its page at 15:56:38, T2 asked at 15:56, and the first read of aigents started at 15:55:55. The log is not a timeline.
    - T5's one `ken since` model run was "started by my mistake".
    Should say: one line each in "How the test ran".

22. **log, num. decisions.tsv row 18 against report 43.** The log says the report gives "sonnet ... 7 of 9 runs with no tool call, beside opus 3 of 3". The report says "Five of its seven runs" and "both of T4's questions". T3-10 supports 5 of 7. The 7 of 9 and 3 of 3 must include T6, which this check skips.
    Should say: make the log row and the report agree, and name T6 if it is counted.

23. **num. Report 30.** "aigents, TypeScript, 329 files, 42 merges".
    In the T2 copy at 86a5095, `git ls-files` gives 314 files and `git rev-list --merges --count` gives 40. It gives 319 files at the copy's HEAD after the `.ken` commit. No findings file gives 329 or 42.
    Should say: "314 files, 40 merges" at 86a5095, or name where 329 and 42 come from.

24. **num. Report 33.** "14 odd repositories made for the test".
    T5 goal 2: "12 repositories".
    Should say: 12.

25. **num, strength. Report 245.** "The installed package is 271 MB and ships `test/`, `.agents/`, `docs/`, `site/` and `.github/`."
    271 MB is true (`du`). But 264 MB of it is `node_modules`, and the packed tarball holds about 77 MB unpacked. No findings file or log row holds this finding.
    Should say: "Installed, ken takes 271 MB, 264 MB of it dependencies. The package also ships `test/`, ... because `package.json` has no `files` list." Say who checked it.

26. **strength. Report 41.** The quota "stopped ... every model answer in the return track."
    The return track got 2 sonnet answers (T3 line 9). The explanation of the time away failed on sonnet (T3-10), not on the quota.
    Should say: "every glm-5.3 answer in the return track".

27. **strength. Report 184 to 190 (finding 8).** It gives 448 s with no load note, and the quoted question is cut short. T5-21 asked "What does my uncommitted work change, and does the retry helper have a caller?", and T5 ran it before 16:34 while the key was shared.
    Should say: add "(shared load)". Mark the question as shortened.

28. **num. Report 144 and 260.** "six refactor commits only".
    `git log 86a5095^1..86a5095` gives five `refactor:` commits and `7aff631 docs: name calls.ts in the span tree and the engine header`. T2 makes the same slip.
    Should say: "six commits of the engine split only".

29. **quote. Report 106.** The provider "said 'you have reached your session usage limit, upgrade for higher limits or add usage credits'".
    T1-1: "you (<account>) have reached your session usage limit, upgrade for higher limits: https://ollama.com/upgrade or add usage credits". The report drops words inside the quote marks and does not show the cut.
    Should say: quote it whole with `<account>`, or mark each cut with "...".

30. **strength. Report 9.** "Three testers ran scripts over every quoted passage they met".
    T3 checked "7 of 7 arrow lines and 22 of 22 brief lines". Its sonnet explain alone made "62 checked quotes" (T3 line 236).
    Should say: "over the quotes they checked".

31. **strength. Report 69.** "It makes nothing up when asked about something that never was."
    That rests on the progress lines of one run, which T2-9 cut at 10 minutes with no final answer. Report 206 says so, but report 69 reads as a rule.
    Should say: "In one run, cut at 10 minutes before it answered, ken made nothing up".

32. **num, plain. Report 49.** "`npm pack` took 24 s ... Both commands were on the PATH."
    The log gives 27 s for the install and has no source for 24 s. "Both commands" does not say which two.
    Should say: give a source for 24 s, and name the two commands, `ken` and `ken-claude-endpoint`.

33. **num. Report 67 against report 97.** "click's 17 source files" against "click has 18 source files".
    `src/` holds 18 files, 17 of them `.py`. T1 uses both numbers.
    Should say: "17 Python files" in both places.

34. **plain. Report 130.** "ken counts a quote only at the last commit of the change. The last commit of the pull request has the same tree as the merge and still did not count."
    "Last commit" means the merge in the first sentence and 7aff631 in the second. A reader stops there.
    Should say: "ken counts a quote only at the change's head, the merge 86a5095. The pull request's own last commit, 7aff631, has the same tree as the merge, and quotes made at it still did not count."

35. **plain. Report 12.** "took 28 and 36 minutes and 3.0 and 3.6 million input tokens" makes the reader pair the numbers up.
    Should say: "aigents took 28 minutes and 3.0 million input tokens, and click took 36 minutes and 3.2 million before the quota stopped it."

36. **sev. Report 156.** T3-12 is major, and the report keeps only its staging B half. Its staging A half is missing: `ken follow-up` said "Nothing is open ... no topic you understood has changed since" though "10 commits touched mcp" (T3-12, and T3's checks table, "False as the user reads it").
    Should say: add it as a bullet in finding 5.

37. **log. Report 34 (row T6).** "6, all ken's own" rests on `homes/smoke`. `homes/t6-t2copy/.../history.jsonl` is byte for byte T2's history. So the T6 page mixed ken's own named parts with T2's thread, which was made before the parts were named. T7's "[08] '3 of the project's 6 parts ... nobody has named the parts'" against "[01] 5 parts" may come from that mix, not from ken. This is outside the T6 skip, but whoever writes "The page as a screen" should check it first.

38. **minor sourcing. Report 165 (finding 6).** "One question on the page, even one that failed, resets..." T3-8 saw it in "1 of 1 sequence", and that question was a press of "Update this brief". T5-25 saw it again: "A page question that failed with 401 or a timeout ... counts as 'your last question'".
    Should say: add T5-25 to the finding's list. Then it rests on two tracks.

## Sections with no problem

- **The causes I opened.** 30 cited places. 28 do what the report says. The two that do not are item 12 (`live-runner.ts`) and item 13 (`reader-knows.ts:99-106` cited for the commit count). These match: `start-chat.ts:606-611` (`modelError` keeps only the status), `queue.ts:98` (`FIRST_GUESS = 60`), `coverage-check.ts:54-62` (a quote counts only at `range.head`, or at the base for a deletion), `question-desk.ts:713`, `take-sent.ts:37`, `reader-knows.ts:133`, `describe-entry.ts:75-93` (no `answer` anywhere in the file), `describe-entry.ts:41`, `main.js:1424` and `:1049`, `processes.ts:51`, `describe-call.ts:102`, `time-range.ts:72-79`, `git-repository.ts:283`, `open-server.ts:329-343` and `:390`, `cli/main.ts:86-92`, `:94-112`, `:130-134` and `:157-160`, `lens.ts:9`, `model-config.ts:69`, `find-root.ts:8-9`, `lens-questions.ts:138`, `decision-work.ts:12-15`, `label-check.ts:11`, `snapshot.ts:36` and `briefs.js:63-69`. The default of three runs at once is also right (`ken-project.ts:143`).
- **Git facts.** These match the repo copies: 7aff631 and 86a5095 share tree 6c1041d, 48 of the 53 `mcp/` files are renames and 5 are deletions, 31 commits touched the Core application's new folders, comitia has 550 files at the tip, click has 179 files and 3,416 commits and 14 non-merge commits in 30 days, and itsdangerous has 677 commits at 672971d. The owner's checkouts `/home/user/aigents` and `/home/user/comitia` are clean.
- **The other numbers.** These match a source: 402 = 286 + 87 + 29; 210 s with 327,296 in and 51,081 out, run alone (smoke-ask.txt, written 15:51:52); 2,955,386 for aigents; the click per-run table rows; the 7 min 27 s and 8 min 7 s live notes; 448 s and 170,471; 38 quotes, 1,204 and 1,218 lines; 40 of 40; 8, 54 and 32; the vite timings; and about 10 million in and 1.1 million out, which the history files support at about 9.8 million in for glm-5.3 plus the CLI runs.
- **Quotes of ken's output.** Every one in report 104 to 199 and in the false-statements table is word for word in a findings file, except the two in items 11 and 29.
- **Severity.** No source major is shown as minor without a reason, except T3-12 (item 36). T2-9 and T3-10 are moved to "treat with care", and the reasons are given. T1-5, T1-12 and T3-17 are minors at source and sit inside major finding 6 beside the majors T3-8 and T3-9, which is fair.
- **The five fixes.** Each follows from a confirmed major. Fix 3 rests on one walkthrough, but its cause is plain code, so it holds. Only their citations need the changes in items 13 and 14.
- **Banned characters and words.** No em dash, en dash or curly quote, and none of the eight banned words.
