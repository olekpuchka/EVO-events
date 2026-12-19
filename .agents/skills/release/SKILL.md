---
name: release
description: Release the EVO Events bot — bump the version, commit, open a PR, wait for CI and merge, which deploys. Use when asked to release, ship, deploy, cut a version, or merge a finished change into main.
---

# Release

Merging into `main` deploys (see **Releasing** in `AGENTS.md`). There are no tags and no separate
release commit: the bump ships in the same commit as the change.

**No approval gates while everything is green**: asking for `/release` is the approval to commit,
push and merge. Stop and ask only when something isn't — a failed check, a red CI run, a fix the
review calls for that you can't make with a test, or a `major` bump the user didn't ask for.

1. **Branch.** If on `main`, create a branch named `<type>/<short-topic>` (for example
   `fix/unpin-log`) before anything else.
2. **Check.** Run `npm run typecheck`, `npm test` and `node .github/ci/agent-docs.cjs`. Stop on a failure.
   Then the docs: list the changed source files (`git diff --name-only main` plus untracked ones), read
   the doc each names on its first line, and confirm it, README and `AGENTS.md` still describe the
   change. Update what doesn't; if no doc needs to change, say why in the summary and the PR.
3. **Review.** Run the `code-review` skill, then the `simplify` skill, on the branch's changes. Fix
   only real bugs (see **Working here** in `AGENTS.md`), each with a test if it touches `view/` or the
   post builder, and re-run step 2 after any fix. Every other finding gets one line in the summary,
   not a change. If the change touches the card or the board (`src/view/card.ts`,
   `src/adapters/card*.ts`, `assets/`), also run `card-check` against `main` and report what moved.
4. **Pick the bump** from what changes for the group: `patch` for a fix or a docs-only change,
   `minor` for a new feature or visible behaviour, `major` only if the user asks. Say which and why.
5. **Bump:** `npm version <patch|minor|major> --no-git-tag-version`.
6. **Summarise** `git status --short`, the bump and the commit message in a line or two, then go on.
7. **Commit** with a single-line conventional subject (`fix: …`, `feat: …`, `chore: …`). No body
   unless asked, and no `Co-Authored-By` or other AI attribution.
8. **Push and open the PR:** `git push -u origin HEAD`, then `gh pr create --fill` with a short
   description, the review's skipped findings, and no AI attribution.
9. **Wait for CI:** `gh pr checks --watch`. If it fails, stop: show the failing step's log; fix only
   with approval.
10. **Merge when CI is green:** `gh pr merge --merge --delete-branch`. The repo uses merge commits.
11. **Clean up:** `git switch main && git pull`, then `git branch -d <branch>` if it still exists.

To roll back, run the Deploy workflow by hand against an older commit SHA — never revert by tagging.
