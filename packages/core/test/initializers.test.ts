import { afterAll, beforeEach, expect, spyOn, test } from 'bun:test'

import { createServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'
import { createInitializers } from '@tsugo/core/runtime/initializers'
import type { Initializer } from '@tsugo/core/runtime/types'

import { buildStatic, type Files, makeApp, page, removeApps, SECRET, SERVER } from '@test/app'

afterAll(removeApps)

const log: string[] = ((globalThis as Record<string, unknown>).bootLog = [])

beforeEach(() => void (log.length = 0))

const FILES: Files = {
  'tsugo.config.ts': SERVER,
  'app/deps/db.ts': `export default { start: () => { bootLog.push('start dep'); return 'db' }, stop: () => { bootLog.push('stop dep') } }`,
  'app/views/index.tsx': page('home'),
}

async function start(files: Files) {
  const { config, manifest, assets, entry } = await prepare(await makeApp({ ...FILES, ...files }))
  const { modules } = await import(entry)

  expect(log).toEqual([])

  return createServer({ modules, manifest, assets, config }, '/nothing', { SESSION_SECRET: SECRET })
}

test('they start in order after the deps, and stop in the other order before them', async () => {
  const { leave, stop } = await start({
    'config/initializers/b/last.ts': `export default function last() { bootLog.push('start last'); return () => { throw new Error('no stop') } }`,
    'config/initializers/a.ts': `bootLog.push('read a')\nexport default async function a({ db, settings }) { await Bun.sleep(5); bootLog.push('start a ' + db + ' ' + typeof settings); return async () => { await Bun.sleep(5); bootLog.push('stop a') } }`,
    'config/initializers/a.test.ts': 'throw new Error("a test")',
    'config/initializers/none.ts': 'export default () => 1',
  })

  expect(log).toEqual(['start dep', 'read a', 'start a db object', 'start last'])

  const error = spyOn(console, 'error').mockImplementation(() => {})

  await leave()
  await stop()

  expect(error.mock.calls[0]![0]).toBe('config/initializers/b/last.ts did not stop')
  expect(log.slice(4)).toEqual(['stop a', 'stop dep'])

  error.mockRestore()
})

test('an error stops the start, and also what started before it', async () => {
  const files = {
    'config/initializers/1.ts': `export default () => () => { bootLog.push('stop 1') }`,
    'config/initializers/2.ts': `export default () => { throw new Error('no queue') }`,
    'config/initializers/3.ts': `export default () => { bootLog.push('start 3') }`,
  }

  await expect(start(files)).rejects.toThrow('config/initializers/2.ts did not start: no queue')

  expect(log).toEqual(['start dep', 'stop 1', 'stop dep'])
})

test('without a default function, or in Go, the error is clear', async () => {
  await expect(start({ 'config/initializers/a.ts': 'export const a = 1' })).rejects.toThrow('config/initializers/a.ts did not start: it must have a default function')

  log.length = 0

  await expect(start({ 'config/initializers/a.go': 'package a' })).rejects.toThrow('config/initializers/a.go must be a .ts file')
})

test('a static build runs them, and stops them at the end', async () => {
  await buildStatic(await makeApp({
    'app/views/index.tsx': `export const load = () => { bootLog.push('page') }\nexport default () => <p>home</p>`,
    'config/initializers/a.ts': `export default () => { bootLog.push('start'); return () => { bootLog.push('stop') } }`,
  }))

  expect(log).toEqual(['start', 'page', 'stop'])
})

test('a stop during a slow start waits for it, and starts no other', async () => {
  const file = (name: string) => ({
    file: name,

    load: async () => async () => {
      await Bun.sleep(10)

      log.push(`start ${name}`)

      return () => log.push(`stop ${name}`)
    },
  })

  const { start, stop } = createInitializers([file('a'), file('b')], { settings: {} } as Initializer)

  void start()

  await stop()

  expect(log).toEqual(['start a', 'stop a'])
})
