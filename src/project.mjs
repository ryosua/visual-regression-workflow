import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const readPackageJson = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))

/** @returns {'npm' | 'yarn' | 'yarn-berry' | 'pnpm' | 'bun'} */
export const detectPackageManager = (dir) => {
  const pkg = existsSync(join(dir, 'package.json')) ? readPackageJson(dir) : {}
  const declared = String(pkg.packageManager ?? '').split('@')[0]
  const has = (file) => existsSync(join(dir, file))

  if (declared === 'pnpm' || has('pnpm-lock.yaml')) return 'pnpm'
  if (declared === 'bun' || has('bun.lockb') || has('bun.lock')) return 'bun'
  if (declared === 'yarn' || has('yarn.lock')) {
    const version = String(pkg.packageManager ?? '').split('@')[1] ?? ''
    return has('.yarnrc.yml') || /^[2-9]/.test(version) ? 'yarn-berry' : 'yarn'
  }
  return 'npm'
}

/** A clean, lockfile-respecting install. The same commands the workflows run. */
export const installCommand = (dir) => {
  const custom = readPackageJson(dir).visualRegression?.install
  if (custom) return custom

  return {
    npm: 'npm ci',
    yarn: 'yarn install --frozen-lockfile',
    'yarn-berry': 'yarn install --immutable',
    pnpm: 'pnpm install --frozen-lockfile',
    bun: 'bun install --frozen-lockfile',
  }[detectPackageManager(dir)]
}

export const runScriptCommand = (pm, script) =>
  ({
    npm: `npm run ${script}`,
    yarn: `yarn ${script}`,
    'yarn-berry': `yarn ${script}`,
    pnpm: `pnpm run ${script}`,
    bun: `bun run ${script}`,
  })[pm]

export const addDevCommand = (pm, specs) =>
  ({
    npm: ['npm', ['install', '--save-dev', '--save-exact', ...specs]],
    yarn: ['yarn', ['add', '--dev', '--exact', ...specs]],
    'yarn-berry': ['yarn', ['add', '--dev', '--exact', ...specs]],
    pnpm: ['pnpm', ['add', '--save-dev', '--save-exact', ...specs]],
    bun: ['bun', ['add', '--dev', '--exact', ...specs]],
  })[pm]

const EXACT = /^\d+\.\d+\.\d+$/

/**
 * The `@playwright/test` version the project pins. The container image is chosen from it, so it
 * has to be exact: a range would let an install pick up a new browser and move every baseline.
 */
export const pinnedPlaywrightVersion = (dir) => {
  const pkg = readPackageJson(dir)
  const spec = pkg.devDependencies?.['@playwright/test'] ?? pkg.dependencies?.['@playwright/test']
  if (!spec) return { spec: undefined, version: undefined }
  return { spec, version: EXACT.test(spec) ? spec : undefined }
}

export const installedPlaywrightVersion = (dir) => {
  const file = join(dir, 'node_modules', '@playwright', 'test', 'package.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).version : undefined
}

export const playwrightImage = (version) => `mcr.microsoft.com/playwright:v${version}-noble`
