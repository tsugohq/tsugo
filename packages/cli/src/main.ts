import { isMistake, Mistake } from '@tsugo/cli/mistake'
import { runNew } from '@tsugo/cli/new'
import { runTest } from '@tsugo/cli/test_setup'

/** Runs one command. "script" is the file that starts it, for a second process. */
export async function run(args: string[], cwd: string, script: string): Promise<void> {
  try {
    if (args[0] === 'new') return await runNew(args.slice(1), cwd)

    if (args[0] === 'test') return await runTest(args.slice(1), cwd)

    const { main } = await loadCore()

    await main(args, cwd, script)
  } catch (error) {
    console.error(isMistake(error) ? `\n✗ ${error.message}\n` : error)

    process.exit(1)
  }
}

/** "new" and "test setup" do not need the core. The other commands use the @tsugo/core of the app. */
async function loadCore() {
  try {
    Bun.resolveSync('@tsugo/core/cli/main', import.meta.dir)
  } catch {
    throw new Mistake('This folder has no @tsugo/core. To make an app: tsugo new my-app')
  }

  return import('@tsugo/core/cli/main')
}
