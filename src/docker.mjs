import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import {
  detectPackageManager,
  installCommand,
  installedPlaywrightVersion,
  pinnedPlaywrightVersion,
  playwrightImage,
} from './project.mjs'

const CONTAINER_ROOT = '/work'

/** Every `node_modules` the project installs into, outside of other `node_modules` folders. */
export const findNodeModules = (root, depth = 3) => {
  const found = []
  const walk = (dir, level) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === '.git' || entry.name === '.visual') continue
      const path = join(dir, entry.name)
      if (entry.name === 'node_modules') found.push(path)
      else if (level < depth) walk(path, level + 1)
    }
  }
  walk(root, 0)
  return found
}

/**
 * In a git worktree (or a submodule) `.git` is a file pointing at a git directory elsewhere on the
 * host, which does not exist in the container, so every git command there fails, including a
 * package manager fetching a git dependency. Returns the host directory to mount at the same path
 * so the pointer resolves.
 */
export const externalGitDir = (root) => {
  const dotGit = join(root, '.git')
  if (!existsSync(dotGit) || statSync(dotGit).isDirectory()) return undefined
  const pointer = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]?.trim()
  if (!pointer) return undefined
  const gitDir = isAbsolute(pointer) ? pointer : resolve(root, pointer)
  const commonFile = join(gitDir, 'commondir')
  const common = existsSync(commonFile) ? resolve(gitDir, readFileSync(commonFile, 'utf8').trim()) : gitDir
  return relative(root, common).startsWith('..') || isAbsolute(relative(root, common)) ? common : undefined
}

/**
 * Builds the `docker run` that reproduces CI: the image matching the pinned `@playwright/test`,
 * forced to linux/amd64 (the tag is multi-arch, and an Apple Silicon Mac would otherwise pick
 * arm64, where text shapes differently).
 *
 * The host's `node_modules` folders are shadowed by named volumes. Installing over them would
 * swap the host's native binaries for Linux ones, and the volumes make the second run fast.
 */
export const dockerArgs = ({ root, version, install, playwrightArgs, pm }) => {
  const id = createHash('sha1').update(root).digest('hex').slice(0, 10)
  const volumeName = (dir) =>
    `vrw-${id}-${relative(root, dir).replace(/[^a-zA-Z0-9]+/g, '-') || 'root'}`.toLowerCase()

  const modules = findNodeModules(root)
  if (!modules.includes(join(root, 'node_modules'))) modules.push(join(root, 'node_modules'))

  const volumes = modules.flatMap((dir) => [
    '-v',
    `${volumeName(dir)}:${CONTAINER_ROOT}/${relative(root, dir).split('\\').join('/')}`,
  ])

  const gitDir = externalGitDir(root)
  if (gitDir) volumes.push('-v', `${gitDir}:${gitDir}:ro`)

  const enablePm = ['yarn', 'yarn-berry', 'pnpm'].includes(pm)
    ? '(command -v corepack >/dev/null || npm install --global --force corepack >/dev/null) && corepack enable && '
    : ''
  const quoted = playwrightArgs.map((arg) => `'${arg.replace(/'/g, `'\\''`)}'`).join(' ')
  // Yarn 1's cached git clones fail `git fetch --tags` once a tag they hold has moved.
  const dropGitClones = 'rm -rf /root/.cache/yarn/v*/.tmp && '
  const script = `${dropGitClones}${enablePm}${install} && npm run --silent test:visual -- ${quoted}`

  return [
    'run',
    '--rm',
    '--init',
    '--ipc=host',
    '--platform',
    'linux/amd64',
    '-e',
    'CI=1',
    '-e',
    `npm_config_cache=${CONTAINER_ROOT}/node_modules/.cache/vrw-npm`,
    '-v',
    `${root}:${CONTAINER_ROOT}`,
    ...volumes,
    '-v',
    `vrw-${id}-pm-cache:/root/.cache`,
    '-w',
    CONTAINER_ROOT,
    playwrightImage(version),
    'bash',
    '-lc',
    script,
  ]
}

export const runInDocker = (cwd, playwrightArgs) => {
  const root = resolve(cwd)
  const { spec, version } = pinnedPlaywrightVersion(root)
  if (!version) {
    const installed = installedPlaywrightVersion(root)
    console.error(
      spec
        ? `@playwright/test is "${spec}" in package.json. Pin it to an exact version (installed: ${installed ?? 'unknown'}), since the container image is chosen from it.`
        : '@playwright/test is not in package.json. Run `npx vrw init` first.'
    )
    return 1
  }

  const args = dockerArgs({
    root,
    version,
    install: installCommand(root),
    pm: detectPackageManager(root),
    playwrightArgs,
  })
  console.log(`Running in ${playwrightImage(version)} (linux/amd64) for ${basename(root)}…`)
  const { status, error } = spawnSync('docker', args, { stdio: 'inherit' })
  if (error) {
    console.error(`Could not start docker: ${error.message}. Is Docker installed and running?`)
    return 1
  }
  return status ?? 1
}
