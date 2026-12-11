import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assertCanRecordBaselines } from '../src/config.mjs'
import { dockerArgs, externalGitDir } from '../src/docker.mjs'
import { nameFromPath } from '../src/harness.mjs'
import { detectServeCommand, init } from '../src/init.mjs'
import { detectPackageManager, installCommand, pinnedPlaywrightVersion } from '../src/project.mjs'
import { resolveRequest } from '../src/serve.mjs'

const project = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'vrw-'))
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content))
  }
  return dir
}

test('names a capture after its path', () => {
  assert.equal(nameFromPath('/'), 'home')
  assert.equal(nameFromPath('/blog/Hello_World?x=1'), 'blog-hello-world')
  assert.equal(nameFromPath('/about.html'), 'about')
})

test('detects the package manager from lockfiles and packageManager', () => {
  assert.equal(detectPackageManager(project({ 'package.json': {} })), 'npm')
  assert.equal(detectPackageManager(project({ 'package.json': {}, 'yarn.lock': '' })), 'yarn')
  assert.equal(
    detectPackageManager(project({ 'package.json': { packageManager: 'yarn@4.5.0' }, 'yarn.lock': '' })),
    'yarn-berry'
  )
  assert.equal(detectPackageManager(project({ 'package.json': {}, 'pnpm-lock.yaml': '' })), 'pnpm')
})

test('a custom install command in package.json wins', () => {
  const dir = project({ 'package.json': { visualRegression: { install: 'make deps' } }, 'yarn.lock': '' })
  assert.equal(installCommand(dir), 'make deps')
  assert.equal(installCommand(project({ 'package.json': {}, 'yarn.lock': '' })), 'yarn install --frozen-lockfile')
})

test('only an exact @playwright/test pin chooses an image', () => {
  assert.equal(pinnedPlaywrightVersion(project({ 'package.json': { devDependencies: { '@playwright/test': '1.66.0' } } })).version, '1.66.0')
  assert.equal(pinnedPlaywrightVersion(project({ 'package.json': { devDependencies: { '@playwright/test': '^1.66.0' } } })).version, undefined)
})

test('refuses to record baselines anywhere but linux/x64', () => {
  const update = ['node', 'playwright', 'test', '--update-snapshots=all']
  assert.throws(() => assertCanRecordBaselines({ argv: update, platform: 'darwin', arch: 'arm64', env: {} }), /Refusing/)
  assert.throws(() => assertCanRecordBaselines({ argv: ['-u'], platform: 'linux', arch: 'arm64', env: {} }), /Refusing/)
  assert.doesNotThrow(() => assertCanRecordBaselines({ argv: update, platform: 'linux', arch: 'x64', env: {} }))
  assert.doesNotThrow(() => assertCanRecordBaselines({ argv: ['test'], platform: 'darwin', arch: 'arm64', env: {} }))
  assert.doesNotThrow(() =>
    assertCanRecordBaselines({ argv: update, platform: 'darwin', arch: 'arm64', env: { VRW_ALLOW_LOCAL_UPDATE: '1' } })
  )
})

test('docker runs the pinned image on amd64 and shadows every node_modules', () => {
  const root = project({ 'package.json': {}, 'node_modules/x': '', 'server/node_modules/y': '' })
  const args = dockerArgs({ root, version: '1.66.0', install: 'npm ci', pm: 'npm', playwrightArgs: ['--update-snapshots=all'] })
  assert.ok(args.includes('mcr.microsoft.com/playwright:v1.66.0-noble'))
  assert.equal(args[args.indexOf('--platform') + 1], 'linux/amd64')
  assert.ok(args.some((arg) => arg.endsWith(':/work/node_modules')))
  assert.ok(args.some((arg) => arg.endsWith(':/work/server/node_modules')))
  assert.match(args.at(-1), /npm ci && npm run --silent test:visual -- '--update-snapshots=all'$/)
  assert.match(args.at(-1), /^rm -rf \/root\/\.cache\/yarn\/v\*\/\.tmp && /)
})

