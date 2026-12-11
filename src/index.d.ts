import type {
  Expect,
  Locator,
  Page,
  PlaywrightTestArgs,
  PlaywrightTestConfig,
  PlaywrightTestOptions,
  PlaywrightWorkerArgs,
  PlaywrightWorkerOptions,
  TestType,
} from '@playwright/test'

type Device = NonNullable<PlaywrightTestConfig['use']>

export interface VisualConfigOptions extends Omit<PlaywrightTestConfig, 'projects' | 'reporter' | 'outputDir'> {
  /** Where `*.visual.ts` files live. Baselines go in `<testDir>/__screenshots__`. Default `tests/visual`. */
  testDir?: string
  /** The URL the site is served at during the run. */
  baseURL?: string
  /** One Playwright project per entry, named by its key. Default: `desktop` (1280×800) and `mobile` (390×844). */
  viewports?: Record<string, Device>
  /** Per-pixel colour tolerance, 0 to 1. Default 0: exact pixels. */
  threshold?: number
  /** Pixels allowed to differ. Default 0. */
  maxDiffPixels?: number
}

export declare const DEFAULT_VIEWPORTS: Record<'desktop' | 'mobile', Device>
export declare const RESULTS_DIR: string
export declare const REPORT_DIR: string
export declare const SUMMARY_FILE: string
export declare const DEFAULT_CLOCK: string
export declare const DEFAULT_LOADING_SELECTOR: string

export declare function defineVisualConfig(options?: VisualConfigOptions): PlaywrightTestConfig
export declare function canRecordBaselines(context?: {
  platform?: string
  arch?: string
  env?: Record<string, string | undefined>
}): boolean
export declare function assertCanRecordBaselines(context?: {
  argv?: string[]
  platform?: string
  arch?: string
  env?: Record<string, string | undefined>
}): void

export interface VisualFixtures {
  /** The fixed time `Date` reports, or `false` to leave the clock alone. */
  frozenTime: string | Date | false
  /** Origins besides `baseURL` that requests may reach. Everything else is aborted. */
  allowedOrigins: string[]
  /** Seed for `Math.random`, or `false` to leave it random. */
  randomSeed: number | false
}

export declare const test: TestType<
  PlaywrightTestArgs & PlaywrightTestOptions & VisualFixtures,
  PlaywrightWorkerArgs & PlaywrightWorkerOptions
>
export declare const expect: Expect

export interface CaptureOptions {
  /** Capture the whole scrollable page rather than the viewport. Default true. */
  fullPage?: boolean
  /** Selectors painted over before comparing, for content that cannot be made deterministic. */
  mask?: string[]
  /** Runs before navigation: the place for `page.route` mocks. */
  setup?: (page: Page) => Promise<void> | void
  /** Passed to `settle` for this capture, e.g. `{ loadingSelector: '.skeleton' }`. */
  settle?: SettleOptions
  /** Runs after the page has settled, right before the capture. */
  beforeCapture?: (page: Page) => Promise<void> | void
}

export interface PageCapture extends CaptureOptions {
  path: string
  /** Baseline file name, without `.png`. Defaults to one derived from the path. */
  name?: string
}

export declare function screenshotPages(pages: Array<string | PageCapture>, defaults?: CaptureOptions): void
export interface SettleOptions {
  /** Per wait, in ms. Default 15000. */
  timeout?: number
  /** Elements that mean "still loading"; settle waits for them to disappear. `false` skips the wait. */
  loadingSelector?: string | false
}

export declare function settle(page: Page, options?: SettleOptions): Promise<void>
export declare function gotoAndSettle(page: Page, path: string, options?: SettleOptions): Promise<void>
export declare function trackRequests(page: Page): void
export declare function waitUntilStill(locator: Locator, options?: { frames?: number; timeout?: number }): Promise<void>
export declare function hideEverythingAbove(locator: Locator): Promise<void>
export declare function blockThirdPartyRequests(page: Page, allowedOrigins: string[]): Promise<void>
export declare function seedRandom(page: Page, seed?: number): Promise<void>
export declare function nameFromPath(path: string): string
