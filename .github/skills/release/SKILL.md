---
name: release
description: >-
  Release Wingman: bump version on develop (scope inferred from conventional
  commits between origin/main and develop, or forced via --scope
  major|minor|patch), build the macOS app and standalone binary, merge develop
  into main with --no-ff, tag vX.Y.Z, push branches + tag, publish a GitHub
  Release with generated notes and assets (SEA binary + Wingman.app.zip), then
  rebase develop back onto main. Use when the user says "release", "發版",
  "出版本", "cut a release", or invokes `release [--scope <major|minor|patch>]`.
---

# release

Cut a Wingman release end-to-end. Follow the phases in order; stop and report
on any failure. Never skip the gh account restore in Phase 6.

Usage: `release [--scope <major|minor|patch>]`

## Phase 0 — Preconditions

1. `git fetch origin --prune`
2. Working tree must be clean (`git status --short` empty, ignoring untracked
   files excluded from the release). Abort otherwise.
3. Checkout `develop`. It must contain `origin/main` (all of main's history);
   abort if `git merge-base --is-ancestor origin/main develop` fails.
4. Abort if there are no commits in `origin/main..develop`.

## Phase 1 — Determine scope and bump version on develop

1. If the user passed `--scope`, use it.
2. Otherwise infer from conventional commits in `git log origin/main..develop`:
   - any `BREAKING CHANGE:` footer or `type!:` suffix → **major**
   - else any `feat:` → **minor**
   - else → **patch**
3. Report the inferred scope and resulting version to the user before applying.
4. On `develop`: `npm version <scope> --no-git-tag-version`
   (the `version` npm script syncs `src/version.ts` automatically), then
   commit: `chore: bump version to <X.Y.Z>` (with the standard Co-authored-by
   trailer).

## Phase 2 — Merge into main and tag

1. `git checkout main && git reset --hard origin/main`
2. `git merge --no-ff develop -m "merge: develop into main"` (+ trailer)
3. Abort on conflicts and report; never resolve silently.
4. Tag on main: `git tag -a v<X.Y.Z> -m "v<X.Y.Z>"`. Abort if the tag exists.

## Phase 3 — Build release assets (from tagged main)

1. `npm run app:mac` — builds both `release/wingman` (SEA binary) and
   `release/Wingman.app`, embedding the bumped version.
2. Sanity check: `release/wingman help` output contains `v<X.Y.Z>`.
3. Zip the app: `cd release && ditto -c -k --keepParent Wingman.app Wingman.app.zip`

## Phase 4 — Rebase develop and push

1. `git checkout develop && git rebase main` (fast-forwards develop to the
   merge commit, keeping the current workflow's post-release state).
2. `git push origin main develop v<X.Y.Z>`

## Phase 5 — Release notes

Generate notes from the commits that went into this release (the
`feat:`/`fix:` subjects collected in Phase 1), in exactly this format —
omit either section when empty; keep PR/issue refs like `(#12)` when present
in commit subjects; mark breaking entries with a bold `**BREAKING**` note:

```
<Release summary — one or two sentences describing the theme of this release>

## New features

- <feature 1, with PR/issue refs in parens>. **BREAKING**: <only if applicable>.
- <feature 2>

## Bug fixes

- <fix 1>
- <fix 2>
```

Write the notes to a temp file (real newlines — never `\n` escapes inside a
single-line string).

## Phase 6 — Publish GitHub Release (gh account dance)

The GitHub Release must be created by the account that owns the remote repo,
but Wingman's Copilot auth follows the active `gh` account — leaving the
wrong account active degrades the model list (e.g. only `auto`).

1. `owner=$(gh repo view --json owner --jq .owner.login)`
2. `previous=$(gh auth status)` → record the currently active github.com account.
3. If active ≠ owner: tell the user you are switching, then
   `gh auth switch -h github.com -u <owner>`.
4. `gh release create v<X.Y.Z> release/wingman release/Wingman.app.zip
   --title "v<X.Y.Z>" --notes-file <notes-file>`
5. **Always switch back**: `gh auth switch -h github.com -u <previous>` —
   even if the release command failed. Confirm with `gh auth status`.
6. Verify: `gh release view v<X.Y.Z> --json tagName,assets` shows both assets.

## Phase 7 — Report

Summarize to the user: version, scope (inferred or forced), merge/tag SHAs,
pushed refs, release URL, attached assets, and confirmation that the gh
account was restored. Clean up the temp notes file and `release/Wingman.app.zip`.
