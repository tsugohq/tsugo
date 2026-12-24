import { afterAll, beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'

import { createVisitor, findApp } from '@tsugo/testing/app/visitor'
import { tsugo as plugin } from '@tsugo/testing/vitest/config'
import setup from '@tsugo/testing/vitest/global_setup'
import { run } from '@tsugo/testing/vitest/run'

import { makeApp, removeApps, SERVER } from '@test/app'

const COMMAND = join(import.meta.dir, '../bin/vitest.mjs')

const CONFIG = `import { defineConfig, tsugo } from '@tsugo/testing/vitest/config'

export default defineConfig({ plugins: [tsugo()] })
`

const TESTS = {
  'vitest.config.ts': CONFIG,
  '.env.test': 'WHO=tests',
  '.env.development': 'WHO=development',

  'test/orders.test.ts': `import { expect, test, tsugo } from '@tsugo/testing/vitest'

const app = await tsugo()

test('a page', async () => {
  expect(await (await app.get('/')).text()).toContain('Orders')
})

test('an action in Go', async () => {
  expect(await app.http.post('/total', { body: { items: [1, 2] } })).toMatchObject({ data: { total: 3 } })
})

test('the values of .env.test', () => {
  expect(process.env.WHO).toBe('tests')
})
`,

  'test/counter.test.tsx': `import Counter from '@/components/counter'
import { fireEvent, render, screen } from '@tsugo/testing/react'
import { expect, test } from '@tsugo/testing/vitest'

test('adds one', () => {
  render(<Counter />)

  fireEvent.click(screen.getByRole('button'))

  expect(screen.getByRole('button').textContent).toBe('1')
})

test('the screen is clean again', () => {
  expect(document.body.textContent).toBe('')
})
`,

  'test/mock.test.ts': `import me from '@/actions/me'
import { expect, test, vi } from '@tsugo/testing/vitest'

vi.mock('@/actions/me', () => ({ default: () => 'mock' }))

test('vi.mock', () => expect(me()).toBe('mock'))
`,
}

const env = { ...process.env, NODE_ENV: undefined, AI_AGENT: undefined }

const start = (root: string) => Bun.spawn([process.execPath, COMMAND, 'run'], { cwd: root, env, stdout: 'pipe', stderr: 'pipe' })

let root = ''

beforeAll(async () => {
  root = await makeApp({ ...SERVER, ...TESTS })
})

afterAll(removeApps)

test('Vitest runs the actions, the pages, the components and a mock of an app', async () => {
  const child = start(root)
  const text = Bun.stripANSI((await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])).join('\n'))

  expect(text).toContain('Tests  6 passed (6)')
  expect(await child.exited).toBe(0)

  // The app stopped, and its deps too.
  expect(await Bun.file(join(root, 'stopped.txt')).text()).toBe('yes')
})

test('a test that fails gives the code 1, also through run()', async () => {
  const other = await makeApp({ 'vitest.config.ts': CONFIG, 'test/no.test.ts': `import { expect, test } from '@tsugo/testing/vitest'\n\ntest('no', () => expect(1).toBe(2))` })
  const quiet = join(other, 'quiet.ts')

  await Bun.write(quiet, `const child = Bun.spawn([process.execPath, ${JSON.stringify(COMMAND)}, ...process.argv.slice(2)], { stdout: 'ignore', stderr: 'ignore' })\n\nprocess.exitCode = await child.exited\n`)

  const { NODE_ENV } = process.env

  process.env.NODE_ENV = ''

  await run(['run'], other, quiet)

  process.env.NODE_ENV = NODE_ENV

  const code = process.exitCode

  process.exitCode = 0

  expect(code).toBe(1)
})

test('the plugin keeps the folders of the user, and escapes the folder of the app', () => {
  const { config } = plugin() as unknown as { config: (user: object) => { test: { include: string[]; forceRerunTriggers: string[] } } }

  expect(config({ test: { include: ['spec/**'] } }).test.include).toEqual([])
  expect(config({}).test.include).toEqual(['test/**/*.test.{ts,tsx}'])
  expect(config({ root: '/sites/shop (new)' }).test.forceRerunTriggers).toContain('/sites/shop \\(new\\)/app/**')
})

test('the plugin finds Vitest for the app, and changes only the files of the app', () => {
  const { resolveId, transform } = plugin() as unknown as { resolveId: (id: string) => { id: string } | undefined; transform: (code: string, id: string) => unknown }
  const code = `import { render } from '@tsugo/testing/react'`

  expect(resolveId('vitest')?.id).toContain('/vitest/')
  expect(resolveId('react')).toBeUndefined()
  expect(transform(code, '/app/test/a.test.tsx')).toMatchObject({ code: expect.stringContaining('browser') })
  expect(transform(code, '/app/node_modules/a/index.js')).toBeUndefined()
})

test('the setup gives the address of the app to the test files', async () => {
  let address = ''

  const close = setup({ config: { root }, provide: (_: string, value: string) => (address = value), onTestsRerun: () => {} } as never)

  expect((await createVisitor(await findApp(address)).get('/')).status).toBe(200)

  await close()
})

test('without the plugin, tsugo() says what to write', async () => {
  const other = await makeApp({ 'test/no.test.ts': `import { tsugo } from '@tsugo/testing/vitest'\n\nawait tsugo()` })
  const child = start(other)

  expect(await new Response(child.stderr).text()).toContain('plugins: [tsugo()]')
  expect(await child.exited).toBe(1)
})

test('the process of the app starts only as a program', async () => {
  expect(Object.keys(await import('@tsugo/testing/app/process'))).toEqual([])
})
