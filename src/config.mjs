import { defineConfig } from '@playwright/test'

/**
 * Everything a run writes goes under one gitignored folder. The workflows read the JSON summary
 * and upload the HTML report from these exact paths, so they are not options.
 */
export const OUTPUT_ROOT = '.visual'
export const RESULTS_DIR = `${OUTPUT_ROOT}/results`
export const REPORT_DIR = `${OUTPUT_ROOT}/report`
export const SUMMARY_FILE = `${OUTPUT_ROOT}/summary.json`

/**
 * A desktop and a phone layout. The phone is captured at 1x: a real phone's 3x would triple every
 * baseline's size to catch nothing the layout at that width does not already show.
 */
export const DEFAULT_VIEWPORTS = {
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
  mobile: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  },
}

const isUpdateRun = (argv) =>
  argv.some((arg) => arg === '-u' || arg.startsWith('--update-snapshots')) &&
  !argv.includes('--update-snapshots=none')

/**
 * Baselines are pixels out of one environment: the pinned Playwright container on x86_64 Linux.
 * Fonts rasterize differently on macOS, Windows and arm64, enough to fail every capture at
 * `threshold: 0`, so a baseline recorded anywhere else is one CI can never reproduce. The guard
 * sits in the config so that every way of asking Playwright to update goes through it.
 */
export const canRecordBaselines = ({
  platform = process.platform,
  arch = process.arch,
  env = process.env,
} = {}) => (platform === 'linux' && arch === 'x64') || env.VRW_ALLOW_LOCAL_UPDATE === '1'

export const assertCanRecordBaselines = ({
  argv = process.argv,
  platform = process.platform,
  arch = process.arch,
  env = process.env,
} = {}) => {
  if (!isUpdateRun(argv)) return
  if (canRecordBaselines({ platform, arch, env })) return

  throw new Error(
    [
      `Refusing to record visual baselines on ${platform}/${arch}.`,
      '',
      'Baselines are recorded in the pinned Playwright container on linux/amd64, the same',
      'environment CI compares in. Captures from this machine would not match there.',
      '',
      'Record them in that container instead:',
      '',
      '  npx vrw docker --update-snapshots=all',
      '',
      'or comment `/accept-visuals <sha>` on the pull request and let CI record them.',
      '(Set VRW_ALLOW_LOCAL_UPDATE=1 to override, if you really know better.)',
    ].join('\n')
  )
}

/**
 * A Playwright config for visual regression tests.
 *
 * Anything Playwright accepts can be passed and wins over the defaults here, except the output
 * paths, which the workflows depend on.
 *
 * @param {import('./index').VisualConfigOptions} options
 */
export const defineVisualConfig = (options = {}) => {
  assertCanRecordBaselines()

  const {
    testDir = 'tests/visual',
    baseURL,
    webServer,
    viewports = DEFAULT_VIEWPORTS,
    threshold = 0,
    maxDiffPixels = 0,
    use = {},
    expect: expectOptions = {},
    ...rest
  } = options

  return defineConfig({
    testDir,
    // Its own suffix, so Vitest and Jest (which claim `*.spec.*` and `*.test.*`) leave these alone.
    testMatch: '**/*.visual.@(ts|js|mjs|mts)',
    // One canonical set. Playwright's default puts `{platform}` in the path, which gives every OS a
    // baseline directory of its own, and two sets that drift apart without anything noticing.
    snapshotPathTemplate: '{testDir}/__screenshots__/{projectName}/{arg}{ext}',
    outputDir: RESULTS_DIR,
    fullyParallel: true,
    // Playwright writes a missing baseline on any machine by default, which on a laptop quietly
    // creates captures CI cannot reproduce. Only the pinned environment may write one.
    updateSnapshots: canRecordBaselines() ? 'missing' : 'none',
    // Capped: captures wait on things settling in wall-clock time, so workers that starve each
    // other of CPU make runs slower and flakier, not faster.
    workers: 2,
    // A capture that raced an animation passes the second time; a real regression fails both.
    retries: 1,
    timeout: 60_000,
    forbidOnly: !!process.env.CI,
    reporter: [
      ['list'],
      ['html', { open: 'never', outputFolder: REPORT_DIR }],
      // How CI tells "a capture did not match" apart from "the harness never ran".
      ['json', { outputFile: SUMMARY_FILE }],
    ],
    ...rest,
    expect: {
      timeout: 15_000,
      ...expectOptions,
      toHaveScreenshot: {
        animations: 'disabled',
        caret: 'hide',
        scale: 'css',
        // Exact pixels. The environment is pinned, so there is no rendering noise to absorb, and
        // Playwright's default perceptual threshold of 0.2 lets real colour changes through.
        threshold,
        maxDiffPixels,
        ...expectOptions.toHaveScreenshot,
      },
    },
    use: {
      baseURL,
      // The baselines are pixels out of this one browser.
      browserName: 'chromium',
      trace: 'off',
      video: 'off',
      screenshot: 'off',
      ...use,
    },
    projects: Object.entries(viewports).map(([name, device]) => ({ name, use: device })),
    webServer,
  })
}
