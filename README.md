# visual-regression-workflow

> [!WARNING]
> ⚠️ **Experimental.** This is being tested on real projects and is not yet published to npm.
> The API, the workflow inputs and the CLI may change without notice. Not recommended for
> production use yet.
>
> To try it before release, install it from GitHub, pinned to a commit, and point the two
> workflow files at that same commit instead of `@v0`:
>
> ```bash
> npm install --save-dev --save-exact "git+https://github.com/ryosua/visual-regression-workflow.git#<commit>"
> npx vrw init
> ```

Pixel-exact visual regression tests for any web project, in one command.

- **Playwright screenshots** of your built site, at desktop and phone widths.
- **Compared on every pull request** inside the official Playwright container, picked from the
  exact version your project pins. The same pixels every run, so the check can use `threshold: 0`.
- **A bot comment** that says what happened, with an expected / actual / diff report to download.
- **Accept intentional changes with a comment**: `/accept-visuals <sha>`. CI re-records the
  captures in the same container and commits only the PNGs to the branch.
- **Run CI's exact environment locally** with `vrw docker`, even on an Apple Silicon Mac.

No service, no account, no external storage. Baselines are PNGs in your repository, reviewed in
the same pull request as the code that changed them.

## Quick start

```bash
npx visual-regression-workflow init
```

This installs `@playwright/test` (pinned to an exact version) and this package, and adds:

| File                                      | What it is                                                     |
| ----------------------------------------- | -------------------------------------------------------------- |
| `playwright.visual.config.ts`             | How to build and serve your site, and the capture settings     |
| `tests/visual/pages.visual.ts`            | The pages to capture                                           |
| `.github/workflows/visual-regression.yml` | Compares every pull request (calls the reusable `compare.yml`) |
| `.github/workflows/visual-baseline.yml`   | Accepts changes (calls the reusable `accept.yml`)              |
| `package.json` scripts                    | `test:visual`, `test:visual:docker`, `test:visual:update`      |
| `.gitignore` entry                        | `.visual/`, where runs write their output                      |

`init` detects Next.js, Vite, Astro, SvelteKit, Nuxt, Remix, Gatsby, Eleventy and Create React
App, and guesses a build-and-serve command. Check it in `playwright.visual.config.ts`.

Then:

1. **List your pages** in `tests/visual/pages.visual.ts`:

   ```ts
   import { screenshotPages } from 'visual-regression-workflow'

   screenshotPages(['/', '/pricing', '/blog', '/blog/hello-world', '/404'])
   ```

   One page per template is usually enough. A style change that breaks one blog post breaks them
   all.

2. **Record the first baselines** in the CI container (needs Docker):

   ```bash
   npm run test:visual:update
   ```

   Or skip this, open the pull request without baselines, and accept the first captures with a
   comment.

3. **Commit, open a pull request, and merge it.** Comment-triggered workflows run from your default
   branch, so `/accept-visuals` works once `visual-baseline.yml` is on it.

## Day to day

A pull request gets one comment from the check, edited in place on every push:

- **Passed.** Every capture matches.
- **Differences found.** Lists the captures that changed and links the report. Unzip it and open
  `index.html` to compare expected, actual and diff with a slider. If every change is intentional,
  paste the line the comment gives you:

  ```
  /accept-visuals 1a2b3c4
  ```

  The SHA ties the acceptance to the commit you reviewed. If someone pushes in the meantime,
  nothing is accepted.

- **Could not run.** The build or the harness broke before anything was compared. The check says
  nothing about your change yet.
- **Skipped.** Only paths that cannot change a capture were touched (`**/*.md`, `docs/**` by
  default; see `ignore-paths`). Drafts wait until they are marked ready.

You can also accept from the Actions tab: run **Visual Baseline** with the pull request number and
SHA.

### Locally

```bash
npm run test:visual:docker   # the real check: CI's container, linux/amd64
npm run test:visual:update   # re-record baselines in that container
npm run test:visual          # native browser: handy while writing tests
```

The native run needs `npx playwright install chromium` once. On macOS, Windows or arm64 Linux it
reports differences that are only font rendering, and it refuses to write baselines, because CI
could never reproduce them. That guard lives in the config, so every route to
`--update-snapshots` goes through it (set `VRW_ALLOW_LOCAL_UPDATE=1` if you really know better).

`vrw docker` keeps the container's `node_modules` in Docker volumes, so it never touches the
host's, and the second run skips most of the install. On Apple Silicon it runs under emulation: a
couple of minutes rather than seconds.

## Why it works this way

**Baselines are pixels out of one environment.** Text rasterizes differently on macOS, on Linux, and
on arm64 Linux, enough to fail a pixel-exact comparison on every page. So the baselines are
recorded only in `mcr.microsoft.com/playwright:v<your version>-noble` on x86_64, which is what CI
compares in. The image is chosen from your `package.json` at run time, so it cannot drift from the
installed Playwright. Upgrading Playwright is a deliberate re-baseline: the pull request that bumps
it shows the differences, and you accept them.

