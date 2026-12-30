import { afterEach, expect, spyOn, test } from 'bun:test'

import type { Task, TasksStart } from '@tsugo/core/plugin'

import { TIMES } from '@tsugo/plugins/anway/declare'
import { start } from '@tsugo/plugins/anway/tasks'

const real = { ...TIMES }

afterEach(() => void Object.assign(TIMES, real))

type Handler = (job: object, context: { signal: AbortSignal }) => Promise<unknown>

/** The two parts of the client that tsugo uses, with the same names and the same end. */
function fake({ failures = [] as Error[] } = {}) {
  const calls: unknown[] = []
  const say = (...call: unknown[]) => void calls.push(call)

  const client = {
    async info() {
      const failure = failures.shift()

      if (failure) throw failure

      say('info')
    },

    subscribe: async (subscription: object) => say('subscribe', subscription),
    schedule: async (tag: string, entries: object[]) => say('schedule', tag, entries),
  }

  const worker = (end?: Error | 'ends') => {
    const handlers = new Map<string, Handler>()

    return {
      handlers,
      options: [] as unknown[],

      on(event: string, handler: Handler, ...options: unknown[]) {
        handlers.set(event, handler)
        this.options.push(...options)
      },

      async run({ signal, handleSignals }: { signal: AbortSignal; handleSignals: boolean }) {
        say('run', [...handlers.keys()], handleSignals)

        if (end instanceof Error) throw end

        if (!end) await new Promise(resolve => signal.addEventListener('abort', resolve))

        say('end')
      },
    }
  }

  return { calls, client, worker }
}

const task = (name: string, options?: object, run: (ctx: Record<string, unknown>) => unknown = () => {}): Task => ({ name, file: `app/workers/${name}.ts`, module: { default: run, ...(options ? { options } : {}) } })

/** What goes to config/errors.ts of the app. */
const sent: unknown[] = []

const run = (tasks: Task[], config: unknown, only?: string) => start({ tasks, context: { settings: { a: 'b' }, db: 'db' } as unknown as TasksStart['context'], config: async () => config, only, onError: error => sent.push(error) })

test('the topics and the cron go out one time, before the workers run, and all the workers know all the events', async () => {
  const { calls, client, worker } = fake()
  const [fast, heavy] = [worker(), worker()]

  const tasks = [
    task('email/welcome'),
    task('stock/reserve', { queue: 'stock', topics: ['order.paid', 'order.free'], retry: 10 }),
    task('sweep', { event: 'billing.sweep', cron: ['0 1 * * *', '0 2 * * *'], queue: 'billing', reserveFor: 60 }),
    task('clean', { cron: '0 4 * * *' }),
  ]

  const { about, done, stop } = await run(tasks, { client, tag: 'shop', workers: { fast, heavy } })

  await Bun.sleep(5)

  const events = ['email.welcome', 'stock.reserve', 'billing.sweep', 'clean']
  const job = { event: 'billing.sweep', queue: 'billing', retry: undefined, reserveFor: 60 }

  expect(about).toBe('✓ app/workers: email.welcome, stock.reserve, billing.sweep, clean, on fast, heavy')

  expect(calls).toEqual([
    ['info'],
    ['subscribe', { topic: 'order.paid', queue: 'stock', event: 'stock.reserve', retry: 10, reserveFor: undefined }],
    ['subscribe', { topic: 'order.free', queue: 'stock', event: 'stock.reserve', retry: 10, reserveFor: undefined }],
    ['schedule', 'shop', [{ schedule: '0 1 * * *', job }, { schedule: '0 2 * * *', job }, { schedule: '0 4 * * *', job: { event: 'clean', queue: 'default', retry: undefined, reserveFor: undefined } }]],
    ['run', events, false],
    ['run', events, false],
  ])

  // An option in "on" would add its queue to each worker.
  expect([...fast.options, ...heavy.options]).toEqual([])

  await stop()
  await done

  expect(calls.slice(-2)).toEqual([['end'], ['end']])
})

test('the function gets the job, the signal, the settings and the deps, and its error goes to the log and to Anway', async () => {
  const { client, worker } = fake()
  const main = worker()
  const seen: unknown[] = []
  const log = spyOn(console, 'error').mockImplementation(() => {})

  const tasks = [
    task('ok', undefined, ctx => seen.push(ctx)),
    task('wrong', undefined, () => {
      throw new Error('no mail')
    }),
  ]

  const { stop } = await run(tasks, { client, workers: { main } })
  const { signal } = new AbortController()

  await main.handlers.get('ok')!({ jid: '1' }, { signal })

  expect(seen).toEqual([{ job: { jid: '1' }, signal, settings: { a: 'b' }, db: 'db' }])

  await expect(main.handlers.get('wrong')!({ jid: '2' }, { signal })).rejects.toThrow('no mail')

  expect(log).toHaveBeenCalledWith('wrong 2', expect.any(Error))
  expect(sent).toEqual([new Error('no mail')])

  log.mockRestore()

  await stop()
})

