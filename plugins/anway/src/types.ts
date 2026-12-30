import type { Client, Job, Options as AnwayOptions, Worker as AnwayWorker } from '@anway/client'
import type { TaskContext } from '@tsugo/core/runtime/types'

/** The arguments of a job: of a function that makes it, or a list of types. */
type ArgsOf<T> = T extends (...input: never[]) => Job<infer Args> ? Args : T extends unknown[] ? T : never

/**
 * What a function in app/workers receives: the job, the settings, the deps of the app by name, and `http` for its actions.
 *
 * @example
 * // With the function of app/jobs that makes the job, so that the two sides always agree:
 * export default async function perform({ job, mailer }: Worker<typeof welcome>) {
 *   const [userId] = job.args
 * }
 *
 * // With the types of the arguments, for example for a topic:
 * export default async function perform({ job }: Worker<[{ id: string }]>) {}
 */
export type Worker<T = []> = TaskContext & {
  job: Job<ArgsOf<T>>

  /** It aborts when the worker cannot wait longer. Give it to fetch and to the database. */
  signal: AbortSignal
}

/**
 * `export const options` of a file in app/workers. A topic and a cron make their jobs with these values.
 * A job that the app pushes has its own queue and retry: new Anway.Job(event, args, { queue }).
 */
export type Options = Pick<AnwayOptions, 'queue' | 'retry' | 'reserveFor' | 'topics' | 'cron'> & {
  /** Without it, the path of the file gives the name: app/workers/email/welcome.ts gets "email.welcome". */
  event?: string
}

/** What config/anway.ts exports. The app makes the client and the workers, and tsugo only uses them. */
export type Config = {
  /** The dep of the app. tsugo sends the topics and the cron with it. */
  client: Pick<Client, 'info' | 'subscribe' | 'schedule'>

  /** The name of the app on the Anway server, for its cron. tsugo owns the cron entries of this tag. */
  tag?: string

  /** By name, for ./server workers heavy. The queues of a worker decide which jobs it runs. */
  workers: Record<string, Pick<AnwayWorker, 'on' | 'run'>>
}
