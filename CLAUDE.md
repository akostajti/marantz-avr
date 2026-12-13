# Project Constitution & Development Guidelines

## 1. Source of Truth

A remote-control app for Marantz network receivers (reference device: NR1200), similar to the Marantz AVR Remote app. iOS first (Capacitor + React + TypeScript), Android later. The UI is a single screen with bottom sheets.
* discover Marantz receivers on the current Wi-Fi automatically; remember the last one; manual IP as a fallback
* first release: main-zone power, volume, mute, source (renamed names, unused hidden), sound mode; state follows changes made elsewhere
* later: Zone 2 and speaker A/B, tone/balance/subwoofer, Smart Select, setup settings, basic now-playing, Android
* stability is king: no refresh or retry buttons; reconnects by itself; commands are never queued while disconnected
* volume safety: step control only, soft ceiling (default 60), never an unrequested jump
* LAN only; no accounts, cloud or analytics
* details: `docs/requirements.md`, `docs/architecture.md`; for UI design consult the ui-ux-designer subagent

## 4. Workflow

* **Plan first:** before coding a multi-file feature or schema change, present a brief plan: affected files, tenant isolation, edge cases. From a spec, also its contradictions, gaps and misfits, each with a proposed default, and security, safety, GDPR and performance. New stored data: check growth, query speed, GDPR (erasure, export, health data) and safety, and prevent the problems found.
* **Advisor:** when one is available, review the plan with it before implementing and the result before declaring done.
* **Autonomous work:** in a series of PRs the user asked you to run through, do not stop between them. Take open questions to the advisor, choose sensible defaults and report them.
* **Scope:** keep to the active slice. Ask before refactoring other modules. Add no unasked links, screens or timelines where an existing one shows the information.
* **Tests:** every domain rule and tenant boundary has a test (Tenant A cannot read or redeem Tenant B's records). Every endpoint that returns a view (also after a write: withdraw, cancel) applies the same per-role filter as the list, and a test calls it as a role that may not see the record. Real Postgres/Redis through Testcontainers (Docker running), never H2.
* **UI design review:** review each bigger UI change with a frontend designer and UX subagent (`ui-ux-designer`) before declaring it done, and fix or report what it finds.
* **Results go stale:** a test, measurement or review covers only the code it ran on. After a later change, review fixes included, redo what it touches, or report it as not redone. Code written to fix review findings gets a review of its own: it can bring problems as serious as those it fixed.
* **Check the issue against master first:** before building from an issue, see whether current behaviour already does it (a test often says so). If so, comment on the issue with what exists and ask, instead of changing an approved design. When an issue overlaps what exists, list what exists and proposed defaults in the comment; build only what is then confirmed, and leave what changes an approved design unbuilt.
* **Fix a stack problem on the branch that owns it:** commit there and merge upwards; do not switch branches while a background test run uses the working tree. After merging up, run the full suite on the top branch: a fix is only tested where it was made until then (a review fix to shared code broke tests that only a later branch ran).
* **Read failures before rerunning:** after a long run, look at why each test failed. A failure that passes alone usually depends on timing or machine load (a per-second budget, a window boundary): fix the test, do not rerun until it is green.
* **Check what is on the branch:** before reviewing, testing or reporting a stacked branch, confirm what it contains (`git log`, `git status`, which PRs are merged). Stacks move under you, and results from the wrong state say nothing about the right one.
* **Reviews:** on each PR of a larger feature run `/code-review medium`. Fix important and severe findings. Run them with the Skill tool before merging, on every PR (the ship helper does not): a hand read is not a review, and the PR text must say which was run.
* **Fresh context per issue:** start each new issue in a fresh context (a new session or a subagent); do not carry the previous issue's files, assumptions or half-finished work into it. Stage files by name: a file edited for an issue can hold earlier uncommitted work of the user (a half-committed change once broke master).
* **Parallel agents get their own git worktree** (`isolation: "worktree"`, a `node_modules` symlink): they commit on a branch and never push; the parent opens the PR, reviews and merges one at a time, resolving the shared files (`common.json`, `architecture.md` section numbers) at merge.
* **Briefing parallel issue agents:** tell each to consult the `product-manager` subagent, the advisor and `ui-ux-designer` before bringing the user questions, to use unique scratchpad file names (one overwrote another's PR text), and to run `/code-review` and `/security-review` on a checkout that holds the branch: the skills read the session checkout, and on `master` they see an empty diff and review nothing.
* **A fake proves nothing about the device:** behaviour it was built to assume stays unverified until tried on the real one. Check assumptions there early.
* **Delayed or confirmed commands** are sent only on positive confirmation (state the one rule that allows sending). If reviews keep finding timing bugs, simplify the rule instead of patching.
* **Test mocks must change state as the real code does:** a mocked controller that never updates its snapshot hides broken UI flows. Run changed flows in the browser too.
* **Tie a wait to its own request:** replies to one query reach every connection and can arrive late, so anything that waits for a reading (a level before turning a zone on) must accept only the answer to its own request, not any event of that type.
* **Probe the real device before designing:** the first minutes on the amp showed what the fake had assumed wrongly (`PWON` also turns Zone 2 on, a volume step unmutes, a setting write answers 500). Try each command and its limits on the device, and put the result in `docs/protocol-notes.md`.
* **Simplify a rule that keeps being patched:** if a rule gets a third review round, write it as one sentence (clear nothing, read once, one at a time) and rebuild it (where one reading is not enough, say why in the sentence: the Smart Select recall asks the volume twice because a pushed line can be an early one).
* **Check the device's state before calling a test a failure:** a write that "does nothing" may be the amp asleep (standby ignores setup-page writes). Confirm power and state first.
* **Guard every path that can undo a safety rule:** a volume step also unmutes, so a mute guard on the mute button alone was not enough. List each command that changes the guarded state and cover all of them.

## 7. Session End

When the requested work is finished, show the user your top 3 general learnings from the session. Add to this file only the ones the user explicitly approves, and keep the file under 150 lines.
