# code-kicad-viewer - agent rules

A compact viewer for KiCad files in Code (Code - OSS and its relatives): plain
JavaScript, no build step, no npm dependencies. Also follow `CLAUDE.local.md`
if present.

## Rules

- **Invariants:** the extension never writes files, never uses the network and
  does not need KiCad. Opened files are untrusted input. A change to this
  needs the owner's decision.
- **`media/kicanvas.js` is a third-party build:** never edit it by hand, only
  through `scripts/patch-kicanvas.js`.
- **No new dependencies** without the owner's decision; bundled third-party
  files keep their license notice.
- **`README.md` is the user documentation:** it changes in the same commit as
  the behavior.
- **English only** in tracked files and commit messages.
- **Tests with every task**; a fixed bug gets a regression test.
- **Never push** (only on the owner's command); never commit builds.
- A bug found but not fixed goes into `DEFECTS.md`; an own idea goes into
  `IDEAS.md`, never straight into code.

## Layout

```
extension.js     extension host: custom editors, reading files
media/           webview: viewer, panels, CSV table, KiCanvas build
models/          3D models: search, STEP reader in worker threads (occt/ is third-party)
syntaxes/        grammars and language settings
icons/           file icons
docs/            screenshots of README.md, not part of the extension
test/            unit tests (node --test)
scripts/         check.sh, status.sh, package.sh, lint.js, patch-kicanvas.js, git-hooks/
PLAN.md          open work and backlog (the only task list)
DEFECTS.md       known bugs
IDEAS.md         proposals waiting for the owner's decision
```

## Commands

- `npm test`: unit tests. `scripts/check.sh`: + syntax and lint.
- `scripts/package.sh`: development build in `dist/`.
- `scripts/status.sh`: branch, plan, defects.
- One-time setup: `git config core.hooksPath scripts/git-hooks`.

## Work

- The `run-block` skill is the procedure. In short: block N lives on
  `block/N`, one commit per task `block N.M: ...`; a closed block lands on
  `main` as one squash commit `block N: ...`. Markdown-only fixes may land on
  `main` as `docs: ...`.
- Work autonomously through a block; stop only for a decision that belongs to
  the owner.
- The version of a release is its tag `vX.Y.Z`; CI builds and publishes it.
  `version` in `package.json` never changes. There is no changelog file: git
  history is the record.
