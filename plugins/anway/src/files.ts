import type { Job } from '@anway/client'

import { TsugoError } from '@tsugo/core/errors'
import type { Task } from '@tsugo/core/plugin'
import type { Options } from '@tsugo/plugins/anway/types'

/** One file of app/workers. */
export type EventFile = {
  event: string
  file: string
  options: Options
  perform: (ctx: Record<string, unknown> & { job: Job; signal: AbortSignal }) => unknown
}

const NAMES = ['event', 'queue', 'retry', 'reserveFor', 'topics', 'cron']

/** The event of each file, and its options. A mistake here would make jobs that nobody runs, so it stops the start. */
export function eventsOf(tasks: Task[]): EventFile[] {
  const events = tasks.map(({ name, file, module }): EventFile => {
    const options = optionsOf(file, module.options)

    return { event: options.event ?? name.replaceAll('/', '.'), file, options, perform: module.default as EventFile['perform'] }
  })

  for (const [i, { event, file }] of events.entries()) {
    const other = events.slice(0, i).find(one => one.event === event)

    if (other) throw new TsugoError(`Two files get the event "${event}". Keep one of them, or give one its own event:\n  ${other.file}\n  ${file}`)
  }

  return events
}

function optionsOf(file: string, value: unknown = {}): Options {
  if (typeof value !== 'object' || value === null) throw new TsugoError(`${file}: "options" must be an object, for example { queue: "mail", topics: ["order.paid"] }`)

  const options = value as Options
  const other = Object.keys(options).find(name => !NAMES.includes(name))

  if (other) throw new TsugoError(`${file}: "options" has no value "${other}". It can have: ${NAMES.join(', ')}. The other options of a job are for the code that pushes it.`)

  const useless = (['queue', 'retry', 'reserveFor'] as const).find(name => options[name] !== undefined)

  if (useless && !options.topics?.length && !cronOf(options).length) {
    throw new TsugoError(`${file}: "${useless}" is only for the jobs of "topics" and "cron", and this file has none. A job that the app pushes has its own: new Anway.Job(event, args, { ${useless} })`)
  }

  return options
}

export const cronOf = ({ cron = [] }: Options) => [cron].flat()

export const queueOf = ({ queue = 'default' }: Options) => queue
