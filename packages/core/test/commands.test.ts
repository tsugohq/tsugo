import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'

import { openServer, runServer, type ServerInput } from '@tsugo/core/adapters/server'
import { closeOnSignal, forwardSignals } from '@tsugo/core/adapters/signals'
import { build } from '@tsugo/core/build/build'
import { prepare } from '@tsugo/core/build/prepare'
import { runBuild } from '@tsugo/core/cli/build'
import { runConsole } from '@tsugo/core/cli/console'
import { print, runDev } from '@tsugo/core/cli/dev'
import { main } from '@tsugo/core/cli/main'
import { runStart } from '@tsugo/core/cli/start'
import { TsugoError } from '@tsugo/core/errors'
import { defineConfig, env } from '@tsugo/core/index'

import { type Files, makeApp, page, removeApps, SECRET, SERVER, TSCONFIG, writeFiles } from '@test/app'
import { local } from '@test/local'

/** The commands run in this process, so that the coverage tool sees them. cli.test.ts uses real processes. */
const script = join(import.meta.dir, '../../cli/bin/tsugo.mjs')
const environment = { ...process.env }
const signals = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const

let lines: string[]
let exits: Array<number | undefined>
let restore: Array<{ mockRestore: () => void }>

beforeEach(() => {
  lines = []
  exits = []

  const keep = (...values: unknown[]) => void lines.push(values.join(' '))

  restore = [
    spyOn(console, 'log').mockImplementation(keep),
    spyOn(console, 'error').mockImplementation(keep),
    spyOn(console, 'warn').mockImplementation(keep),
    spyOn(process, 'exit').mockImplementation(((code?: number) => void exits.push(code)) as never),
  ]
})

afterEach(() => {
  for (const item of restore) item.mockRestore()

  for (const signal of signals) process.removeAllListeners(signal)

  for (const name of Object.keys(process.env)) if (!(name in environment)) delete process.env[name]

  Object.assign(process.env, environment)

  process.exitCode = 0
})

afterAll(removeApps)

const urlIn = () => /http\S+/.exec(lines.join('\n'))![0]

const home: Files = { 'app/views/index.tsx': page('home') }

/** Sends the signal only to our listeners, and waits for the end of the program. */
async function stop(signal: (typeof signals)[number] = 'SIGTERM') {
  process.emit(signal)

  for (let i = 0; i < 200 && !exits.length; i++) await Bun.sleep(5)

  return exits
}

test('the help, and a command that does not exist', async () => {
  await main([], '/', script)

  expect(lines.join()).toContain('Usage: tsugo <command>')
  await expect(main(['biuld'], '/', script)).rejects.toThrow('There is no command "biuld"')
  await expect(main(['dev', '--what'], '/', script)).rejects.toThrow(TsugoError)
})

test('--help shows the commands, also after a command, and --version shows the version', async () => {
  const lines: string[] = []
  const log = spyOn(console, 'log').mockImplementation(line => void lines.push(line))

  for (const args of [['--help'], ['build', '-h'], ['--version'], ['-v']]) await main(args, '/', '')

  log.mockRestore()

  expect(lines[0]).toContain('Usage: tsugo <command>')
  expect(lines[1]).toBe(lines[0]!)
  expect(lines.slice(2)).toEqual(['0.0.0', '0.0.0'])
})

test('routes shows the methods, the files and the hooks', async () => {
  const root = await makeApp({
    ...home,
    'tsugo.config.ts': SERVER,
    'app/views/_404.tsx': page('none'),
    'app/hooks/orders.ts': 'export const before = []',
    'app/actions/orders.ts': 'export default () => 1',
    'app/actions/again.ts': 'export default () => 1',
    'config/routes.ts': 'import { routes } from "@tsugo/core"\nexport default routes(({ get, post }) => { get("/orders", "orders"); post("/orders", "orders") })',
  })

  await main(['routes'], root, script)

  expect(lines).toEqual([
    'GET   /        app/views/index.tsx',
    'GET   /again   app/actions/again.ts',
    'GET   /orders  app/actions/orders.ts  hooks/orders',
    'POST  /orders  app/actions/orders.ts  hooks/orders',
    'GET   404      app/views/_404.tsx',
  ])
})

local('dev answers, shows each change, and stops', async () => {
  const root = await makeApp(home)

  process.env.NODE_ENV = 'development'

  await main(['dev', '--port', '0'], root, script)

  const url = urlIn()

  expect(await (await fetch(url)).text()).toContain('home')

  await writeFiles(root, { 'app/views/index.tsx': page('changed') })

  let html = ''

  for (let i = 0; i < 300 && !html.includes('changed'); i++) {
    await Bun.sleep(10)

    html = await (await fetch(url)).text()
  }

  expect(html).toContain('changed')

  // Just after the start, macOS sometimes gives only the name of the folder.
  expect(lines.join('\n')).toContain('↻ app')
  expect(await stop('SIGINT')).toEqual([0])
  await expect(fetch(url)).rejects.toThrow()
})

test('dev prints a mistake without a stack, and an unknown error with it', async () => {
  print({ ms: 1, error: new TsugoError('a mistake') })
  print({ ms: 1, error: new Error('unknown') })
  print({ ms: 1 })
  print({ ms: 0, hint: 'a hint' })

  expect(lines).toEqual(['\n✗ a mistake\n', 'Error: unknown', '! a hint'])
})

test('dev and start refuse a wrong port', async () => {
  for (const run of [runDev, runStart]) await expect(run('/', 'x')).rejects.toThrow('not a valid port')
})

