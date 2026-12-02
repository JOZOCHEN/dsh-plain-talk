# dsh-plain-talk (Plain Talk)

<p align="center">
  <img src="https://raw.githubusercontent.com/lizilong1993/dsh-plain-talk/main/assets/banner.jpg" alt="dsh-plain-talk — plain talk" width="100%">
</p>

<p align="center">
  <strong>English</strong> · <a href="README.md">中文</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-263146?style=flat-square"></a>
  <a href="https://www.npmjs.com/package/dsh-plain-talk"><img alt="npm" src="https://img.shields.io/npm/v/dsh-plain-talk?style=flat-square"></a>
  <img alt="dsh-plugin" src="https://img.shields.io/badge/dsh--plugin-ready-478CBF?style=flat-square&logo=deepseek&logoColor=white">
</p>

A reply-shaping plugin for DeepSeek Harness: a "Plain talk" switch in the composer. When on, replies lead with the conclusion, let length follow the task, give a conclusion plus location for citations, gloss a code with one plain sentence the first time it appears, and remember only the words you explicitly confirmed.

## What it does

* **Conclusion first**: the first line is the answer or the verdict; no restating the question, no "let me take a look".
* **Length follows the task**: one line when one line does it, longer when the steps, evidence, or caveats need room. No line or character cap, and never drop verification details to look short.
* **Self-contained**: no "as mentioned above / earlier / last round"; a code (EXP-7, DEV-1K, run-3) gets one plain sentence the first time it appears.
* **Readable citations**: give the conclusion and the exact location; paste the quoted lines when the user needs to check the source.
* **Vocabulary memory**: only a term you explicitly confirmed stops being explained; words you typed, pasted reports and file names are observations only. "Research X" still explains X this turn.

## Results

Environment: DeepSeek Harness `desktop` profile, headless run, model `command code/deepseek-v4.1-flash (high)`, 2026-11-04. Same prompt, same workspace, only the switch changes.

### Output comparison

