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

const pendingRequests = new WeakMap()

/**
 * Starts counting the page's in-flight requests, so `settle` can wait for the data a page fetches
 * after `load` instead of guessing. Long-lived streams (EventSource, WebSocket) are left out
 * because they never finish. The `test` exported here calls this for every page.
 *
 * @param {import('@playwright/test').Page} page
 */
export const trackRequests = (page) => {
  if (pendingRequests.has(page)) return
  const pending = new Set()
  pendingRequests.set(page, pending)
  page.on('request', (request) => {
    if (!['eventsource', 'websocket'].includes(request.resourceType())) pending.add(request)
  })
  const done = (request) => pending.delete(request)
  page.on('requestfinished', done)
  page.on('requestfailed', done)
}

/**
 * Resolves once no request has been in flight for `quiet` ms. Polling apps still get there: a
 * request every few seconds leaves plenty of quiet between. Fails, naming what is stuck, if the
 * network never goes quiet, because a capture taken mid-fetch is a capture of a loading state.
 */
const waitForQuietNetwork = async (page, { quiet = 500, timeout }) => {
  const pending = pendingRequests.get(page)
  if (!pending) {
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
    return
  }
  const deadline = Date.now() + timeout
  let quietSince = Date.now()
  for (;;) {
    if (pending.size > 0) quietSince = Date.now()
    else if (Date.now() - quietSince >= quiet) return
    if (Date.now() > deadline) {
      const urls = [...pending].map((request) => request.url()).slice(0, 5)
      throw new Error(`settle(): requests still in flight after ${timeout}ms:\n  ${urls.join('\n  ')}`)
    }
    await page.waitForTimeout(50)
  }
}

/** Busy regions and indeterminate spinners (MUI, Chakra, Radix and plain ARIA all use these). */
export const DEFAULT_LOADING_SELECTOR = '[aria-busy="true"], [role="progressbar"]:not([aria-valuenow])'

/**
 * Waits for everything that renders after `load`: data fetched on mount, web fonts, every image
 * (lazy ones included), loading indicators to go away, and the page to stop changing. Returns
 * scrolled to the top so sticky headers land in the same place every run.
 *
 * A CSS-animated spinner does not change the DOM, so "the page stopped changing" alone happily
 * captures a loading state. That is what the request tracking and the loading selector are for.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{ timeout?: number, loadingSelector?: string | false }} [options]
 */
export const settle = async (page, { timeout = 15_000, loadingSelector = DEFAULT_LOADING_SELECTOR } = {}) => {
  await page.waitForLoadState('load')
  await waitForQuietNetwork(page, { timeout })
  await page.evaluate(() => document.fonts.ready.then(() => undefined))

  // A lazy image far below the viewport never starts loading, and a full-page capture scrolls
  // past it while it is half painted.
  await page.evaluate(() => {
    for (const image of document.images) image.loading = 'eager'
  })
  await page.waitForFunction(() => Array.from(document.images).every((image) => image.complete), null, {
    timeout,
  })

  if (loadingSelector) {
    const loading = page.locator(loadingSelector).filter({ visible: true })
    await loading
      .first()
      .waitFor({ state: 'hidden', timeout })
      .catch(async () => {
        const count = await loading.count()
        throw new Error(
          `settle(): ${count} loading indicator(s) matching '${loadingSelector}' still visible after ${timeout}ms. ` +
            'Mock or seed whatever they wait on, or pass a different loadingSelector (false to skip).'
        )
      })
    // Whatever replaced the spinner may fetch more.
    await waitForQuietNetwork(page, { timeout })
  }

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
 * in-flight requests tracked for `settle`, third-party requests blocked, `Date` frozen, `Math.random` seeded. Each is a fixture option, so
 * `test.use({ frozenTime: false })` and friends turn them off per file or per describe block.
 */
export const test = base.extend({
  frozenTime: [DEFAULT_CLOCK, { option: true }],
  allowedOrigins: [[], { option: true }],
  randomSeed: [42, { option: true }],
  page: async ({ page, baseURL, frozenTime, allowedOrigins, randomSeed }, use) => {
    trackRequests(page)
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
      await gotoAndSettle(page, path, options.settle)
      await options.beforeCapture?.(page)
      await expect(page).toHaveScreenshot(`${name}.png`, {
        fullPage: options.fullPage ?? true,
        mask: (options.mask ?? []).map((selector) => page.locator(selector)),
      })
    })
  }
}
