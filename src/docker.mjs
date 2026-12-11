import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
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

  const enablePm = ['yarn', 'yarn-berry', 'pnpm'].includes(pm)
    ? '(command -v corepack >/dev/null || npm install --global --force corepack >/dev/null) && corepack enable && '
    : ''
  const quoted = playwrightArgs.map((arg) => `'${arg.replace(/'/g, `'\\''`)}'`).join(' ')
  const script = `${enablePm}${install} && npm run --silent test:visual -- ${quoted}`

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