test('build shows the pages, the redirects and the routes of a server', async () => {
  const root = await makeApp({ ...home, 'app/views/old.tsx': 'import { redirect } from "@tsugo/core"\nexport const load = () => redirect("/")\nexport default () => null' })

  await runBuild(root)

  expect(lines).toEqual(['  /', '  /old → / 302', expect.stringMatching(/^\n✓ 1 pages in out\/ \(\d+ ms\)$/)])

  lines.length = 0

  await runBuild(await makeApp({ ...home, 'tsugo.config.ts': SERVER, 'tsconfig.json': TSCONFIG, 'public/a.txt': 'a' }))

  expect(lines).toEqual([expect.stringMatching(/^✓ 1 routes in out\/server/)])
}, 30000)

local('a command in another mode runs in a new process', async () => {
  const root = await makeApp(home)

  process.env.NODE_ENV = 'test'

  // It shares the terminal, so this test looks only at the result.
  await main(['build'], root, script)

  expect(process.exitCode).toBe(0)
  expect(await Bun.file(join(root, 'out/index.html')).text()).toContain('home')
}, 20000)

local('start serves a static build, and runs an executable', async () => {
  process.env.NODE_ENV = 'production'

  const root = await makeApp(home)

  await build(root)
  await main(['start', '--port', '0'], root, script)

  expect(await (await fetch(urlIn())).text()).toContain('home')
  expect(await stop()).toEqual([0])

  const server = await makeApp({ 'out/server': '#!/bin/sh\necho "$PORT" > "$(dirname "$0")/port"\nexit 3\n' })

  await Bun.$`chmod +x ${server}/out/server`
  await main(['start', '--port', '4567'], server, script)

  expect(process.exitCode).toBe(3)
  expect(await Bun.file(join(server, 'out/port')).text()).toBe('4567\n')
})

local('the console runs code, reads the app again and shows a mistake', async () => {
  const dep = (size: number) => `export default { start: () => ({ size: ${size} }), stop: () => { globalThis.stops = (globalThis.stops ?? 0) + 1 } }`
  const root = await makeApp({ ...home, 'app/deps/store.ts': dep(41) })
  const input = new PassThrough()
  const output = new PassThrough()

  let text = ''

  output.on('data', data => (text += data))

  const say = async (line: string, answer: string) => {
    input.write(`${line}\n`)

    for (let i = 0; i < 300 && !text.includes(answer); i++) await Bun.sleep(10)

    expect(text).toContain(answer)

    text = ''
  }

  const end = runConsole(root, { input, output })

  await say('', 'You have: settings, store')
  await say('store.size + 1', '42')
  await writeFiles(root, { 'app/deps/store.ts': dep(50) })
  await say('.reload', 'You have: settings, store')
  await say('store.size + 1', '51')
  await writeFiles(root, { 'app/deps/store.ts': 'export default 1' })
  await say('.reload', '✗ app/deps/store.ts must have a default export')

  input.write('.exit\n')

  await end

  expect((globalThis as Record<string, unknown>).stops).toBe(2)
})

async function inputOf(files: Files): Promise<ServerInput> {
  const { config, manifest, assets, entry } = await prepare(await makeApp({ 'tsugo.config.ts': SERVER, ...files }))

  return { ...(await import(entry)), manifest, assets, config }
}

local('the server opens a port, writes a log without the query, and stops', async () => {
  const input = await inputOf(home)
  const { url, close } = await openServer(input, '/nothing', { PORT: '0', HOST: 'localhost', SESSION_SECRET: SECRET })

  expect(await (await fetch(`${url}?token=hidden`)).text()).toContain('home')
  expect(lines).toEqual([expect.stringMatching(/^GET \/ 200 \d+ms id=[\da-f-]{36}$/)])

  await close()

  await expect(fetch(url)).rejects.toThrow()

  Object.assign(process.env, { PORT: '0', HOST: 'localhost', SESSION_SECRET: SECRET })

  await runServer(input)

  expect((await fetch(urlIn())).status).toBe(200)
  expect(await stop()).toEqual([0])
})

local('the console command ends the process', async () => {
  const root = await makeApp({ ...home, 'app/deps/store.ts': 'export default { start: () => 1 }' })
  const input = new PassThrough()
  const real = Object.getOwnPropertyDescriptor(process, 'stdin')!

  Object.defineProperty(process, 'stdin', { value: input, configurable: true })

  const write = spyOn(process.stdout, 'write').mockImplementation(() => true)

  process.env.NODE_ENV = 'development'
  input.end('.exit\n')

  await main(['console'], root, script)

  Object.defineProperty(process, 'stdin', real)
  write.mockRestore()

  expect(exits).toEqual([0])
})

local('the server does not start with a mistake', async () => {
  await runServer(await inputOf(home))
  await runServer({} as ServerInput)

  expect(exits).toEqual([1, 1])
  expect(lines[0]).toStartWith('✗ SESSION_SECRET has no value')
  expect(lines[1]).toContain('TypeError')
})

local('signals: a child receives them, and a program that does not close is stopped', async () => {
  const kill = mock()
  const timer = spyOn(globalThis, 'setTimeout')

  forwardSignals({ kill })
  process.emit('SIGHUP')

  expect(kill).toHaveBeenCalledWith('SIGHUP')

  closeOnSignal(() => new Promise(() => {}))
  process.emit('SIGTERM')

  const [late, time] = timer.mock.calls.at(-1)! as [() => void, number]

  late()

  expect([time, exits]).toEqual([10_000, [1]])

  clearTimeout(timer.mock.results.at(-1)!.value as Timer)
  timer.mockRestore()
})

test('the functions of the config give their values', () => {
  const config = { name: 'a', url: 'https://a.com', settings: { key: env('KEY') } }

  expect(defineConfig(config)).toBe(config)
  expect(config.settings.key).toEqual({ env: 'KEY' })
})
