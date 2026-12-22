#!/usr/bin/env bun
import { parseArgs } from 'node:util'

import { TsugoError } from '#tsugo/errors'

const HELP = `Usage: tsugo <command>

  build     Make the site in out/
  start     Serve out/ on this computer (--port 3000)
  routes    Show the pages and their files
`

try {
  await main()
} catch (error) {
  if (error instanceof TsugoError) console.error(`\n✗ ${error.message}\n`)
  else console.error(error)

  process.exit(1)
}

async function main() {
  const { positionals, values } = readArguments()
  const root = process.cwd()

  switch (positionals[0]) {
    case 'build':
      return inProduction(async () => (await import('#tsugo/cli/build')).runBuild(root))

    case 'start':
      return (await import('#tsugo/cli/start')).runStart(root, values.port ?? process.env.PORT ?? '3000')

    case 'routes':
      return (await import('#tsugo/cli/routes')).runRoutes(root)

    case undefined:
      return console.log(HELP)

    default:
      throw new TsugoError(`There is no command "${positionals[0]}"\n\n${HELP}`)
  }
}

/** Bun chooses how it compiles JSX when it starts, so production needs a new process. */
async function inProduction(command: () => Promise<void>) {
  if (process.env.NODE_ENV === 'production') return command()

  const child = Bun.spawn([process.execPath, ...process.argv.slice(1)], {
    env: { ...process.env, NODE_ENV: 'production' },
    stdio: ['inherit', 'inherit', 'inherit'],
  })

  process.exitCode = await child.exited
}

function readArguments() {
  try {
    return parseArgs({ args: process.argv.slice(2), allowPositionals: true, options: { port: { type: 'string' } } })
  } catch (error) {
    throw new TsugoError(error instanceof Error ? error.message : String(error))
  }
}
