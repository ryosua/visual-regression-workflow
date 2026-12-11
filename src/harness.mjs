import { expect, test as base } from '@playwright/test'

/** The moment every page believes it is, unless a test says otherwise. */
export const DEFAULT_CLOCK = '2026-01-15T12:00:00Z'

/**
 * Lets requests to the site's own origin (and any listed) through and aborts the rest. A capture
 * that reaches a third party changes when the third party does, and analytics or ads would make
 * the result depend on whose machine is running it. Routes added later in a test take precedence,
 * so mocking an API on top of this works as usual.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string[]} allowedOrigins
 */
export const blockThirdPartyRequests = async (page, allowedOrigins) => {
  const allowed = new Set(
    allowedOrigins.filter(Boolean).map((origin) => new URL(origin).origin)
  )
  await page.route('**/*', async (route) => {
    const { origin } = new URL(route.request().url())
    if (allowed.has(origin)) {
      await route.fallback()
      return
    }
    await route.abort('blockedbyclient')
  })
}

/**
 * Replaces `Math.random` with a seeded generator (mulberry32), so shuffles, generated ids and
 * random placeholder content come out the same on every run.
 *
 * @param {import('@playwright/test').Page} page
 */
export const seedRandom = async (page, seed = 42) => {
  await page.addInitScript((initial) => {
    let state = initial >>> 0
    Math.random = () => {
      state = (state + 0x6d2b79f5) >>> 0
      let t = state
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }, seed)
}

/**
 * Resolves once an element has stopped changing (box and markup) for `frames` consecutive
 * animation frames. Charts and maps that mount empty and draw in over a second or two are
 * otherwise captured mid-draw. Gives up quietly after `timeout`, because `toHaveScreenshot` then
 * still insists on two identical frames before comparing.
 *
 * @param {import('@playwright/test').Locator} locator
 * @param {{ frames?: number, timeout?: number }} [options]
 */
export const waitUntilStill = async (locator, { frames = 10, timeout = 10_000 } = {}) => {
  await locator.first().waitFor({ state: 'visible', timeout })
  await locator.first().evaluate(
    (element, { frames, timeout }) =>
      new Promise((resolve) => {
        const deadline = performance.now() + timeout
        let previous = ''
        let stillFor = 0
        const check = () => {
          const { x, y, width, height } = element.getBoundingClientRect()
          const current = `${x},${y},${width},${height},${element.scrollHeight}:${element.innerHTML}`
          stillFor = current === previous ? stillFor + 1 : 0
          previous = current
          if (stillFor >= frames || performance.now() > deadline) {
            resolve(undefined)
            return
          }
          requestAnimationFrame(check)
        }
        requestAnimationFrame(check)
      }),
    { frames, timeout }
  )
}

/**
 * Waits for everything that renders after `load`: data fetched on mount, web fonts, every image
 * (lazy ones included), and the page to stop changing. Returns scrolled to the top so sticky
 * headers land in the same place every run.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{ timeout?: number }} [options]
 */
export const settle = async (page, { timeout = 10_000 } = {}) => {
  await page.waitForLoadState('load')
  // Best effort: a page holding a socket or polling never goes idle, and that is not a failure.
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
  await page.evaluate(() => document.fonts.ready.then(() => undefined))

  // A lazy image far below the viewport never starts loading, and a full-page capture scrolls
  // past it while it is half painted.
  await page.evaluate(() => {
    for (const image of document.images) image.loading = 'eager'
  })
  await page.waitForFunction(() => Array.from(document.images).every((image) => image.complete), null, {
    timeout,
  })

  await waitUntilStill(page.locator('body'), { timeout })
  await page.evaluate(() => window.scrollTo(0, 0))
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} path
 */
export const gotoAndSettle = async (page, path, options) => {
  await page.goto(path, { waitUntil: 'load' })
  await settle(page, options)
}

/**
 * Hides everything that comes before an element in the document, so an element capture does not
 * shift (and re-dither gradients) whenever content above it changes height. Sticky headers go with
 * it, which keeps them from being painted in the middle of a tall element's capture.
 *
 * @param {import('@playwright/test').Locator} locator
 */
export const hideEverythingAbove = async (locator) => {
  await locator.evaluate((element) => {
    for (let node = element; node.parentElement; node = node.parentElement) {
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if ('style' in sibling) sibling.style.display = 'none'
      }
    }
  })
}

/**
 * `@playwright/test`'s `test`, with every page made reproducible before the test touches it:
 * third-party requests blocked, `Date` frozen, `Math.random` seeded. Each is a fixture option, so
 * `test.use({ frozenTime: false })` and friends turn them off per file or per describe block.
 */
export const test = base.extend({
  frozenTime: [DEFAULT_CLOCK, { option: true }],
  allowedOrigins: [[], { option: true }],
  randomSeed: [42, { option: true }],
  page: async ({ page, baseURL, frozenTime, allowedOrigins, randomSeed }, use) => {
    await blockThirdPartyRequests(page, [baseURL, ...allowedOrigins])
    if (frozenTime) await page.clock.setFixedTime(new Date(frozenTime))
    if (randomSeed !== false) await seedRandom(page, randomSeed)
    await use(page)
  },
})

export { expect }

/** `/` is `home`, `/blog/hello-world` is `blog-hello-world`. */
export const nameFromPath = (path) => {
  const { pathname } = new URL(path, 'http://x')
  const name = pathname
    .replace(/\.html?$/, '')
    .split('/')
    .filter(Boolean)
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return name || 'home'
}

/**
 * One full-page capture per entry, at every viewport in the config.
 *
 * @param {Array<string | import('./index').PageCapture>} pages
 * @param {import('./index').CaptureOptions} [defaults]
 */
export const screenshotPages = (pages, defaults = {}) => {
  for (const entry of pages) {
    const capture = typeof entry === 'string' ? { path: entry } : entry
    const { path, name = nameFromPath(path) } = capture
    const options = { ...defaults, ...capture }

    test(name, async ({ page }) => {
      await options.setup?.(page)
      await gotoAndSettle(page, path)
      await options.beforeCapture?.(page)
      await expect(page).toHaveScreenshot(`${name}.png`, {
        fullPage: options.fullPage ?? true,
        mask: (options.mask ?? []).map((selector) => page.locator(selector)),
      })
    })
  }
}
