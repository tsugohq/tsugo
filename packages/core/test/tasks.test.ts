import { afterAll, afterEach, beforeEach, expect, spyOn, test } from 'bun:test'

import { createDev, type DevEvent } from '@tsugo/core/adapters/dev'
import { openServer, runServer, type ServerInput } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'
import { startTasks } from '@tsugo/core/runtime/tasks'
import type { TaskContext } from '@tsugo/core/runtime/types'

import { type Files, makeApp, page, removeApps, SECRET, TSCONFIG, writeFiles } from '@test/app'

afterAll(removeApps)

type Life = { log: string[]; end: (error?: Error) => void }

const life = globalThis as unknown as { tasks: Life }

const FILES: Files = {
  'tsconfig.json': TSCONFIG,

  'tsugo.config.ts': `
    import { join } from 'node:path'
    export default { name: 'My app', url: 'https://example.com', output: 'server', plugins: [{ name: 'jobs', tasks: { folder: 'workers', file: join(import.meta.dir, 'plugin.ts'), config: 'config/jobs.ts', exports: ['options'] } }] }`,

  'plugin.ts': `
    type App = { tasks: Array<{ name: string; file: string; module: { default: () => string; options?: object } }>; context: object; config?: () => Promise<unknown>; only?: string }
    const life = (globalThis as unknown as { tasks: { log: string[]; end: (error?: Error) => void } }).tasks
    export async function start({ tasks, context, config, only }: App) {
      life.log.push(['start', only, await config?.(), Object.keys(context).sort(), ...tasks.map(({ name, module }) => name + '=' + module.default())].join(' '))
      const { promise, resolve, reject } = Promise.withResolvers<void>()
      life.end = error => (error ? reject(error) : resolve())
      return { about: 'jobs of ' + tasks.length + ' files', done: promise, stop: async () => { life.log.push('stop'); resolve() } }
    }`,

  'config/jobs.ts': 'export default ({ db }: { db: string }) => "config:" + db',
  'app/deps/db.ts': 'export default { start: () => "db", stop: () => void (globalThis as unknown as { tasks: { log: string[] } }).tasks.log.push("stop db") }',
  'app/workers/email/welcome.ts': 'export const options = { a: 1 }\nexport default () => "hello"',
  'app/workers/live.tsx': 'export default () => typeof <p>a</p>',
  'app/workers/live.test.ts': 'throw new Error("a test is not a worker")',
  'app/views/index.tsx': page('home'),
}

const START = 'config:db db,http,settings email/welcome=hello live=object'

let lines: string[] = []
let exits: unknown[] = []
let mocks: Array<{ mockRestore: () => void }> = []

beforeEach(() => {
  life.tasks = { log: [], end: () => {} }
  lines = []
  exits = []

  mocks = [
    spyOn(console, 'log').mockImplementation((...values) => void lines.push(values.join(' '))),
    spyOn(console, 'error').mockImplementation((...values) => void lines.push(values.join(' '))),
    spyOn(process, 'exit').mockImplementation((code => void exits.push(code)) as typeof process.exit),
  ]

  Object.assign(process.env, { PORT: '0', HOST: 'localhost', SESSION_SECRET: SECRET })
})

afterEach(() => mocks.forEach(mock => mock.mockRestore()))

async function inputOf(files: Files = {}): Promise<ServerInput> {
  const { config, manifest, assets, entry } = await prepare(await makeApp({ ...FILES, ...files }))

  return { ...(await import(entry)), manifest, assets, config: JSON.parse(JSON.stringify(config)) }
}

const until = async (isTrue: () => boolean) => {
  for (let i = 0; i < 200 && !isTrue(); i++) await Bun.sleep(10)

  expect(isTrue()).toBe(true)
}

test('the program has the pages, the functions of the folder, or the two', async () => {
  const input = await inputOf()

  // The pages alone.
  await runServer(input)

  expect(life.tasks.log).toEqual([])
  expect(lines[0]).toStartWith('✓ http://localhost:')
  expect(lines[1]).toBe('! app/workers does not run here. The command "all" runs it together with the pages, and "workers" runs it alone.')

  process.emit('SIGTERM')

  await until(() => exits.length === 1)

  // The functions alone, without a port. Their end is the end of the program.
  life.tasks.log.length = lines.length = 0

  await runServer(input, ['workers', 'heavy'])

  expect(life.tasks.log).toEqual([`start heavy ${START}`])
  expect(lines).toEqual(['jobs of 2 files'])

  life.tasks.end()

  await until(() => exits.length === 2)

  expect(life.tasks.log.slice(1)).toEqual(['stop', 'stop db'])

  process.removeAllListeners('SIGTERM')
  process.removeAllListeners('SIGINT')

  // The two: the pages stay when the functions end.
  life.tasks.log.length = lines.length = 0

  await runServer(input, ['all'])

  const url = lines[0]!.slice(2)

  life.tasks.end()

  await Bun.sleep(20)

  expect(await (await fetch(url)).text()).toContain('home')
  expect(lines.slice(1, 2)).toEqual(['jobs of 2 files'])

  process.emit('SIGTERM')

  await until(() => exits.length === 3)

  expect(exits).toEqual([0, 0, 0])
  expect(life.tasks.log).toEqual([`start  ${START}`, 'stop', 'stop db'])
})

