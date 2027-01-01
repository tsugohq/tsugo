import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'

import { parseConfig } from '@tsugo/core/config/load'

import { type Files, makeApp, makeGoApp, page, removeApps, routesFile, SECRET, SERVER, TSCONFIG, writeFiles } from '@test/app'

const TEXT = 'A text that is the same again. '.repeat(100)

const configOf = (embed: string) => SERVER.replace("output: 'server'", `output: 'server', embed: ${embed}`)

const ACTIONS: Files = {
  'config/routes.ts': routesFile("get('/data', 'data')", "get('/other', 'other')"),
  'app/actions/data.ts': "import { embedded } from '@tsugo/core'\n\nexport default async () => ({ data: await embedded('data/list.txt').text() })",
  'app/actions/other.ts': "import { embedded } from '@tsugo/core'\n\nexport default () => {\n  try {\n    return { size: embedded('data/other.txt').size }\n  } catch (error) {\n    return { message: (error as Error).message }\n  }\n}",
  'data/list.txt': 'one, two',
  'data/other.txt': 'not in the list',
}

const FILES: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': configOf("['data/list.txt']"),
  'app/views/index.tsx': page('Home'),
  'public/large.txt': TEXT,
  'public/video.mp4': '0123456789',
  'public/.well-known/a b.txt': 'small',
  'public/__proto__': 'a name as the others',
}

const MAIN = join(import.meta.dir, '../../cli/bin/tsugo.mjs')

/** The command makes the same code as in production. */
async function build(root: string) {
  const { exitCode, stderr } = await Bun.$`${process.execPath} ${MAIN} build`.cwd(root).env({ PATH: process.env.PATH!, HOME: process.env.HOME! }).quiet().nothrow()

  if (exitCode) throw new Error(stderr.toString())
}

/** Starts a copy of only the executable, in an empty folder. */
async function startAlone(root: string, env: Record<string, string> = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'alone-'))
  const temporary = join(folder, 'tmp')

  mkdirSync(temporary)
  cpSync(join(root, 'out/server'), join(folder, 'server'))

  const child = Bun.spawn([join(folder, 'server')], { cwd: folder, stdout: 'pipe', stderr: 'pipe', env: { SESSION_SECRET: SECRET, PORT: '0', HOST: '127.0.0.1', TMPDIR: temporary, ...env } })
  const { value } = await child.stdout.getReader().read()
  const origin = /http\S+/.exec(new TextDecoder().decode(value))?.[0]

  if (!origin) throw new Error(await new Response(child.stderr).text())

  return {
    temporary,
    ask: (path: string, headers: Record<string, string> = {}, method = 'GET') => fetch(new URL(path, origin), { method, headers, decompress: false }),

    async stop() {
      child.kill()
      await child.exited

      const left = readdirSync(temporary)

      rmSync(folder, { recursive: true, force: true })

      return left
    },
  }
}

afterAll(removeApps)

