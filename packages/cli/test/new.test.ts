import { afterAll, afterEach, beforeEach, expect, type Mock, spyOn, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { filesOf, type Options } from '@tsugo/cli/files'
import { run } from '@tsugo/cli/main'
import { managerOf } from '@tsugo/cli/manager'
import { runNew } from '@tsugo/cli/new'
import { VERSIONS } from '@tsugo/cli/versions'
import { build } from '@tsugo/core/build/build'
import { checkTypes } from '@tsugo/core/build/check'

// It is inside the package, so that a new app finds the packages of tsugo and React.
const folder = join(import.meta.dir, '.tmp')
const packages = join(import.meta.dir, '../..')
const { PATH = '' } = process.env

const VITEST = join(dirname(Bun.resolveSync('vitest/package.json', import.meta.dir)), 'vitest.mjs')

mkdirSync(folder, { recursive: true })

let log: Mock<typeof console.log>

beforeEach(() => {
  log = spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  log.mockRestore()
})

afterAll(() => rmSync(folder, { recursive: true, force: true }))

const place = () => mkdtempSync(join(folder, 'new-'))
const agent = (text: string, path = PATH) => ({ PATH: path, npm_config_user_agent: `${text} node/v24.0.0 darwin arm64` })
const read = (...path: string[]) => Bun.file(join(...path)).text()
const printed = () => log.mock.calls.join('\n')

const make = (options: Partial<Options>, manager = 'pnpm/12.8.1') =>
  filesOf('shop', { server: false, go: false, tailwind: false, docs: false, manager: managerOf(agent(manager)), ...options })

test.each([
  ['a static site', [], 'out/index.html'],
  ['a server', ['--server'], 'out/server'],
  ['a server with Go', ['--go'], 'out/actions'],
  ['a site with all the plugins', ['--tailwind', '--docs'], 'out/docs.html'],
  ['a server with all the plugins', ['--server', '--tailwind', '--docs'], 'out/server'],
])('%s builds, its types are correct, and its tests pass', async (_, flags, result) => {
  const cwd = place()
  const root = join(cwd, 'shop')

  await runNew(['shop', '--skip-install', ...flags], cwd, agent('pnpm/12.8.1'))

  if (flags.includes('--go')) {
    mkdirSync(join(root, 'node_modules/@tsugo'), { recursive: true })
    symlinkSync(join(packages, 'core'), join(root, 'node_modules/@tsugo/core'))

    expect(await Bun.spawn(['go', 'mod', 'tidy'], { cwd: root, stderr: 'ignore' }).exited).toBe(0)
  }

  await build(root)
  await checkTypes(root)

  const vitest = Bun.spawn([process.execPath, '--bun', VITEST, 'run'], { cwd: root, env: { ...process.env, NODE_ENV: undefined }, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(vitest.stdout).text(), new Response(vitest.stderr).text(), vitest.exited])

  expect(`${out}${err}`).not.toContain('FAIL')
  expect(code).toBe(0)

  expect(existsSync(join(root, result))).toBe(true)
})

test('it installs the packages, and says the next steps', async () => {
  const cwd = place()

  // A program with the name pnpm, so the test needs no network.
  await Bun.write(join(cwd, 'bin/pnpm'), '#!/bin/sh\necho "$@" > installed\n')

  chmodSync(join(cwd, 'bin/pnpm'), 0o755)

  await runNew(['shop'], cwd, agent('pnpm/12.8.1', `${join(cwd, 'bin')}:${PATH}`))

  expect(await read(cwd, 'shop/installed')).toBe('install\n')
  expect(printed()).toEndWith('✓ shop is ready:\n\n  cd shop\n  pnpm dev\n')
})

test('an install that fails keeps the files, and says how to continue', async () => {
  const cwd = place()

  await Bun.write(join(cwd, 'bin/pnpm'), '#!/bin/sh\nexit 1\n')

  chmodSync(join(cwd, 'bin/pnpm'), 0o755)

  await expect(runNew(['shop'], cwd, agent('pnpm/12.8.1', `${join(cwd, 'bin')}:${PATH}`))).rejects.toThrow('"pnpm install" failed. The files of the app are complete')
  expect(existsSync(join(cwd, 'shop/package.json'))).toBe(true)
})

test('a point uses this folder, also when it has a repository', async () => {
  const root = join(place(), 'shop')

  mkdirSync(join(root, '.git'), { recursive: true })

  await runNew(['.', '--skip-install'], root, agent('npm/12.0.0'))

  expect(JSON.parse(await read(root, 'package.json')).name).toBe('shop')
  expect(printed()).toEndWith('✓ shop is ready:\n\n  npm install\n  npm run dev\n')
})

test('it never writes over the files of a person', async () => {
  const cwd = place()

  await Bun.write(join(cwd, 'shop/notes.txt'), 'mine')

  await expect(runNew(['shop', '--skip-install'], cwd)).rejects.toThrow('shop is not empty: it has notes.txt. Choose another name.')
  expect(existsSync(join(cwd, 'shop/package.json'))).toBe(false)
})

test.each([
  [[], 'Give one name'],
  [['a', 'b'], 'Give one name'],
  [['My App'], '"My App" cannot be the name of an app'],
  [['shop', '--rust'], '--rust'],
])('the arguments %j are a mistake', async (args, message) => {
  await expect(runNew(args, place())).rejects.toThrow(message)
})

test('--go without Go stops before the first file', async () => {
  const cwd = place()

  await expect(runNew(['shop', '--go'], cwd, agent('pnpm/12.8.1', cwd))).rejects.toThrow('--go needs Go')
  expect(existsSync(join(cwd, 'shop'))).toBe(false)
})

test('a hidden file, the config and the name', async () => {
  const files = await make({ server: true, tailwind: true, docs: true })

  expect(files['.gitignore']).toContain('.env*')
  expect(files['gitignore']).toBeUndefined()
  expect(files['tsugo.config.ts']).toContain("plugins: [turbo(), tailwind(), docs({ brand: { name: 'shop' } })]")
  expect(files['tsugo.config.ts']).toContain('csp: true')
  expect(files['app/site.css']).toStartWith("@import 'tailwindcss';")
  expect(files['app/views/index.tsx']).toContain('href="/docs"')
  expect(files['app/views/_layout.tsx']).toContain("{ href: '/docs', title: 'Docs' },")
  expect(Object.values(files).join('')).not.toMatch(/my-app|RUN_/)
})

test('AGENTS.md says to an AI only what this app has', async () => {
  const site = (await make({}))['AGENTS.md']!
  const server = (await make({ server: true, tailwind: true, docs: true }, 'npm/12.0.0'))['AGENTS.md']!
  const go = (await make({ server: true, go: true }))['AGENTS.md']!

  expect(site).toStartWith('# shop\n')
  expect(site).toContain('https://tsugo.dev/llms.txt')
  expect(site).toContain('| `pnpm test` |')
  expect(site).not.toMatch(/app\/actions|app\/hooks|Tailwind|content|false|undefined/)

  expect(server).toContain('| `npm run build` | Check the types')
  expect(server).toMatch(/`app\/actions`.*\n.*`config\/routes.ts`/)
  expect(server).toContain('exports `schema`')
  expect(server).toContain('Tailwind is on')
  expect(server).toContain('| `content` |')

  expect(go).toContain(', in Go.')
  expect(go).not.toContain('exports `schema`')
})

test('an empty folder has .keep, and a folder with a file has none', async () => {
  const kept = async (options: Partial<Options>) => Object.keys(await make(options)).filter(path => path.endsWith('.keep')).sort()

  expect(await kept({})).toEqual(['app/deps/.keep', 'config/initializers/.keep'])
  expect(await kept({ server: true })).toEqual(['app/deps/.keep', 'app/hooks/.keep'])
  expect(await kept({ server: true, go: true })).toEqual(['app/deps/.keep', 'app/hooks/.keep', 'config/initializers/.keep'])
})

test('a server has Turbo and its config, and a static site has none', async () => {
  const server = await make({ server: true })
  const site = await make({})

  // The memory is the default. The other systems are only comments.
  expect(server['config/turbo.ts']!.split('\n').filter(line => line && !/^\/[/*]/.test(line))).toEqual(['export default undefined'])
  expect(server['config/turbo.ts']).toContain("// export default Turbo.redis(new RedisClient(), { name: 'shop' })")
  expect(server['config/turbo.ts']).toContain("// export default Turbo.ndb(Ndb.connect(), { name: 'shop' })")
  expect(JSON.parse(server['package.json']!).dependencies['@tsugo/turbo']).toBe('0.0.0')
  expect(site['config/turbo.ts']).toBeUndefined()
  expect(site['package.json']).not.toContain('turbo')
})

test.each([
  ['pnpm/12.8.1', 'npm install --global pnpm@12.8.1', 'pnpm install --frozen-lockfile', 'pnpm build'],
  ['npm/12.0.0', '', 'npm ci', 'npm run build'],
  ['bun/1.4.5', '', 'bun install --frozen-lockfile', 'bun run build'],
  ['yarn/4.19.0', 'corepack enable', 'yarn install --immutable', 'yarn build'],
  ['yarn/1.22.22', 'corepack enable', 'yarn install --frozen-lockfile', 'yarn build'],
])('%s has its Dockerfile', async (manager, first, install, build) => {
  const { Dockerfile } = await make({ server: true }, manager)

  expect(Dockerfile).toContain(first)
  expect(Dockerfile).toContain(`RUN ${install}`)
  expect(Dockerfile).toContain(`RUN ${build}`)
  expect(Dockerfile).not.toContain('golang')
})

test('Yarn 4 gets the files that it needs, and Yarn 1 does not', async () => {
  const modern = await make({}, 'yarn/4.19.0')
  const old = await make({}, 'yarn/1.22.22')

  expect(modern['.yarnrc.yml']).toBe('nodeLinker: node-modules\n')
  expect(modern['.gitignore']).toEndWith('.yarn/\n')
  expect(JSON.parse(modern['package.json']!).packageManager).toBe('yarn@4.19.0')
  expect(old['.yarnrc.yml']).toBeUndefined()
})

test('without a program that started it, pnpm comes first, and then Bun', () => {
  expect(managerOf({ PATH }).name).toBe('pnpm')
  expect(managerOf({}).run('dev')).toBe('bun run dev')
})

test('a new app has the versions that tsugo uses', async () => {
  const names = ['../examples/app', 'core', 'cli', '../plugins/tailwind']
  const all = await Promise.all(names.map(async name => JSON.parse(await read(packages, name, 'package.json'))))
  const used = Object.assign({}, ...all.flatMap(({ dependencies, devDependencies, peerDependencies }) => [dependencies, devDependencies, peerDependencies]))

  for (const [name, version] of Object.entries(VERSIONS)) expect(`${name} ${version}`).toBe(`${name} ^${used[name].replace('^', '')}`)
})

test('the command: help, another command and a mistake', async () => {
  const exit = spyOn(process, 'exit').mockImplementation(() => undefined as never)
  const error = spyOn(console, 'error').mockImplementation(() => {})

  await run(['new', '--help'], folder, '')
  await run(['--version'], folder, '')
  await run(['new'], folder, '')

  const mistakes = error.mock.calls.join('\n')
  const codes = exit.mock.calls.flat()

  exit.mockRestore()
  error.mockRestore()

  expect(printed()).toContain('Usage: tsugo new <name>')
  expect(printed()).toContain('0.0.0')
  expect(mistakes).toContain('✗ Give one name')
  expect(codes).toEqual([1])
})

test('Node, which Yarn uses, starts Bun', async () => {
  const start = async (path: string) => {
    const child = Bun.spawn([Bun.which('node')!, join(packages, 'cli/bin/tsugo.mjs'), '--version'], { cwd: folder, stdout: 'pipe', stderr: 'pipe', env: { PATH: path } })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])

    return { out, err: err.trim(), code }
  }

  expect(await start(PATH)).toEqual({ out: '0.0.0\n', err: '', code: 0 })
  expect(await start(folder)).toEqual({ out: '', err: '✗ tsugo needs Bun 1.4.5 or later. Install it from https://bun.sh', code: 1 })
})
