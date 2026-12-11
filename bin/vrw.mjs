#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { runInDocker } from '../src/docker.mjs'
import { init } from '../src/init.mjs'
import { serve } from '../src/serve.mjs'

const HELP = `vrw: visual regression testing for any web project

Usage:
  vrw init [--port 4173] [--force] [--skip-install]
      Add the config, a first test, both GitHub workflows and package scripts.

  vrw docker [playwright args...]
      Run the visual tests in the same pinned container CI uses (linux/amd64).
      vrw docker --update-snapshots=all   records baselines CI will reproduce.

  vrw serve [dir] [--port 4173] [--spa]
      Serve a built site in the foreground, for Playwright's webServer.

Docs: https://github.com/ryosua/visual-regression-workflow`

const [command, ...rest] = process.argv.slice(2)

const main = () => {
  switch (command) {
    case 'init': {
      const { values } = parseArgs({
        args: rest,
        options: {
          port: { type: 'string', default: '4173' },
          force: { type: 'boolean', default: false },
          'skip-install': { type: 'boolean', default: false },
        },
      })
      init(process.cwd(), {
        port: Number(values.port),
        force: values.force,
        install: !values['skip-install'],
      })
      return 0
    }
    case 'docker':
      return runInDocker(process.cwd(), rest[0] === '--' ? rest.slice(1) : rest)
    case 'serve': {
      const { values, positionals } = parseArgs({
        args: rest,
        allowPositionals: true,
        options: {
          port: { type: 'string', default: process.env.PORT ?? '4173' },
          host: { type: 'string', default: '127.0.0.1' },
          spa: { type: 'boolean', default: false },
        },
      })
      serve({ dir: positionals[0] ?? 'dist', port: Number(values.port), host: values.host, spa: values.spa })
      return undefined
    }
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP)
      return 0
    default:
      console.error(`Unknown command "${command}".\n\n${HELP}`)
      return 1
  }
}

try {
  const code = main()
  if (code !== undefined) process.exitCode = code
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