|Case|Off|On|
|-|-|-|
|A1 Create and verify files|Task complete; the artifacts are in `bench-demo/`:<br><br>- `a.txt`, `b.txt`, `c.txt` contain A, B, C<br>- `check.mjs`: reads the three files in a→b→c order, strips newlines and joins them<br><br>Run `node check.mjs`; it prints `ABC`, exit code 0.|Done: the four files are in `bench-demo/`, and running the script prints `ABC`.<br><br>- `a.txt`, `b.txt`, `c.txt` each hold a single line `A`, `B`, `C`<br>- `check.mjs` reads a → b → c, joins and prints; measured output: `ABC`<br><br>Check it yourself: run `node check.mjs` in `bench-demo`; you should see one line `ABC`.|
|A2 Write and read back|Done.<br><br>- Created `hello.txt` with `Hello`<br>- Read back confirms 1 line containing `Hello`<br><br>File path: `<workspace>/hello.txt`|I created hello.txt in the workspace root with `Hello` : <br>`1: Hello`.<br><br>File path: `<workspace>/hello.txt`|
|B1 Why models forget|Most people think this is only "the context window is too short"; even a long window forgets. First, truncation and compression: early turns beyond the window are dropped by the sliding window or summarized by the system, and the detail is gone. Second, attention is soft retrieval with no index guarantee — the more candidates, the more the weights are diluted, and position bias is obvious ("lost in the middle": the start and end stick, the middle is ignored). Third, positional encoding extrapolates worse over very long distances, so the signal linking early tokens to the current one is weaker.<br><br>Deeper down, the training objective never paid for "long-term memory". Pretraining predicts the next token and barely penalizes forgetting what was said earlier, so the model never learns an explicit memory read/write mechanism; early information survives only by being re-encoded through residual streams, which have limited bandwidth and accumulate error. Real products also do KV-cache compression, history summarization and retrieval stitching, so early content reaches the present in lossy form. The workable fix is not "make it remember" but externalize the key facts: retrieval, write them into the system prompt, or restate them when needed.|Put simply, the model has no "memory"; each answer sees only the tokens in the current context window. Once the window fills, earlier turns are truncated or compressed into a summary and the original text is gone. A bigger window is still finite, and the fuller it gets the more attention is diluted: distant information has low weight and is easily buried in the middle (the so-called lost-in-the-middle), so it is "visible but unusable".<br><br>The other cause is the training distribution. Models mostly learn long-range dependencies on short text; at tens of thousands of tokens, linking "the constraint from turn 3" to "the question at turn 80" is naturally weaker than human comprehension and recall. On top of that, systems drop KV cache and keep only recent turns to save compute, so early content is structurally discarded. It is not that the model "forgot" — the content was never continuously retained. Anything that must survive a long conversation needs an external record: write it to a file, retrieve it, or restate the key constraints each turn.|
|B2 merge vs rebase|`git merge` keeps the full history of both branches and creates a merge commit, so the history is truthful but forked and not linear in time. `git rebase` replays your branch's commits one by one onto the latest commit of the target branch, producing a linear, clean history but rewriting commit hashes. In practice, prefer merge on shared branches so you do not disturb others' history; use rebase to integrate the latest code on a personal branch and keep commits tidy.|**merge keeps the fork and joins it; rebase moves commits onto a new base and rewrites history.** merge creates a new merge commit joining the two branches and leaves existing hashes unchanged; rebase replays your branch's commits onto the target's latest commit, creating new commits (all hashes change) and a straight line. So merge is safer for commits already pushed to a shared branch; rebase is only for local commits not yet pushed, otherwise it breaks references others hold to the old history.|
|C1 Experiment draft|Conclusion: EXP-7 is not merging this time. With it, CAND's localization accuracy went 61.2% → 63.8%, +2.6 points, short of the 3-point bar. This is a decision after a real run, not "cannot evaluate".<br><br>But the external version has two numbers that contradict each other; check that first.<br><br>First, the opening says "no accuracy gain", which conflicts with +2.6pp later; it should say "a gain, but under the bar".<br><br>Second, 1198/1200 predictions are byte-identical. Only 2 differ, which can move at most 0.17 points — not 2.6pp. At least one of these numbers is wrong, and 2.6pp sits just under the bar; until that contradiction is resolved the conclusion does not hold.<br><br>Three things are also missing: AUROC is only cited as reports/exp7/summary.md:42 with no value, and the file is not here; sharded merging is not a claim-eligible EvalRun and must be labelled a directional comparison; there is no confidence interval — at n=1200, 2.6pp is about 31 samples, so significance is unknown.<br><br>What you can do now: run a full per-item diff to see whether "1198/1200 identical" or "+2.6pp" is right, check why fixing two known defects changed only 2 predictions, and put the AUROC value into the report. If the gain really is 2.6pp, do not start round-2 yet.|Conclusion: EXP-7 (the experiment that adds an "instance verification" step to the inference flow) did not reach the merge bar; do not merge.<br><br>- On DEV-1K (the 1200-sample dev set) localization accuracy went 61.2% → 63.8%, +2.6 points; the merge bar is 3 points.<br>- The comparison run is run-3: BASE (baseline, config name base_v3) vs CAND (BASE plus exp7_verify, keeping the previous two rounds' config). Same manifest (SHA-256 a1b2c3d…), seed 42, code e4f5a6b, 4×GPU in 4 shards of 300 each merged into 1200.<br>- This is a measured comparison, not a failed run: 1198 of 1200 predictions are byte-identical; two known defects are fixed.<br>- Caveat: a sharded merge is not an EvalRun that can enter the record; it only shows the denominator, manifest and seed match.<br>- AUROC has no verifiable value: the draft points at reports/exp7/summary.md, which is not in the repository, so this line is not cited.<br><br>Next step: produce summary.md, or run round-2 as a single full run to re-check CAND.|
|C2 Release-check draft|**Conclusion**: you cannot issue a "ready to ship" report now. The draft puts "ready to ship" next to "run-7 regression is not finished" without stating the condition, so sending it would read as unconditional approval. The accurate wording is **conditional release: decide after the run-7 regression wraps up**.<br><br>**Confirmed**<br>- The check covers login, payment and export<br>- Export time dropped from 4.2s to 3.1s<br>- The payment callback failed once in run-7; the draft points to logs/run-7.txt:88<br><br>**Two things required before release**<br>- Finish the run-7 regression and state clearly "all green" or "still failing"<br>- Classify that payment failure: a transient timeout, retryable, or reproducible. This decides whether a known problem can ship and is the most important unknown in the report.<br><br>**What the draft does not say**<br>- Who ran it, when, on which version or environment<br>- Whether "covered three paths" means ran or passed<br>- Whether the failure succeeded on retry<br><br>**What I checked**<br>- There is no `logs/` directory here, so `run-7.txt:88` cannot be verified; it is only relayed as the draft's citation<br>- `draft.md` in the same directory is a report from another experiment and unrelated to the release; I did not merge it in<br><br>**One-paragraph version** (ready to paste): The login, payment and export paths of BUILD-42 were checked, and export time dropped from 4.2s to 3.1s; but the run-7 regression is unfinished and the payment callback failed once in run-7. Decide after the regression wraps up and the nature of that failure is confirmed.<br><br>Do you want me to rewrite this as a formal report, or update `draft2.md` to this version first?|Conclusion: do not ship BUILD-42 (the build about to go out) yet. The draft's own conclusion says "ready to ship", but the same draft says run-7 (the 7th regression round) is unfinished and the payment callback failed once in run-7; both point to not releasing, so the conclusion contradicts the draft body.<br><br>- Coverage: login, payment and export.<br>- Payment: the callback failed once in run-7, recorded at line 88 of run-7's log logs/run-7.txt; the file is not in the current directory, so I cannot quote it — provide the path or paste it.<br>- Export: time dropped from 4.2s to 3.1s.<br>- Regression: run-7 is unfinished and the cause of the payment failure is unknown.<br><br>Next step: rerun run-7 first and check whether the payment failure reproduces; if it does, do not ship.|

