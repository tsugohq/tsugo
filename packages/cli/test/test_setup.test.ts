import { afterAll, afterEach, beforeEach, expect, type Mock, spyOn, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { run } from '@tsugo/cli/main'
import { runTest } from '@tsugo/cli/test_setup'

// Another folder than the one of new.test.ts, which deletes its own at the end.
const folder = join(import.meta.dir, '.tmp-setup')
const { PATH = '' } = process.env

mkdirSync(folder, { recursive: true })

let log: Mock<typeof console.log>

beforeEach(() => {
  log = spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  log.mockRestore()
})

afterAll(() => rmSync(folder, { recursive: true, force: true }))

const printed = () => log.mock.calls.join('\n')
const env = { PATH, npm_config_user_agent: 'npm/12.0.0 node/v24.0.0' }
const setup = (root: string) => runTest(['setup', '--skip-install'], root, env)

const PACKAGE = { name: 'shop', scripts: { dev: 'tsugo dev' }, dependencies: { '@tsugo/core': '^0.0.0', 'zod': '^4.0.0' }, devDependencies: { typescript: '^7.0.0' } }

const TSCONFIG = `{
  // The rules of the team
  "compilerOptions": { "strict": true },
  "include": [
    "app",
    "tsugo.config.ts", // the config
  ]
}
`

async function makeApp(files: Record<string, string> = {}) {
  const root = mkdtempSync(join(folder, 'app-'))
  const all = { 'package.json': JSON.stringify(PACKAGE, null, 4), 'app/views/index.tsx': 'export default () => null', ...files }

  await Promise.all(Object.entries(all).map(([name, text]) => Bun.write(join(root, name), text)))

  return { root, read: (name: string) => Bun.file(join(root, name)).text() }
}

test('it adds the packages, the scripts, the config, the types and a first test', async () => {
  const { root, read } = await makeApp({ 'tsconfig.json': JSON.stringify({ include: ['app', '.tsugo/types.d.ts'] }, null, 2), 'pnpm-lock.yaml': '' })

  await setup(root)

  const text = await read('package.json')
  const app = JSON.parse(text)

  expect(text).toContain('\n    "name"')
  expect(app.dependencies).toEqual(PACKAGE.dependencies)
  expect(app.scripts).toEqual({ 'dev': 'tsugo dev', 'test': 'bun --bun vitest run', 'test:watch': 'bun --bun vitest' })
  expect(Object.keys(app.devDependencies)).toEqual(['@testing-library/dom', '@testing-library/react', '@tsugo/testing', 'happy-dom', 'typescript', 'vitest'])
  expect(app.devDependencies['@tsugo/testing']).toBe('^0.0.0')
  expect(JSON.parse(await read('tsconfig.json')).include).toEqual(['test', 'vitest.config.ts', 'app', '.tsugo/types.d.ts'])
  expect(await read('vitest.config.ts')).toContain('plugins: [tsugo()]')
  expect(await read('test/app.test.ts')).toContain('await tsugo()')

  // The lockfile wins over the program that started the command.
  expect(printed()).toEndWith('Run the tests:\n\n  pnpm install\n  pnpm test\n')
})

test('a second run changes nothing', async () => {
  const { root, read } = await makeApp({ 'tsconfig.json': '{ "include": ["app"] }' })
  const all = () => Promise.all(['package.json', 'tsconfig.json', 'vitest.config.ts', 'test/app.test.ts'].map(read))

  await setup(root)

  const before = await all()

  log.mockClear()

  await setup(root)

  expect(await all()).toEqual(before)
  expect(printed()).toBe('✓ Nothing to add\n\nRun the tests:\n\n  npm run test\n')
})

test('it keeps the files and the scripts of the person, and says what to add', async () => {
  const own = `export default { test: { globals: true } }\n`

  const { root, read } = await makeApp({
    'package.json': JSON.stringify({ ...PACKAGE, scripts: { test: 'bun test' } }),
    'vitest.config.mts': own,
    'test/orders.test.ts': 'mine',
  })

  await setup(root)

  expect(await read('vitest.config.mts')).toBe(own)
  expect(existsSync(join(root, 'vitest.config.ts'))).toBe(false)
  expect(existsSync(join(root, 'test/app.test.ts'))).toBe(false)
  expect(JSON.parse(await read('package.json')).scripts.test).toBe('bun test')
  expect(printed()).toContain('! package.json has its own script "test". Vitest starts with: bun --bun vitest run')
  expect(printed()).toContain('! vitest.config.mts is yours')
})

test('the comments of tsconfig.json stay', async () => {
  const { root, read } = await makeApp({ 'tsconfig.json': TSCONFIG })

  await setup(root)

  const text = await read('tsconfig.json')

  expect(text).toContain('// The rules of the team')
  expect(text).toContain('// the config')
  expect((Bun.JSONC.parse(text) as { include: string[] }).include).toEqual(['test', 'vitest.config.ts', 'app', 'tsugo.config.ts'])
  expect(text).toContain('[\n    "test",\n    "vitest.config.ts",\n    "app",\n')
})

test.each([
  ['without "include"', '{}'],
  ['with a pattern for all the files', '{ "include": ["./**/*.ts"] }'],
])('a tsconfig.json %s does not change', async (_, text) => {
  const { root, read } = await makeApp({ 'tsconfig.json': text })

  await setup(root)

  expect(await read('tsconfig.json')).toBe(text)
})

test('an "include" that it cannot change becomes a message', async () => {
  const text = '{\n  // "include": []\n  "include": ["app"]\n}'
  const { root, read } = await makeApp({ 'tsconfig.json': text })

  await setup(root)

  expect(await read('tsconfig.json')).toBe(text)
  expect(printed()).toContain('! Add "test" and "vitest.config.ts" to "include" in tsconfig.json')
})

test('it installs the packages with the program of the app', async () => {
  const { root, read } = await makeApp({ 'pnpm-lock.yaml': '', 'bin/pnpm': '#!/bin/sh\necho "$@" > installed\n' })

  chmodSync(join(root, 'bin/pnpm'), 0o755)

  await runTest(['setup'], root, { ...env, PATH: `${join(root, 'bin')}:${PATH}` })

  expect(await read('installed')).toBe('install\n')
  expect(printed()).toEndWith('Run the tests:\n\n  pnpm test\n')
})

test('another folder, another version and another command are mistakes', async () => {
  const { root } = await makeApp({ 'package.json': '{}' })
  const old = await makeApp({ 'node_modules/@tsugo/core/package.json': '{ "version": "0.7.2" }' })
  const before = await old.read('package.json')

  await expect(setup(root)).rejects.toThrow('This folder is not a tsugo app')
  await expect(setup(old.root)).rejects.toThrow('the app has @tsugo/core 0.7.2')
  await expect(runTest([], root)).rejects.toThrow('The command is "tsugo test setup"')
  await expect(runTest(['--fast'], root)).rejects.toThrow('--fast')
  expect(await old.read('package.json')).toBe(before)
})

test('the command has its help', async () => {
  await run(['test', '--help'], folder, '')

  expect(printed()).toContain('Usage: tsugo test setup')
})
