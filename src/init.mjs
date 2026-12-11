import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  addDevCommand,
  detectPackageManager,
  installedPlaywrightVersion,
  readPackageJson,
  runScriptCommand,
} from './project.mjs'

const TEMPLATES = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates')
const SELF = JSON.parse(readFileSync(join(TEMPLATES, '..', 'package.json'), 'utf8'))

/** Where the reusable workflows live, and the tag consumers pin them to. */
export const WORKFLOW_REPO = 'ryosua/visual-regression-workflow'
export const WORKFLOW_REF = `v${SELF.version.split('.')[0]}`

const has = (pkg, name) => !!(pkg.dependencies?.[name] || pkg.devDependencies?.[name])

/**
 * How to build the site and serve the result in the foreground, guessed from its dependencies.
 * Static builds are served by `vrw serve`, which serves exactly what was built and stays in the
 * foreground for Playwright (some framework preview commands daemonize or watch files).
 */
export const detectServeCommand = (pkg, pm, port) => {
  const build = pkg.scripts?.build ? `${runScriptCommand(pm, 'build')} && ` : ''

  if (has(pkg, 'next')) return { framework: 'Next.js', command: `${build}npx next start -p ${port} -H 127.0.0.1` }
  if (has(pkg, '@sveltejs/kit')) return { framework: 'SvelteKit', command: `${build}npx vite preview --port ${port} --strictPort --host 127.0.0.1` }
  if (has(pkg, 'nuxt')) return { framework: 'Nuxt', command: `${build}PORT=${port} HOST=127.0.0.1 node .output/server/index.mjs` }
  if (has(pkg, '@remix-run/serve')) return { framework: 'Remix', command: `${build}PORT=${port} npx remix-serve ./build/server/index.js` }
  if (has(pkg, 'astro')) return { framework: 'Astro', command: `${build}npx vrw serve dist --port ${port}` }
  if (has(pkg, 'gatsby')) return { framework: 'Gatsby', command: `${build}npx vrw serve public --port ${port}` }
  if (has(pkg, '@11ty/eleventy')) return { framework: 'Eleventy', command: `${build}npx vrw serve _site --port ${port}` }
  if (has(pkg, 'react-scripts')) return { framework: 'Create React App', command: `${build}npx vrw serve build --port ${port} --spa` }
  if (has(pkg, 'vite')) return { framework: 'Vite', command: `${build}npx vrw serve dist --port ${port} --spa` }
  if (pkg.scripts?.start) return { framework: undefined, command: `${build}PORT=${port} ${runScriptCommand(pm, 'start')}` }
  return { framework: undefined, command: `${build}npx vrw serve dist --port ${port}` }
}

const render = (template, values) =>
  readFileSync(join(TEMPLATES, template), 'utf8').replace(/\{\{(\w+)\}\}/g, (match, key) =>
    key in values ? values[key] : match
  )

/**
 * Adds visual regression testing to the project in `cwd`: dependencies, a Playwright config, a
 * first test, the two workflows, package scripts and a gitignore entry. Never overwrites a file
 * without `force`.
 */
