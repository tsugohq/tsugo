import { TsugoError } from '@tsugo/core/errors'
import type { PluginTasks, RunningTasks, Task } from '@tsugo/core/plugin'
import { valueOf } from '@tsugo/core/runtime/app'
import type { Initializer } from '@tsugo/core/runtime/types'

/** The functions of one folder, and the plugin that calls them. */
export type TaskGroup = { folder: string; tasks: Task[]; plugin: PluginTasks; config?: () => Promise<unknown> }

/** Starts the work of the groups. If one does not start, the others stop. */
export async function startTasks(groups: TaskGroup[], context: Initializer, only?: string, onError?: (error: unknown) => void): Promise<RunningTasks> {
  const running: RunningTasks[] = []

  const stop = async () => void (await Promise.all(running.map(one => one.stop())))

  for (const { folder, tasks, plugin, config } of groups) {
    try {
      running.push(await plugin.start({ tasks, context, only, onError, config: config && (() => valueOf(config, context)) }))
    } catch (cause) {
      await stop()

      throw new TsugoError(`app/${folder} did not start: ${cause instanceof Error ? cause.message : cause}`, { cause })
    }
  }

  return { about: running.map(({ about }) => about).join('\n'), done: Promise.all(running.map(({ done }) => done)).then(() => {}), stop }
}
