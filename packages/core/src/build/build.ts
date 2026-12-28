import { type StaticResult, writeStatic } from '@tsugo/core/adapters/static'
import { prepare } from '@tsugo/core/build/prepare'
import { writeServer } from '@tsugo/core/build/server'
import { readSettings } from '@tsugo/core/config/load'
import { startDeps } from '@tsugo/core/runtime/deps'

export type BuildResult = ({ output: 'static' } & StaticResult) | { output: 'server'; out: string; routes: number; guarded: string[] }

export async function build(root: string, target?: string): Promise<BuildResult> {
  const project = await prepare(root)

  if (project.config.output === 'server') return { output: 'server', ...(await writeServer(project, target)) }

  const settings = readSettings(project.config, process.env)
  const { values, stop } = await startDeps(project.routes.deps, settings)

  try {
    return { output: 'static', ...(await writeStatic(project, settings, values)) }
  } finally {
    await stop()
  }
}