test('a wrong command, a wrong start and an error of the work end the program', async () => {
  const input = await inputOf()

  for (const args of [['worker'], ['all', 'heavy'], ['workers', 'a', 'b']]) await runServer(input, args)

  expect(exits).toEqual([1, 1, 1])
  expect(lines[0]).toBe('✗ There is no command "worker". Without a command, the program has the pages. The others are: all, workers')

  const wrong = await inputOf({ 'config/jobs.ts': 'export default () => { throw new Error("no address") }' })

  await runServer(wrong, ['all'])

  expect(lines.at(-1)).toBe('✗ app/workers did not start: no address')
  expect(life.tasks.log).toEqual(['stop db'])

  await runServer(input, ['workers'])

  life.tasks.end(new Error('wrong password'))

  await until(() => exits.length === 5)

  expect(lines.at(-1)).toContain('wrong password')

  process.emit('SIGTERM')

  await until(() => exits.length === 6)
})

test('without a command, only the pages run, and the functions of an app without files are nothing', async () => {
  const { url, tasks, close } = await openServer(await inputOf(), '/nothing', process.env)

  expect(url).toStartWith('http://localhost:')
  expect(tasks.about).toBe('')

  await tasks.done
  await close()

  expect(life.tasks.log).toEqual(['stop db'])
})

test('if one plugin does not start, the others stop', async () => {
  const stops: string[] = []
  const group = (folder: string, start: () => never | { about: string; done: Promise<void>; stop: () => Promise<void> }) => ({ folder, tasks: [], plugin: { start } })
  const good = group('a', () => ({ about: 'a', done: Promise.resolve(), stop: async () => void stops.push('a') }))

  const bad = group('b', () => {
    throw 'no'
  })

  await expect(startTasks([good, bad], {} as TaskContext)).rejects.toThrow('app/b did not start: no')

  expect(stops).toEqual(['a'])
})

test('dev runs them, starts them again after a change, and shows their errors', async () => {
  const root = await makeApp(FILES)
  const events: DevEvent[] = []
  const dev = await createDev(root, event => events.push(event))

  // Dev can see the new files of the test as a change, and then it starts one more time.
  await until(() => life.tasks.log.at(-1) === `start  ${START}`)

  await writeFiles(root, { 'app/workers/live.tsx': 'export default () => "new"' })
  await until(() => life.tasks.log.at(-1)!.endsWith('live=new'))

  expect(life.tasks.log.slice(-3, -1)).toEqual(['stop', 'stop db'])

  life.tasks.end(new Error('wrong password'))

  await until(() => events.some(({ error }) => String(error).includes('wrong password')))

  await writeFiles(root, { 'config/jobs.ts': 'export default () => { throw new Error("no address") }' })

  const get = async () => (await dev.fetch(new Request('http://localhost/'))).text()

  for (let i = 0; i < 200 && !(await get()).includes('no address'); i++) await Bun.sleep(10)

  expect(await get()).toContain('app/workers did not start: no address')

  await dev.close()
})

test('a mistake in the folder stops the build', async () => {
  const wrong: Array<[Files, string]> = [
    [{ 'app/workers/a.ts': 'export const run = 1' }, 'app/workers/a.ts exports "run". It can export only: default, options'],
    [{ 'app/workers/a.ts': 'export const options = {}' }, 'app/workers/a.ts must have a default function'],
    [{ 'app/workers/a.go': 'package workers' }, 'app/workers/a.go must be a .ts file'],
    [{ 'app/workers/[id].ts': 'export default () => 1' }, 'the path of the file is a name here'],
    [{ 'app/workers/index.ts': 'export default () => 1' }, 'the path of the file is a name here'],
    [{ 'app/workers/live/index.ts': 'export default () => 1' }, 'Two files have the address /live'],
    [{ 'tsugo.config.ts': FILES['tsugo.config.ts']!.replace("'server'", "'static'") }, 'app/workers'],
  ]

  for (const [files, text] of wrong) await expect(prepare(await makeApp({ ...FILES, ...files }))).rejects.toThrow(text)
})

test('two plugins cannot use the same folder', async () => {
  const plugin = (name: string, part: string) => `{ name: '${name}', ${part}: { folder: 'workers', file: '/plugin.ts' } }`
  const config = (...plugins: string[]) => `export default { name: 'My app', url: 'https://example.com', output: 'server', plugins: [${plugins.join(', ')}] }`

  const pairs = [
    [plugin('jobs', 'tasks'), plugin('mail', 'tasks')],
    [plugin('jobs', 'server'), plugin('mail', 'tasks')],
  ]

  for (const pair of pairs) {
    const root = await makeApp({ ...FILES, 'tsugo.config.ts': config(...pair) })

    await expect(prepare(root)).rejects.toThrow('The plugins "jobs" and "mail" both use app/workers. Keep one of them in tsugo.config.ts.')
  }
})