test('one worker of the command still sends the cron of all the files, and a tag without files removes the old entries', async () => {
  const { calls, client, worker } = fake()
  const [fast, heavy] = [worker(), worker()]
  const first = await run([task('sweep', { cron: '0 1 * * *' })], { client, tag: 'shop', workers: { fast, heavy } }, 'heavy')

  await Bun.sleep(5)

  expect([fast.handlers.size, heavy.handlers.size]).toEqual([0, 1])
  expect(calls.map(call => (call as unknown[])[0])).toEqual(['info', 'schedule', 'run'])
  expect(first.about).toEndWith('on heavy')

  await first.stop()

  const second = await run([task('a')], { client, tag: 'shop', workers: { main: worker() } })

  await Bun.sleep(5)

  expect(calls).toContainEqual(['schedule', 'shop', []])

  await second.stop()
})

test('without a server it waits, tells the person, and can stop', async () => {
  const lost = Object.assign(new Error('connect ECONNREFUSED'), { name: 'ConnectionError' })
  const { calls, client, worker } = fake({ failures: [lost, lost] })
  const warn = spyOn(console, 'warn').mockImplementation(() => {})

  Object.assign(TIMES, { hint: 5, again: 10 })

  const { stop } = await run([task('a')], { client, workers: { main: worker() } })

  await Bun.sleep(60)

  expect(calls).toEqual([['info'], ['run', ['a'], false]])
  expect(warn.mock.calls).toEqual([[expect.stringContaining('waits for the Anway server')]])

  await stop()

  // A call that never ends, for example behind a firewall.
  const silent = { ...client, info: () => new Promise<void>(() => {}) }
  const other = await run([task('a')], { client: silent, workers: { main: worker() } })

  await other.stop()
  await other.done

  // The dep closes its client at the same time.
  const closing = await run([task('a')], { client: { ...client, info: () => Bun.sleep(5).then(() => Promise.reject(new Error('client is closed'))) }, workers: { main: worker() } })

  await closing.stop()
  await Bun.sleep(10)

  expect(calls).toHaveLength(3)

  warn.mockRestore()
})

test('an answer that says no ends the work, and also the other workers', async () => {
  const bad = fake({ failures: [new Error('ERR bad schedule')] })
  const first = await run([task('a')], { client: bad.client, workers: { main: bad.worker() } })

  await expect(first.done).rejects.toThrow('bad schedule')

  await first.stop()

  const { calls, client, worker } = fake()
  const second = await run([task('a')], { client, workers: { one: worker(new Error('wrong password')), two: worker() } })

  await expect(second.done).rejects.toThrow('wrong password')
  await Bun.sleep(5)

  expect(calls.at(-1)).toEqual(['end'])

  // The server can ask a worker to end.
  const third = await run([task('a')], { client, workers: { main: worker('ends') } })

  await third.done
})

test('a mistake stops the start, and the text tells what to do', async () => {
  const { client, worker } = fake()
  const config = { client, tag: 'shop', workers: { main: worker() } }

  const wrong: Array<[Task[], unknown, string, string?]> = [
    [[task('email/welcome'), task('other', { event: 'email.welcome' })], config, 'Two files get the event "email.welcome"'],
    [[task('a', { uniqueFor: 60 })], config, 'app/workers/a.ts: "options" has no value "uniqueFor"'],
    [[task('a', { queue: 'mail' })], config, '"queue" is only for the jobs of "topics" and "cron"'],
    [[task('a', { retry: 1, topics: [] })], config, 'new Anway.Job(event, args, { retry })'],
    [[{ ...task('a'), module: { default: () => {}, options: 1 } }], config, '"options" must be an object'],
    [[task('a', { cron: '0 1 * * *' })], { ...config, tag: undefined }, 'app/workers/a.ts has a cron, so config/anway.ts must give a "tag"'],
    [[task('a')], undefined, 'must give the "client"'],
    [[task('a')], { client }, 'at least one of the "workers"'],
    [[task('a')], { client, workers: { main: {} } }, '"main" must be a new Anway.Worker()'],
    [[task('a')], config, 'has no worker "slow". It has: main', 'slow'],
  ]

  for (const [tasks, value, text, only] of wrong) await expect(run(tasks, value, only)).rejects.toThrow(text)

  await expect(start({ tasks: [], context: {} as TasksStart['context'] })).rejects.toThrow('There is no config/anway.ts')
})