describe('an app with embed', () => {
  let root: string
  let app: Awaited<ReturnType<typeof startAlone>>

  beforeAll(async () => {
    root = await makeApp({ ...FILES, ...ACTIONS })

    await build(root)

    app = await startAlone(root)
  })

  afterAll(() => app.stop())

  test('has nothing next to the executable that the server needs', () => {
    expect(existsSync(join(root, 'out/public'))).toBe(false)
    expect(existsSync(join(root, '.tsugo/embed'))).toBe(false)
  })

  test('sends the page, and all the files that it names', async () => {
    const html = await (await app.ask('/')).text()
    const names = [...new Set(html.match(/\/_tsugo\/[^"]+/g))]

    expect(html).toContain('<p>Home</p>')

    for (const name of names) {
      const response = await app.ask(name)

      expect([response.status, response.headers.get('cache-control')]).toEqual([200, 'public, max-age=31536000, immutable'])
    }
  })

  test('sends the files of public/ with their type and their compressed copy', async () => {
    const plain = await app.ask('/large.txt')
    const best = await app.ask('/large.txt', { 'accept-encoding': 'gzip, br' })

    expect(plain.headers.get('content-type')).toStartWith('text/plain')
    expect(await plain.text()).toBe(TEXT)
    expect(best.headers.get('content-encoding')).toBe('br')
    expect(brotliDecompressSync(await best.arrayBuffer()).toString()).toBe(TEXT)
    expect(await (await app.ask('/.well-known/a%20b.txt')).text()).toBe('small')
    expect(await (await app.ask('/__proto__')).text()).toBe('a name as the others')
    expect((await app.ask('/robots.txt')).status).toBe(200)
  })

  test('the address of a file never gives another part of the executable', async () => {
    for (const path of ['/data/list.txt', '/..%2fdata%2flist.txt', '/%2e%2e%2f..%2fgo%2factions', '/constructor', '/nothing.txt', '/%00']) expect((await app.ask(path)).status).toBe(404)
  })

  test('sends one part of a file', async () => {
    const part = async (range: string, more: Record<string, string> = {}) => {
      const response = await app.ask('/video.mp4', { range, ...more })

      return [response.status, response.headers.get('content-range'), await response.text()]
    }

    expect(await part('bytes=2-4')).toEqual([206, 'bytes 2-4/10', '234'])
    expect(await part('bytes=7-')).toEqual([206, 'bytes 7-9/10', '789'])
    expect(await part('bytes=8-99')).toEqual([206, 'bytes 8-9/10', '89'])
    expect(await part('bytes=-3')).toEqual([206, 'bytes 7-9/10', '789'])
    expect(await part('bytes=10-')).toEqual([416, 'bytes */10', ''])
    expect(await part('bytes=4-2')).toEqual([200, null, '0123456789'])
    expect(await part('bytes=0-1,3-4')).toEqual([200, null, '0123456789'])
    expect(await part('bytes=2-4', { 'if-range': 'W/"old"' })).toEqual([200, null, '0123456789'])
    expect((await app.ask('/video.mp4', { range: 'bytes=2-4' })).headers.get('content-type')).toBe('video/mp4')
  })

  test('embedded() reads a file of the list, and says what to do for another one', async () => {
    expect(await (await app.ask('/data')).json()).toEqual({ data: 'one, two' })
    expect(await (await app.ask('/other')).json()).toEqual({ message: "The executable does not have the file \"data/other.txt\". Add it to tsugo.config.ts: embed: ['data/other.txt']" })
  })

  test('another content with the same size has another ETag', async () => {
    const before = (await app.ask('/video.mp4')).headers.get('etag')!

    expect((await app.ask('/video.mp4', { 'if-none-match': before })).status).toBe(304)

    await writeFiles(root, { 'public/video.mp4': '9876543210' })
    await build(root)

    const next = await startAlone(root)
    const response = await next.ask('/video.mp4', { 'if-none-match': before })

    await next.stop()

    expect([response.status, await response.text()]).toEqual([200, '9876543210'])
  })
})

test('the Go program runs from the executable, and leaves nothing on the disk', async () => {
  const root = await makeGoApp({
    ...FILES,
    'tsugo.config.ts': configOf('true'),
    'config/routes.ts': routesFile("get('/hello', 'hello')"),
    'app/actions/hello.go': 'package actions\n\nimport "go.tsugo.dev/sdk"\n\ntype Out struct {\n\tText string `json:"text"`\n}\n\nfunc Hello(c *tsugo.Ctx[tsugo.None], in tsugo.None) (Out, error) {\n\treturn Out{Text: "from Go"}, nil\n}\n',
  })

  await build(root)

  expect(existsSync(join(root, 'out/actions'))).toBe(false)

  const app = await startAlone(root)
  const files = readdirSync(app.temporary, { recursive: true, encoding: 'utf8' })

  expect(await (await app.ask('/hello')).json()).toEqual({ text: 'from Go' })
  expect(files.some(name => name.endsWith('actions'))).toBe(false)
  expect(await app.stop()).toEqual([])
}, 180000)

test('without embed, the build makes the same files as before', async () => {
  const root = await makeApp({ ...FILES, 'tsugo.config.ts': SERVER })

  await build(root)

  expect(existsSync(join(root, 'out/public/large.txt.br'))).toBe(true)
})

test('a file that is not there stops the build', async () => {
  const root = await makeApp({ ...FILES, 'tsugo.config.ts': configOf("['data/none.txt', 'public']") })

  await expect(build(root)).rejects.toThrow('"embed" in tsugo.config.ts has names that are not files:\n  data/none.txt\n  public')
})

test.each(['/etc/passwd', '../secret', '..', './data/a.txt', 'data//a.txt', 'data/', 'a\\b', 'C:/a', ''])('embed refuses the path %p', name => {
  expect(() => parseConfig({ name: 'Test', url: 'https://example.com', output: 'server', embed: [name] })).toThrow('embed.0')
})

test('embed needs a server', () => {
  expect(() => parseConfig({ name: 'Test', url: 'https://example.com', embed: true })).toThrow('the output is "static"')
})