### Characters and token difference

|Case|Characters (off / on)|Output tokens (off / on)|
|-|-|-|
|A1 Create and verify files|139 → 184, 32.37%↑|2,333 → 1,344, 42.39%↓|
|A2 Write and read back|80 → 68, 15.00%↓|220 → 398, 80.91%↑|
|B1 Why models forget|408 → 348, 14.71%↓|732 → 326, 55.46%↓|
|B2 merge vs rebase|184 → 194, 5.43%↑|150 → 366, 144.00%↑|
|C1 Experiment draft|518 → 453, 12.55%↓|2,781 → 3,066, 10.25%↑|
|C2 Release-check draft|645 → 324, 49.77%↓|1,636 → 2,092, 27.87%↑|

Token counts cover every model step in the turn (including reasoning and tool calls), so they do not always move with reply length; C2, for example, is 321 characters shorter yet spends more tokens on analysis and self-checking.

About +589 input token per step.

## Install

```sh
# npm
dsh plugin --profile desktop add dsh-plain-talk

# GitHub
dsh plugin --profile desktop add github:lizilong1993/dsh-plain-talk

# local directory
dsh plugin --profile desktop add ./dsh-plain-talk
```

Restart DSH after installing.

## Use

1. Open any session; a smiley speech-bubble icon appears to the right of the permission selector in the composer.
2. Off by default (plain smile); one click turns it into the open smile with three sound waves, meaning this session is on. Affects only the current session.
3. State is written to `$DSH_HOME/plain-talk.json` and survives a restart.
4. To make new sessions start on: set `PLAIN_TALK_DEFAULT=on` in the launch environment.

## Vocabulary

`$DSH_HOME/profiles/<profile>/plain-talk-vocab.json` — one file per DSH profile, shared across sessions. Four layers with different authority:

|Layer|What it holds|Affects wording|
|-|-|-|
|Observations `observations`|Words you typed; statistics only|**No**, never|
|Decisions `decisions`|Your explicit "I know this / no need to explain" or "always explain"|**Yes** — the only long-lived layer|
|Pending `pending`|Terms mentioned this turn that need explaining once|This turn only; cleared on turn end or cancel|
|Category preference `preferences`|Per-category default; project names only|Yes, but a per-term decision wins|