**Exact pixels.** With the environment pinned there is no rendering noise to absorb. Playwright's
default perceptual threshold (0.2) lets real changes through, such as one shade of a dark
background swapped for another. Loosen `threshold` or `maxDiffPixels` if you must.

**Nothing re-records on its own.** A check that rewrites baselines on every push accepts a
regression before anyone has looked at it. A mismatch stays red until the code is fixed or a person
accepts the new captures.

**One baseline set.** Playwright's default snapshot path includes the OS, which gives every
platform its own set, and those drift apart silently. Here there is one:
`tests/visual/__screenshots__/<viewport>/<name>.png`.

**Deterministic pages.** The `test` this package exports blocks every request that leaves your
site's origin (analytics, fonts from a CDN unless allowed, third-party embeds), freezes `Date`, and
seeds `Math.random`. `settle()` then waits for:

- the page's own requests to finish (it tracks them from before navigation; polling is fine, as
  long as there are quiet gaps between requests),
- fonts and every image, lazy ones too,
- loading indicators to disappear (`[aria-busy="true"]` and indeterminate `role="progressbar"`
  spinners, the ARIA that MUI, Chakra, Radix and most libraries emit),
- the page to stop changing.

Playwright then waits for two identical frames before comparing. A CSS-animated spinner doesn't
change the DOM, so without the request and spinner checks a slow API gets captured as a loading
state. If requests or spinners never settle, `settle()` fails and names what it was waiting on,
rather than recording a baseline of a half-loaded page.

### Security

Pull request code only ever runs in jobs with a read-only token.

- `compare.yml`: `context` reads the pull request through the API; `compare` checks out and runs
  the PR's code with `contents: read`; `report` writes the comment and runs none of it.
- `accept.yml`: only people with write access can trigger it. `record` runs the reviewed head
  read-only and uploads PNGs. `commit` has write access, runs nothing from the branch, and treats
  the artifact as untrusted. It accepts only regular `.png` files with PNG headers at plain paths,
  then re-checks that everything staged is a PNG under the snapshot folder. It also refuses if the
  branch moved after the review.
- There is no `pull_request_target`. Pull requests from forks are compared, but their baselines
  cannot be committed from CI. Push the branch to the repository to accept them.
- `record` restores the package cache but never saves it, so code from a pull request cannot
  poison the cache your default branch uses.

## Writing tests

`screenshotPages` covers whole pages. For anything else, use `test` and `expect` from this
package. They are Playwright's own, with the determinism fixtures built in:

```ts
import { expect, gotoAndSettle, test, waitUntilStill } from 'visual-regression-workflow'

test('menu open', async ({ page }) => {
  await gotoAndSettle(page, '/')
  await page.getByRole('button', { name: 'Menu' }).click()
  await waitUntilStill(page.getByRole('dialog'))
  await expect(page).toHaveScreenshot('menu-open.png')
})

test('pricing table', async ({ page }) => {
  // Mock an API before navigating; your routes take precedence over the third-party block.
  await page.route('**/api/prices', (route) => route.fulfill({ json: { pro: 12 } }))
  await gotoAndSettle(page, '/pricing')
  await expect(page.locator('#pricing')).toHaveScreenshot('pricing-table.png')
})
```

Files must end in `.visual.ts` (or `.js`/`.mjs`), so Vitest and Jest leave them alone.

| Export                             | What it does                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------ |
| `screenshotPages(pages, options?)` | One full-page capture per path. Entries can be `{ path, name, mask, setup, beforeCapture, fullPage, settle }`. |
| `test`, `expect`                   | Playwright's, plus fixtures `frozenTime`, `allowedOrigins`, `randomSeed` (set with `test.use`; `false` turns one off). |
| `gotoAndSettle(page, path)`        | Navigate, then `settle`.                                                             |
| `settle(page, options?)`           | Wait for requests, fonts, images, loading indicators and a still page; scroll to the top. Options: `timeout`, `loadingSelector` (`false` to skip). |
| `waitUntilStill(locator)`          | Wait until an element stops changing (charts, maps, transitions).                    |
| `hideEverythingAbove(locator)`     | Stops an element capture from shifting when content above it changes height.         |

## Configuration

`playwright.visual.config.ts`:

