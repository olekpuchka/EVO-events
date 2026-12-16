---
name: release
description: Release the EVO Events bot — bump the version, commit, open a PR, wait for CI and merge, which deploys. Use when asked to release, ship, deploy, cut a version, or merge a finished change into main.
---

# Release

Merging into `main` deploys (see **Releasing** in `AGENTS.md`). There are no tags and no separate
release commit: the bump ships in the same commit as the change.

**Two approval gates: never commit, and never merge, without the user saying so.**

1. **Branch.** If on `main`, create a branch named `<type>/<short-topic>` (for example
   `fix/unpin-log`) before anything else.
2. **Check.** Run `npm run typecheck`, `npm test` and `node .github/ci/agent-docs.cjs`. Stop on a failure.
   Then the docs: list the changed source files (`git diff --name-only main` plus untracked ones), read
   the doc each names on its first line, and confirm it, README and `AGENTS.md` still describe the
   change. Update what doesn't; if no doc needs to change, say why in the summary and the PR.
3. **Pick the bump** from what changes for the group: `patch` for a fix or a docs-only change,
   `minor` for a new feature or visible behaviour, `major` only if the user asks. Say which and why.
4. **Bump:** `npm version <patch|minor|major> --no-git-tag-version`.
5. **Show the user** `git status --short` and a one-paragraph summary, with the commit message you
   propose, and **wait for approval**.
6. **Commit** with a single-line conventional subject (`fix: …`, `feat: …`, `chore: …`). No body
   unless asked, and no `Co-Authored-By` or other AI attribution.
7. **Push and open the PR:** `git push -u origin HEAD`, then `gh pr create --fill` with a short
   description and no AI attribution.
8. **Wait for CI:** `gh pr checks --watch`. If it fails, show the failing step's log; fix only with
   approval.
9. **Merge only on approval:** `gh pr merge --merge --delete-branch`. The repo uses merge commits.
10. **Clean up:** `git switch main && git pull`, then `git branch -d <branch>` if it still exists.

To roll back, run the Deploy workflow by hand against an older commit SHA — never revert by tagging.
