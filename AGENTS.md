# Super Mango Whimsy — Workspace Rules

## Definition of Done: Ship to `main` & Validate Live E2E

Unless the user explicitly asks to keep changes local or stop before pushing, every completed code or content change in this repository MUST follow this full completion loop before informing the user that the task is finished:

1. **Local Verification**
   - Run `bunx tsc --noEmit`, `bun test`, and `bun run build`.
   - Confirm 0 TypeScript errors, 0 failing tests, and a clean production build.
2. **Commit & Push on `main`**
   - Confirm the active branch is `main` and stage only intended changes.
   - Commit with a clear conventional commit message and push directly to `origin main`.
3. **Wait for GitHub Pages Deployment**
   - Find the triggered `Deploy Super Mango Whimsy to GitHub Pages` workflow run for the pushed commit SHA (`gh run list -L 3 --json databaseId,headSha,status,conclusion,url`).
   - Watch it to completion with `gh run watch <run-id> --exit-status` (never use shell `sleep` polling) and confirm both `build` and `deploy` succeed.
4. **Live Post-Deploy E2E Validation**
   - Confirm `git status --short` is clean.
   - Verify `HTTP/2 200` and updated `last-modified` timestamps on live GitHub Pages routes (`https://jonathanperis.dev/super-mango-whimsy/`, `/editor/`, `/about/`, and `sw.js`).
   - Verify that the live deployed HTML/JS assets actually contain the shipped change (e.g., matching build bundle hash, expected HTML/copy/code markers, or live feature checks).
5. **Report Finished**
   - Only after live E2E validation passes, inform the user that the work is finished, reporting the commit SHA, GitHub Actions run URL, and live verification results.
   - If push, CI/deploy, or live validation fails, fix or report the failure instead of claiming completion.
