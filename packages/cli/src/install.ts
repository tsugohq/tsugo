import type { Env } from '@tsugo/cli/manager'
import { Mistake } from '@tsugo/cli/mistake'

/** Runs a command that brings packages, and shows its text. */
export async function install(command: string, cwd: string, env: Env) {
  console.log(`\n$ ${command}`)

  const child = Bun.spawn(command.split(' '), { cwd, env, stdio: ['inherit', 'inherit', 'inherit'] })

  if (await child.exited) throw new Mistake(`"${command}" failed. The files of the app are complete: correct the problem, and run it again in ${cwd}`)
}