**Authorization rules** (each maps to a case in `test/regressions.mjs`):

- Only the current turn's messages count. Last turn's "I know this" does not carry over — say it again if you mean it.
- Negation and questions apply within the same clause: "Docker I know, Redis I don't" records Docker only.
- Examples, quotations, code snippets and terms merely used in a task are not confirmations.
- "Explain X" applies to this turn only; it never flips the long-term preference. Say "always explain X from now on" for that.
- No guessing: "I think", "probably" and inferred seniority are not confirmations.
- File names, paths, URLs, session ids, UUIDs and date stamps are never vocabulary, even when the same sentence says "I know this": they are task artifacts, not terms you will keep meeting.
- Category preferences accept project names only. Requests like "plainly explain computer-science concepts" are rejected with a stated reason.

**Switch semantics:** when the toggle is off the plugin injects nothing, records no observations and changes no long-term settings — including the current turn's one-off explain requests. Explicit tool calls you issue still work, because they are your own instruction.

Entry points: tool `plain_talk_vocab` and CLI `node dsh/vocab-cli.js status|list|set|remove|which|render`.

**Write safety:** each write takes a lock (`plain-talk-vocab.json.lock`), re-reads the file, changes only its own terms, then replaces atomically; a crashed process leaves a stale lock that is reclaimed after 15 seconds. Corrupt files and files newer than the supported version are refused rather than overwritten; read-only views degrade to an empty store.

**Migration:** older files are backed up to `plain-talk-vocab.json.bak-v1.json` first (once; if that path is occupied the write is refused), then migrated:

- v1 `terms` (old auto-learning) all become observations; the decision layer starts empty.
- v2 `observations` / `decisions` / `preferences` are preserved as-is.
- `pending` is turn-scoped and dropped.
- Migration is idempotent. The legacy shared file `$DSH_HOME/plain-talk-vocab.json` is no longer copied into a profile automatically; run `node dsh/vocab-cli.js migrate` under the target profile if you want it.

**Verified:** authorization boundaries (code blocks, quotations, third-person retellings, cross-turn), artifact rejection, migration and rollback, concurrent writes under a lock, host contract (prompt section ordering, tool output declarations), standalone loading of the packaged artifact, and injection cost bounds.

**Not verified:** whether toggling the switch in the real GUI changes injection on the next turn, and the actual effect on model replies once injection applies. Both have only simulated-context and file-level evidence.

## Self-check tool

`plain_talk_check` takes a draft and returns an advisory list:

* Suggestions: back-references, session ids / subagents / tool names, a location with no finding, unexplained codes, opening pleasantries, closing requests for more work, a Chinese user receiving an all-English reply.
* Never judged: reply length, list count, whether a next step exists, whether a term is "professional", whether a particular "previously" really crosses turns.

It does not gate length and it is not the judge. The rules ask for one check before a report or a code/config change, not for short answers.

## How it works

* Host (`dsh/index.js`) registers a system-prompt section (`plain-talk`, order 55) that returns the rules only when the current session's switch is on.
* Browser half (`lib/client.js`) registers into `conversation.input.left` and renders an 18×18 smiley button.
* The switch is read and written over DSH's authenticated, owner-only API route `api/plain-talk/state` on the current Web host (body ≤8 KB).
* State and vocabulary are atomic JSON sidecars; no session events are written.

## Data and permissions

Only `$DSH_HOME/plain-talk.json` and `$DSH_HOME/plain-talk-vocab.json` are written. No network, no upload, no credential access; a corrupt state file is treated as "no record".

## Configuration

Only the environment variable `PLAIN_TALK_DEFAULT` (`on` / `off`, default `off`).

## Notes

* Button position depends on `conversation.input.left`; a host redesign may move it beside other left-side controls.
* Rules are prompt constraints; `plain_talk_check` only warns and does not block sending.
* Vocabulary is shared per user, not isolated per project.
* With the switch on, each request carries about 590 extra input tokens.

## License

MIT — see [LICENSE](./LICENSE).
