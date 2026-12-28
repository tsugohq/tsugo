import { join } from 'node:path'

import { isMistake, Mistake } from '@tsugo/cli/mistake'
import { runNew } from '@tsugo/cli/new'
import { findOwnCommand } from '@tsugo/cli/own_command'
import { runTest } from '@tsugo/cli/test_setup'

const HELP = `Usage: tsugo new <name>

Makes an app. For its options: tsugo new --help

The other commands, such as "tsugo dev" and "tsugo build", work in the folder of an app.
`

/** Runs one command. "script" is the file that starts it, for a second process. */
export async function run(args: string[], cwd: string, script: string): Promise<void> {
  try {
    if (args[0] === 'new') return await runNew(args.slice(1), cwd)

    const own = findOwnCommand(cwd, script)

    // It reads the same arguments, and runs them.
    if (own) return void (await import(own))

    if (args[0] === 'test') return await runTest(args.slice(1), cwd)

    if (!hasCore()) return await runOutside(args, cwd)

    const { main } = await import('@tsugo/core/cli/main')

    await main(args, cwd, script)
  } catch (error) {
    console.error(isMistake(error) ? `\n✗ ${error.message}\n` : error)

    process.exit(1)
  }
}

/** "new" and "test setup" do not need the core. The other commands use the @tsugo/core of the app. */
function hasCore(): boolean {
  try {
    return Boolean(Bun.resolveSync('@tsugo/core/cli/main', import.meta.dir))
  } catch {
    return false
  }
}

/** With "npm i -g @tsugo/cli", the command also works in a folder that has no app. */
async function runOutside([command]: string[], cwd: string): Promise<void> {
  if (!command || ['help', '--help', '-h'].includes(command)) return console.log(HELP)

  if (['--version', '-v'].includes(command)) return console.log((await Bun.file(join(import.meta.dir, '../package.json')).json()).version)

  if (await isApp(cwd)) throw new Mistake('The packages of this app are not installed. Install them, for example with "pnpm install", and run the command again.')

  throw new Mistake('This folder has no tsugo app. To make one: tsugo new my-app')
}

async function isApp(cwd: string): Promise<boolean> {
  const file = Bun.file(join(cwd, 'package.json'))

  if (!(await file.exists())) return false

  const { dependencies, devDependencies } = await file.json()

  return '@tsugo/core' in { ...dependencies, ...devDependencies }
}
