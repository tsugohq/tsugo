import { afterEach, beforeEach, expect, type Mock, spyOn, test } from 'bun:test'

import type { Task, TasksStart } from '@tsugo/core/plugin'

import type { Run, Workers } from '@tsugo/plugins/workers'
import { start } from '@tsugo/plugins/workers/tasks'

let log: Mock<typeof console.error>

/** What goes to config/errors.ts of the app. */
let sent: unknown[] = []

beforeEach(() => {
  sent = []
  log = spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => log.mockRestore())

const task = (name: string, run: (ctx: Record<string, unknown>) => unknown = () => {}): Task => ({ name, file: `app/workers/${name}.ts`, module: { default: run } })

const context = { settings: { a: 'b' }, db: 'db' } as unknown as TasksStart['context']

const open = (tasks: Task[], workers: unknown, only?: string) => start({ tasks, context, config: async () => workers, only, onError: error => sent.push(error) })

/** A worker that keeps "run", and says when it stops. */
function fake() {
  const stops: string[] = []
  const runs: Record<string, Run> = {}

  const worker = (name: string): Workers[string] => run => {
    runs[name] = run

    return { stop: async () => void stops.push(name) }
  }

  return { stops, runs, worker }
}

test('the function receives the deps, the settings and each value by its name, and run gives what it returns', async () => {
  const { runs, worker } = fake()
  const perform = (ctx: Record<string, unknown>) => ctx
  const running = await open([task('email/welcome', perform), task('report')], { main: worker('main') })

  expect(running.about).toBe('✓ app/workers: email.welcome, report, on main')
  expect(await runs.main!<unknown>('email.welcome', { data: 1, job: 'j' })).toEqual({ settings: { a: 'b' }, db: 'db', data: 1, job: 'j' })
  expect(await runs.main!<unknown>('email.welcome')).toEqual({ settings: { a: 'b' }, db: 'db' })
  expect(sent).toEqual([])

  await running.stop()
  await running.done
})

test('an error goes to the log, to config/errors.ts and to the library', async () => {
  const { runs, worker } = fake()
  const refused = new Error('refused')

  await open([task('pay', () => { throw refused })], { main: worker('main') })

  await expect(runs.main!('pay')).rejects.toBe(refused)
  expect(log.mock.calls).toEqual([['pay', refused]])
  expect(sent).toEqual([refused])
})

test('a name without a file, and a value with the name of a dep, are errors', async () => {
  const { runs, worker } = fake()

  await open([task('pay')], { main: worker('main') })

  await expect(runs.main!('email.welcome')).rejects.toThrow('No file in app/workers gets "email.welcome". There are: pay')
  await expect(runs.main!('pay', { data: 1, db: 2 })).rejects.toThrow('config/workers.ts gives "db" to run()')
  expect(sent).toHaveLength(2)
})

test('the function gets the http of the app, and a value of the app with this name wins', async () => {
  const { runs, worker } = fake()
  const seen: unknown[] = []
  const http = { post: () => 'tsugo' }

  await start({ tasks: [task('pay', ({ http }) => seen.push(http))], context: { ...context, http } as never, config: async () => ({ main: worker('main') }) })

  await runs.main!('pay')
  await runs.main!('pay', { http: 'mine' })

  expect(seen).toEqual([http, 'mine'])
})

test('the command can ask for one worker', async () => {
  const { runs, worker } = fake()
  const workers = { fast: worker('fast'), heavy: worker('heavy') }
  const running = await open([task('pay')], workers, 'heavy')

  expect(Object.keys(runs)).toEqual(['heavy'])
  expect(running.about).toBe('✓ app/workers: pay, on heavy')

  await expect(open([], workers, 'slow')).rejects.toThrow('config/workers.ts has no worker "slow". It has: fast, heavy')
  await expect(open([], workers, 'toString')).rejects.toThrow('has no worker "toString"')
})

test('a config that is not correct shows an example', async () => {
  await expect(start({ tasks: [], context })).rejects.toThrow('There is no config/workers.ts. An example')
  await expect(open([], undefined)).rejects.toThrow('must give at least one worker')
  await expect(open([], { main: {} })).rejects.toThrow('"main" must be a function')
  await expect(open([], { main: () => {} })).rejects.toThrow('"main" must return { stop }')
})

test('if one does not start, the others stop', async () => {
  const { stops, worker } = fake()
  const broken = async () => { throw new Error('no server') }

  await expect(open([], { a: worker('a'), broken, b: worker('b') })).rejects.toThrow('no server')
  expect(stops).toEqual(['a', 'b'])
})

test('stop closes all of them, also if one fails', async () => {
  const { stops, worker } = fake()

  const running = await open([], {
    broken: () => ({ stop: () => { throw new Error('it does not close') } }),
    a: worker('a'),
  })

  await expect(running.stop()).rejects.toThrow('it does not close')
  await running.done

  expect(stops).toEqual(['a'])
})

test('the error of a loop is the end of the work, also if the loop ends before the others start', async () => {
  const { worker } = fake()

  const running = await open([], {
    loop: () => ({ stop: () => {}, done: Promise.reject(new Error('the loop ended')) }),

    slow: async run => {
      await Bun.sleep(20)

      return worker('slow')(run)
    },
  } satisfies Workers)

  await expect(running.done).rejects.toThrow('the loop ended')
})