test('serves built files the way static hosts do', () => {
  const root = project({ 'index.html': 'i', 'about.html': 'a', 'blog/index.html': 'b', '404.html': 'n' })
  assert.deepEqual(resolveRequest(root, '/about'), { file: join(root, 'about.html'), status: 200 })
  assert.deepEqual(resolveRequest(root, '/blog/'), { file: join(root, 'blog/index.html'), status: 200 })
  assert.deepEqual(resolveRequest(root, '/missing'), { file: join(root, '404.html'), status: 404 })
  assert.deepEqual(resolveRequest(root, '/app/route', { spa: true }), { file: join(root, 'index.html'), status: 200 })
  assert.equal(resolveRequest(root, '/../../etc/passwd'), undefined)
  assert.equal(resolveRequest(root, '/%2e%2e/%2e%2e/etc/passwd'), undefined)
})

test('guesses how to serve common frameworks', () => {
  const vite = detectServeCommand({ scripts: { build: 'vite build' }, devDependencies: { vite: '1' } }, 'yarn', 4173)
  assert.equal(vite.command, 'yarn build && npx vrw serve dist --port 4173 --spa')
  assert.equal(detectServeCommand({ dependencies: { next: '1' } }, 'npm', 3000).framework, 'Next.js')
})

test('init scaffolds a project without overwriting anything', () => {
  const dir = project({
    'package.json': { name: 'site', scripts: { build: 'vite build' }, devDependencies: { vite: '1', '@playwright/test': '1.66.0', 'visual-regression-workflow': '0.1.0' } },
    'package-lock.json': '{}',
    '.gitignore': 'node_modules',
    'tests/visual/pages.visual.ts': '// mine',
  })
  const { created, skipped } = init(dir, { log: () => {} })

  assert.deepEqual(skipped, ['tests/visual/pages.visual.ts'])
  assert.ok(created.includes('.github/workflows/visual-regression.yml'))
  assert.equal(readFileSync(join(dir, 'tests/visual/pages.visual.ts'), 'utf8'), '// mine')

  const workflow = readFileSync(join(dir, '.github/workflows/visual-baseline.yml'), 'utf8')
  assert.match(workflow, /uses: ryosua\/visual-regression-workflow\/\.github\/workflows\/accept\.yml@v0/)
  assert.match(workflow, /\$\{\{ github\.event\.issue\.number \|\| inputs\.pr \}\}/)
  assert.doesNotMatch(workflow, /\{\{(repo|ref)\}\}/)

  const config = readFileSync(join(dir, 'playwright.visual.config.ts'), 'utf8')
  assert.match(config, /command: 'npm run build && npx vrw serve dist --port 4173 --spa'/)

  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  assert.equal(pkg.scripts['test:visual'], 'playwright test -c playwright.visual.config.ts')
  assert.match(readFileSync(join(dir, '.gitignore'), 'utf8'), /^\.visual\/$/m)

  // Idempotent.
  assert.deepEqual(init(dir, { log: () => {} }).created, [])
})

test('mounts the git directory of a worktree so git works in the container', () => {
  const main = project({ '.git/worktrees/wt/commondir': '../..\n', '.git/HEAD': 'ref: refs/heads/main' })
  const worktree = project({ 'package.json': {} })
  writeFileSync(join(worktree, '.git'), `gitdir: ${join(main, '.git/worktrees/wt')}\n`)

  assert.equal(externalGitDir(worktree), join(main, '.git'))
  assert.equal(externalGitDir(project({ '.git/HEAD': 'x' })), undefined)
  const args = dockerArgs({ root: worktree, version: '1.66.0', install: 'npm ci', pm: 'npm', playwrightArgs: [] })
  assert.ok(args.includes(`${join(main, '.git')}:${join(main, '.git')}:ro`))
})
