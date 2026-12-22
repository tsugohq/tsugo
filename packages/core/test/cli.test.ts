import { afterAll, expect, test } from 'bun:test'
import { join } from 'node:path'

import { makeApp, page, read, removeApps } from '@test/app'

afterAll(removeApps)

const main = join(import.meta.dir, '../../tsugo/src/main.ts')

const tsugo = (cwd: string, ...args: string[]) => run(cwd, args)

async function run(cwd: string, args: string[], env: Record<string, string> = {}) {
  const child = Bun.spawn([process.execPath, main, ...args], { cwd, stdout: 'pipe', stderr: 'pipe', env: { PATH: process.env.PATH, ...env } })

  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])

  return { out, err, code }
}

test('build and routes', async () => {
  const root = await makeApp({ 'app/views/index.tsx': page('home'), 'app/views/about.tsx': page('about') })

  const build = await tsugo(root, 'build')
  const routes = await tsugo(root, 'routes')

  expect(build.err).toBe('')
  expect(build.out).toContain('2 pages in out/')
  expect(routes.out).toBe('GET  /       app/views/index.tsx\nGET  /about  app/views/about.tsx\n')
})

test.each(['development', 'test', 'production'])('build is the same with NODE_ENV=%s', async mode => {
  const root = await makeApp({ 'app/views/index.tsx': 'export default () => <p>{process.env.NODE_ENV}</p>' })
  const { err, code } = await run(root, ['build'], { NODE_ENV: mode })

  expect({ err, code }).toEqual({ err: '', code: 0 })
  expect(await read(root, 'out/index.html')).toContain('<p>production</p>')
})

test('a mistake gives a short message and code 1', async () => {
  const root = await makeApp({})

  expect(await tsugo(root, 'build')).toEqual({ out: '', err: '\n✗ There is no page in app/views. Create app/views/index.tsx.\n\n', code: 1 })
  expect((await tsugo(root, 'biuld')).code).toBe(1)
  expect((await tsugo(root, 'start')).err).toContain('Run "tsugo build" first')
  expect((await tsugo(root, 'start', '--port', 'x')).err).toContain('not a valid port')
})

test('dev answers, and a stop signal leaves no process', async () => {
  const root = await makeApp({ 'app/views/index.tsx': page('home') })
  const child = Bun.spawn([process.execPath, main, 'dev', '--port', '0'], { cwd: root, stdout: 'pipe', env: { PATH: process.env.PATH } })
  const reader = child.stdout.getReader()
  const text = new TextDecoder().decode((await reader.read()).value)
  const url = /http\S+/.exec(text)![0]

  expect(await (await fetch(url)).text()).toContain('<p>home</p>')

  child.kill('SIGTERM')

  await child.exited
  await Bun.sleep(50)

  await expect(fetch(url)).rejects.toThrow()
})
