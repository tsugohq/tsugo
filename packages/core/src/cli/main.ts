import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { closeOnSignal, forwardSignals } from '@tsugo/core/adapters/signals'
import { withoutFiles } from '@tsugo/core/cli/environment'
import { TsugoError } from '@tsugo/core/errors'

const HELP = `Usage: tsugo <command>

  new       Make an app: tsugo new my-app
  dev       Work on the site, with reload (--port 3000)
  build     Make out/: files for a static site, or one executable (--target linux-x64)
  start     Run what the build made (--port 3000), also with a command: tsugo start all
  console   Use the deps of the app in a prompt
  test      Add Vitest to this app: tsugo test setup
  routes    Show the pages and actions, with their files and hooks

  --help, -h       Show this text
  --version, -v    Show the version of tsugo
`

const OPTIONS = {
  port: { type: 'string' },
  target: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const

type Mode = 'development' | 'production'

/** The command line. "script" is the file that starts it, for a second process. */
export async function main(args: string[], root: string, script: string): Promise<void> {
  const { positionals, values } = readArguments(args)

  if (values.help) return console.log(HELP)

  if (values.version) return console.log(await readVersion())

  const port = values.port ?? process.env.PORT ?? '3000'
  const [command, ...rest] = positionals

  /** Bun chooses how it compiles JSX, and reads the .env files, when it starts. So another mode needs a new process. */
  const inMode = async (mode: Mode, run: () => Promise<void>) => {
    if (process.env.NODE_ENV === mode) return run()

    const child = Bun.spawn([process.execPath, script, ...args], { cwd: root, env: { ...withoutFiles(process.env, root), NODE_ENV: mode }, stdio: ['inherit', 'inherit', 'inherit'] })

    forwardSignals(child)

    process.exitCode = await child.exited
  }

  switch (command) {
    case 'dev':
      return inMode('development', async () => {
        const { runDev } = await import('@tsugo/core/cli/dev')

        closeOnSignal(await runDev(root, port))
      })

    case 'console':
      return inMode('development', async () => {
        const { runConsole } = await import('@tsugo/core/cli/console')

        await runConsole(root)

        // A dep without "stop" could keep the process open.
        process.exit(0)
      })

    case 'build':
      return inMode('production', async () => (await import('@tsugo/core/cli/build')).runBuild(root, values.target))

    case 'start':
      return inMode('production', async () => (await import('@tsugo/core/cli/start')).runStart(root, port, rest))

    case 'routes':
      return (await import('@tsugo/core/cli/routes')).runRoutes(root)

    case undefined:
      return console.log(HELP)

    default:
      throw new TsugoError(`There is no command "${command}"\n\n${HELP}`)
  }
}

function readArguments(args: string[]) {
  try {
    return parseArgs({ args, allowPositionals: true, options: OPTIONS })
  } catch (error) {
    throw new TsugoError(error instanceof Error ? error.message : String(error))
  }
}

/** The release writes the version in this file. In the repository it is 0.0.0. */
async function readVersion(): Promise<string> {
  const { version } = await Bun.file(join(import.meta.dir, '../../package.json')).json()

  return version
}
