---
name: release
description: Release a new VibeAudio version - check main, agree the version, tag, publish through CI, write the notes, verify npm.
argument-hint: "[x.y.z]"
disable-model-invocation: true
---

# Release VibeAudio

Requested version: `$ARGUMENTS` (may be empty).

Starting this skill is not yet a go-ahead to publish. Step 3 is, and nothing before it may tag, push or publish.

GitHub writes and pushes must use the `kiril6` account, never the active work account. Never run `gh auth switch`; prefix each command instead:

- `GH_TOKEN=$(gh auth token --user kiril6) gh ...`
- `GH_TOKEN=$(gh auth token --user kiril6) git -c credential.helper= -c credential.helper='!gh auth git-credential' push ...`

## 1. Check that main can be released

1. `git fetch origin --tags`, then `git status --short`. Stop if anything is uncommitted.
2. List what would ship: `git log --oneline "$(git describe --tags --abbrev=0 origin/main)"..origin/main`. Stop if it is empty.
3. Find the `test` workflow run for the exact commit at `origin/main`. It must have finished with success on every job. If it is still running, wait. If a macOS job was cancelled after 15 minutes with no steps and no runner, that was GitHub's queue: re-run that job. Any other failure stops the release.
4. If anything changed under `mods/vibe/` since the last tag, run `command claude plugin test` in `mods/vibe`. CI does not run these. Use `command`: a shell function named `claude` can start a model session instead.

## 2. Work out the version

- Patch: only fixes, docs, tests or dependencies.
- Minor: any new flag, button, genre, setting or supported agent.

If a version was requested and it does not fit this rule, say so, but the user decides.

## 3. Ask

Show the user, in one message: the version and why, the commits that ship, the draft release notes, and the state of main's tests. Then ask whether to publish that version, and wait for a clear yes. A version named when the skill was started does not replace this answer.

## 4. Tag and push

1. Work on the released commit: `git switch main && git pull --ff-only`. If `main` is checked out in another worktree, use `git switch --detach origin/main`.
2. `git config user.email` must be the GitHub noreply address. If not, stop.
3. `npm version x.y.z`. This also updates the three plugin manifests. Check that `git show --stat HEAD` lists `package.json` and all three.
4. Push the commit and its tag together: `git push --atomic origin HEAD:main vX.Y.Z` (with the prefix above). If it is rejected, stop: do not force it.

The tag starts `publish.yml`, which runs the tests and publishes. **Never run `npm publish` by hand.**

## 5. Release notes

Once `publish.yml` succeeds, create the GitHub release with `gh release create vX.Y.Z --verify-tag --title vX.Y.Z --notes-file <file>`. Follow the previous release's shape: one bullet per user-visible change with its PR number, the upgrade commands, then a "Not verified" line that is honest about what nobody checked.

If publishing failed, do not create the release. Report the failing step; a tag that has been pushed is never moved.

## 6. Verify

1. Poll `curl -s https://registry.npmjs.org/vibeaudio/latest` until it shows the new version. It can take a few minutes, and `npm view` lags further behind.
2. The release must have exactly one asset, `vibeaudio-gemini-extension.tar.gz`, attached by the `gemini-extension` workflow.

## 7. Finish

Report the npm version, the release link and anything that was not verified. Then ask before doing either of these:

- updating the roadmap issue (#129)
- updating the user's own installs: `npm i -g vibeaudio`, `claude plugin marketplace update vibeaudio`, `claude plugin update vibeaudio-mod@vibeaudio`