```ts
import { defineVisualConfig } from 'visual-regression-workflow'

export default defineVisualConfig({
  baseURL: 'http://127.0.0.1:4173',
  webServer: { command: 'npm run build && npx vrw serve dist --port 4173 --spa', url: 'http://127.0.0.1:4173' },

  // Optional:
  viewports: { desktop: { viewport: { width: 1440, height: 900 } } }, // default: desktop 1280×800 + mobile 390×844
  threshold: 0,       // per-pixel colour tolerance
  maxDiffPixels: 0,   // pixels allowed to differ
  testDir: 'tests/visual',
  use: { colorScheme: 'dark', locale: 'en-US' },
  // ...anything else Playwright's defineConfig accepts
})
```

Screenshot the production build rather than a dev server, so what is compared is what ships.
`vrw serve <dir> [--port] [--spa]` serves a static build in the foreground: `/about` resolves to
`about.html` or `about/index.html`, and `--spa` falls back to `index.html`.

**An app with an API and a database?** Start the real backend against a throwaway database seeded
the same way every run:

```ts
webServer: {
  command: 'npm run build && rm -rf .visual/db && DB_FILE=.visual/db/app.db npm run seed && DB_FILE=.visual/db/app.db PORT=4173 npm start',
  url: 'http://127.0.0.1:4173',
},
```

Or mock the API in each test with `page.route`. You can also pass an array to start several
servers.

**A custom install** (extra workspaces, a server folder, a private registry) goes in
`package.json`. CI and `vrw docker` both use it:

```json
"visualRegression": {
  "install": "npm ci && npm ci --prefix server"
}
```

**Workflow inputs** go in the two caller workflows:

| Input               | Workflow  | Default                                | Purpose                                            |
| ------------------- | --------- | -------------------------------------- | -------------------------------------------------- |
| `working-directory` | both      | `.`                                    | Monorepos: where `package.json` and the config are |
| `ignore-paths`      | compare   | `**/*.md`, `docs/**`, …                | Changes that skip the comparison                   |
| `retention-days`    | compare   | `7`                                    | How long a failed run's report is kept             |
| `snapshot-dir`      | accept    | `tests/visual/__screenshots__`         | Change it if you change `testDir`                  |
| `rerun-workflows`   | accept    | `visual-regression.yml`                | Workflows re-run on the commit that accepts baselines (each needs `workflow_dispatch` with a `pr` input) |

**`VISUAL_BASELINE_TOKEN`** (optional secret): a commit pushed with the default `GITHUB_TOKEN` does
not trigger other workflows. Without this secret, the accept workflow dispatches the ones listed
in `rerun-workflows` (the visual check by default); add your other required checks there, each
with a `workflow_dispatch` trigger taking a `pr` input. With a
fine-grained PAT or GitHub App token that has `contents: write`, the commit triggers everything
like a normal push.

Package managers: npm, Yarn (classic and Berry), pnpm and Bun, detected from the lockfile.

## Alternatives

Before you adopt this, check whether one of these fits better:

| Project | Where baselines live | How changes are accepted | Notes |
| ------- | -------------------- | ------------------------ | ----- |
| Playwright's own [`toHaveScreenshot`](https://playwright.dev/docs/test-snapshots) | Your repo | You run `--update-snapshots` | This package is built on it. On its own it leaves the environment, review flow and CI to you. |
| [Argos](https://argos-ci.com) | Hosted | Review UI in the pull request | The most polished review experience. Free Hobby tier (5,000 screenshots a month), paid for teams. |
| [Chromatic](https://www.chromatic.com) / [Percy](https://percy.io) | Hosted | Review UI | Commercial services. Chromatic is Storybook-first. |
| [plotly/nitpix](https://github.com/plotly/nitpix) | Orphan branch in your repo | `/nitpix approve` comment | The closest in spirit: GitHub-native, self-hosted, privilege-split, framework-agnostic. Leaves browser pinning to you. Very new. |
| [reg-suit](https://github.com/reg-viz/reg-suit) | S3 / GCS | Report and PR comment, no approval step | Mature, tool-agnostic comparison CLI. Needs cloud storage. |
| [Visual Regression Tracker](https://github.com/Visual-Regression-Tracker/Visual-Regression-Tracker) | Your own server | Web UI | Self-hosted service, with SDKs for Playwright and others. |
| [BackstopJS](https://github.com/garris/BackstopJS) | Your repo | `backstop approve` locally | Long-standing, runs in its own Docker image, no pull request flow. |
| Lost Pixel | n/a | n/a | Archived in April 2026. |

Comment-triggered `/update-snapshots` workflows also show up in many blog posts as code to copy
into one repository. This project packages that pattern and adds the pinned, version-derived
container, the SHA-bound acceptance and the privilege split.

## Releasing (maintainers)

Consumers pin the reusable workflows to a major-version tag (`@v0`, then `@v1`, …), which `init`
writes into the caller workflows. To release:

```bash
npm version <patch|minor|major>
git push --follow-tags
git tag -f v0 && git push -f origin v0    # move the major tag
npm publish
```

## License

MIT
