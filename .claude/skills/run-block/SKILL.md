---
name: run-block
description: Work through the open block of PLAN.md on its block/<N> branch - task by task, tests, checks, review, one commit per task - then land it on main as one squash commit; plan a new block from an owner's request; or make a release. Use when asked to continue the plan, do the next tasks, turn findings into a block, or release a version.
---

# Run a block

You own `PLAN.md`, `DEFECTS.md`, `IDEAS.md`, the block branches and the
commits. This skill is the only full description of the process.

## Branches and commits

- Block `N` lives on `block/N`, created from `main`, never deleted.
  Task ids are `N.M`.
- On `block/N`: one commit per task, `block N.M: <summary>`, body = bullet
  list of what changed and how it was checked. Other subjects there: `plan:`,
  `docs:`, `test:`, `fix:`, `build:`, `ci:`, `refactor:`, `deps:`, `agents:`.
- On `main`: only `block N: <title>` (squashed block) and `docs: <summary>`
  (Markdown files only, no change of behavior). Git hooks enforce this and
  run `scripts/check.sh`. These subjects become the text of the release:
  write them for users.

## Block format in `PLAN.md` (under "Current")

```
## Block N. Title (source: owner's request, YYYY-MM-DD)

One paragraph: why and scope.

- [ ] N.1 <one-line summary>
  - do: what changes, files
  - check: unit tests; what to look at in the editor

**Acceptance:** what must pass to close the block.
```

## Plan a block

1. `git switch main` (clean tree), `git switch -c block/N` with the next free
   number (`git branch --list 'block/*'`).
2. Check each claim of the request against the code. Decisions the owner must
   make are asked, not assumed.
3. Write the block into `PLAN.md`, commit `plan: specify block N`. Stop and
   show the owner a short summary unless told to proceed.

## Execute the block

For each task in order:

1. Mark it `[~]`, read the code it touches.
2. Tests, then code; `README.md` in the same commit when behavior changes.
3. `npm test` in the loop, then `scripts/check.sh`.
4. Start the `reviewer` agent for tasks that touch the webview, file parsing,
   the KiCanvas patches or the release workflow. Fix its findings.
5. Mark `[x]` and commit `block N.M: <summary>`. Defects found but not fixed
   go to `DEFECTS.md` in the same commit.

## Close the block

1. Check every acceptance item, `scripts/check.sh`, `scripts/package.sh`.
2. Remove the block text from `PLAN.md` (leave "No block is open."), commit
   `plan: close block N`.
3. `git switch main && git merge --squash block/N`, one commit
   `block N: <title>`. Its body is the block's only record: source and dates,
   `- N.M <summary>` per task, checks, branch name.
4. Report: one line per task, open questions, new defects and ideas, and what
   the owner should look at in the editor. Never push.

## Release (only on the owner's command)

The tag is the version; `package.json` keeps `0.0.0-dev`.

1. On `main`, no block open: `scripts/check.sh`, `scripts/package.sh X.Y.Z`.
   The version number is the owner's choice.
2. `git tag -a vX.Y.Z -m vX.Y.Z`.
3. The owner pushes `main` and the tag. CI builds the `.vsix` and publishes it
   with `SHA256SUMS` in the GitHub release; its text is the list of commit
   subjects since the previous tag.