export const init = (cwd, { force = false, install = true, port = 4173, log = console.log } = {}) => {
  if (!existsSync(join(cwd, 'package.json'))) {
    throw new Error(`No package.json in ${cwd}. Run this from the root of a JavaScript project.`)
  }
  const pm = detectPackageManager(cwd)
  const created = []
  const skipped = []

  // 1. Dependencies. @playwright/test is pinned exactly: the CI image is chosen from it.
  let pkg = readPackageJson(cwd)
  const missing = []
  const playwrightSpec = pkg.devDependencies?.['@playwright/test'] ?? pkg.dependencies?.['@playwright/test']
  if (!playwrightSpec) missing.push('@playwright/test')
  else if (!/^\d+\.\d+\.\d+$/.test(playwrightSpec)) {
    const installed = installedPlaywrightVersion(cwd)
    if (installed) missing.push(`@playwright/test@${installed}`)
    else log(`! @playwright/test is "${playwrightSpec}". Pin it to an exact version before CI runs.`)
  }
  if (!has(pkg, SELF.name)) missing.push(`${SELF.name}@^${SELF.version}`)

  if (missing.length && install) {
    const [command, args] = addDevCommand(pm, missing)
    log(`$ ${command} ${args.join(' ')}`)
    const { status } = spawnSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' })
    if (status !== 0) throw new Error(`Installing ${missing.join(', ')} failed.`)
    pkg = readPackageJson(cwd)
  } else if (missing.length) {
    const [command, args] = addDevCommand(pm, missing)
    log(`! Skipped installing. Run: ${command} ${args.join(' ')}`)
  }

  // 2. Files.
  const { framework, command: serveCommand } = detectServeCommand(pkg, pm, port)
  const values = { repo: WORKFLOW_REPO, ref: WORKFLOW_REF, port: String(port), serveCommand: serveCommand.replace(/'/g, "\\'") }
  const files = [
    ['playwright.visual.config.ts', 'playwright.visual.config.ts'],
    ['tests/visual/pages.visual.ts', 'pages.visual.ts'],
    ['.github/workflows/visual-regression.yml', 'workflows/visual-regression.yml'],
    ['.github/workflows/visual-baseline.yml', 'workflows/visual-baseline.yml'],
  ]
  for (const [target, template] of files) {
    const path = join(cwd, target)
    if (existsSync(path) && !force) {
      skipped.push(target)
      continue
    }
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, render(template, values))
    created.push(target)
  }

  // 3. Scripts.
  const scripts = {
    'test:visual': 'playwright test -c playwright.visual.config.ts',
    'test:visual:docker': 'vrw docker',
    'test:visual:update': 'vrw docker --update-snapshots=all',
  }
  const raw = readFileSync(join(cwd, 'package.json'), 'utf8')
  const json = JSON.parse(raw)
  json.scripts ??= {}
  let scriptsChanged = false
  for (const [name, script] of Object.entries(scripts)) {
    if (json.scripts[name] && !force) continue
    json.scripts[name] = script
    scriptsChanged = true
  }
  if (scriptsChanged) {
    const indent = raw.match(/^[ \t]+(?=")/m)?.[0] ?? '  '
    writeFileSync(join(cwd, 'package.json'), `${JSON.stringify(json, null, indent)}\n`)
    created.push('package.json scripts')
  }

  // 4. .gitignore.
  const gitignore = join(cwd, '.gitignore')
  const ignored = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : ''
  if (!/^\/?\.visual\/?$/m.test(ignored)) {
    const prefix = ignored && !ignored.endsWith('\n') ? '\n' : ''
    writeFileSync(gitignore, `${ignored}${prefix}\n# Visual regression run output. Baselines under tests/visual/__screenshots__ are committed.\n.visual/\n`)
    created.push('.gitignore entry')
  }

  const run = (script) => runScriptCommand(pm, script)
  log('')
  for (const item of created) log(`+ ${item}`)
  for (const item of skipped) log(`= ${item} (exists; --force to overwrite)`)
  log(`
${framework ? `Detected ${framework}. ` : ''}The site is built and served with:
  ${serveCommand}
Adjust webServer in playwright.visual.config.ts if that is not right.

Next:
  1. List the pages to capture in tests/visual/pages.visual.ts.
  2. Record the first baselines in the CI container (needs Docker):
       ${run('test:visual:update')}
     or push without baselines and accept the first captures from the pull request.
  3. Commit, open a pull request, and merge it so the comment trigger is live on your
     default branch.

${run('test:visual')} runs natively too (after \`npx playwright install chromium\`), which is handy
while writing tests, but off linux/amd64 it reports font differences and writes no baselines.
${run('test:visual:docker')} is the real check.`)

  return { created, skipped, serveCommand }
}
