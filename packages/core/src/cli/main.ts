import { parseArgs } from 'node:util'

import { TsugoError } from '@tsugo/core/errors'

const HELP = `Usage: tsugo <command>

  dev       Work on the site, with reload (--port 3000)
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
  const port = values.port ?? process.env.PORT ?? '3000'

  switch (positionals[0]) {
    case 'dev':
      return withMode('development', async () => (await import('@tsugo/core/cli/dev')).runDev(root, port))

    case 'build':
      return withMode('production', async () => (await import('@tsugo/core/cli/build')).runBuild(root))

    case 'start':
      return (await import('@tsugo/core/cli/start')).runStart(root, port)

    case 'routes':
      return (await import('@tsugo/core/cli/routes')).runRoutes(root)

    case undefined:
      return console.log(HELP)

    default:
      throw new TsugoError(`There is no command "${positionals[0]}"\n\n${HELP}`)
  }
}

/** Bun chooses how it compiles JSX when it starts, so another mode needs a new process. */
async function withMode(mode: 'development' | 'production', command: () => Promise<void>) {
  if (process.env.NODE_ENV === mode) return command()

  const child = Bun.spawn([process.execPath, ...process.argv.slice(1)], {
    env: { ...process.env, NODE_ENV: mode },
    stdio: ['inherit', 'inherit', 'inherit'],
  })

  // A stop signal goes to the parent only, so the parent sends it on.
  for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT'] as const) process.on(signal, () => child.kill(signal))

  process.exitCode = await child.exited
}

function readArguments() {
  try {
    return parseArgs({ args: process.argv.slice(2), allowPositionals: true, options: { port: { type: 'string' } } })
  } catch (error) {
    throw new TsugoError(error instanceof Error ? error.message : String(error))
  }
}
