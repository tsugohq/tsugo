import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'
import { dirname, join } from 'node:path'

import { createVisitor, findApp } from '@tsugo/core/testing/app/visitor'
import { vitest as plugin } from '@tsugo/core/testing/vitest/config'
import { useTestValues } from '@tsugo/core/testing/vitest/environment'
import setup from '@tsugo/core/testing/vitest/global_setup'

import { makeApp, removeApps, SERVER } from '@test/testing/app'

const COMMAND = join(dirname(Bun.resolveSync('vitest/package.json', import.meta.dir)), 'vitest.mjs')

const CONFIG = `import { vitest } from '@tsugo/core/testing'
import { defineConfig } from 'vitest/config'

export default defineConfig({ plugins: [vitest()] })
`

const TESTS = {
  'vitest.config.ts': CONFIG,
  '.env.test': 'WHO=tests',
  '.env.development': 'WHO=development\nONLY_DEV=yes',

  'test/orders.test.ts': `import { tsugo } from '@tsugo/core/testing'
import { expect, test } from 'vitest'

const app = await tsugo()

test('a page', async () => {
  expect(await (await app.get('/')).text()).toContain('Orders')
})

test('an action in Go', async () => {
  expect(await app.http.post('/total', { body: { items: [1, 2] } })).toMatchObject({ data: { total: 3 } })
})

test('a WebSocket', async () => {
  const echo = await app.socket('/echo')

  echo.send('hi')

  expect(await echo.next()).toBe('hi')

  await echo.close()
})

test('the values of .env.test', () => {
  expect(process.env.WHO).toBe('tests')
  expect(process.env.ONLY_DEV).toBeUndefined()
})
`,

  'test/mock.test.ts': `import me from '@/actions/me'
import { expect, test, vi } from 'vitest'

vi.mock('@/actions/me', () => ({ default: () => 'mock' }))

test('vi.mock', () => expect(me()).toBe('mock'))
`,
}

const env = { ...process.env, NODE_ENV: undefined, AI_AGENT: undefined }

const start = (root: string) => Bun.spawn([process.execPath, '--bun', COMMAND, 'run'], { cwd: root, env, stdout: 'pipe', stderr: 'pipe' })

/** What Vite does with the plugin, in this version. */
function configWith<Test>(viteVersion?: string) {
  const { config } = plugin() as unknown as { config: (this: object, user: object) => { test: Test } }

  return (user: object) => config.call({ meta: viteVersion && { viteVersion } }, user)
}

let root = ''

beforeAll(async () => {
  root = await makeApp({ ...SERVER, ...TESTS })
})

afterAll(removeApps)

test('Vitest runs the actions, the pages and a mock of an app', async () => {
  const child = start(root)
  const text = Bun.stripANSI((await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])).join('\n'))

  expect(text).toContain('Tests  5 passed (5)')
  expect(await child.exited).toBe(0)

  // The app stopped, and its deps too.
  expect(await Bun.file(join(root, 'stopped.txt')).text()).toBe('yes')
})

test('the plugin keeps the folders of the user, and escapes the folder of the app', async () => {
  const place = join(root, 'shop (new)')

  await Bun.write(join(place, 'package.json'), '{}')

  const config = configWith<{ include: string[]; forceRerunTriggers: string[] }>('8.0.0')

  expect(config({ test: { include: ['spec/**'] } }).test.include).toEqual([])
  expect(config({}).test.include).toEqual(['test/**/*.test.{ts,tsx}'])
  expect(config({ root: place }).test.forceRerunTriggers).toContain(`${root}/shop \\(new\\)/app/**`)
})

test('an older Vite gets a warning that says what to install, and the tests still run', () => {
  const warn = spyOn(console, 'warn').mockImplementation(() => {})

  for (const version of ['7.3.8', undefined, '8.0.0', '10.0.0']) expect(configWith<object>(version)({}).test).toBeDefined()

  const lines = warn.mock.calls.map(String)

  warn.mockRestore()

  expect(lines).toEqual([expect.stringContaining('this app uses 7.3.8.'), expect.stringContaining('this app uses an older one.')])
  expect(lines[0]).toContain('"vite": "^8.0.0"')
})

test('a slow computer has time to start the app, and the limits of the user win', () => {
  const config = configWith<object>('8.0.0')

  expect(config({}).test).toMatchObject({ testTimeout: 60_000, hookTimeout: 60_000 })
  expect(config({ test: { testTimeout: 1000, hookTimeout: 2000 } }).test).toMatchObject({ testTimeout: 1000, hookTimeout: 2000 })
})

test('the values of the tests replace the ones of development', async () => {
  const other = await makeApp({ '.env.development': 'TSUGO_A=dev\nTSUGO_B=dev', '.env.test': 'TSUGO_A=test' })

  Object.assign(process.env, { TSUGO_A: 'dev', TSUGO_B: 'dev', TSUGO_C: 'shell' })
  useTestValues(other)

  const { TSUGO_A, TSUGO_B, TSUGO_C } = process.env

  expect([TSUGO_A, TSUGO_B, TSUGO_C]).toEqual(['test', undefined, 'shell'])

  delete process.env.TSUGO_A
  delete process.env.TSUGO_C
})

test('the setup gives the address of the app to the test files', async () => {
  let address = ''

  const close = setup({ config: { root }, provide: (_: string, value: string) => (address = value), onTestsRerun: () => {} } as never)

  expect((await createVisitor(await findApp(address)).get('/')).status).toBe(200)

  await close()
})

test('without the plugin, tsugo() says what to write', async () => {
  const other = await makeApp({ 'test/no.test.ts': `import { tsugo } from '@tsugo/core/testing'\n\nawait tsugo()` })
  const child = start(other)

  expect(await new Response(child.stderr).text()).toContain('plugins: [vitest()]')
  expect(await child.exited).toBe(1)
})

test('the process of the app starts only as a program', async () => {
  expect(Object.keys(await import('@tsugo/core/testing/app/process'))).toEqual([])
})
