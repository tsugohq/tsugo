import { afterAll, expect, test } from 'bun:test'
import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import tsugo, { dep, env } from '@tsugo/core'
import { withoutFiles } from '@tsugo/core/cli/environment'

import { makeApp, makeGoApp, read, removeApps, SECRET, SERVER, TSCONFIG } from '@test/app'

afterAll(removeApps)

const main = join(import.meta.dir, '../../cli/bin/tsugo.mjs')

const FILES = {
  'app/views/index.tsx': 'export default () => <p>{[process.env.PLACE, process.env.MINE, process.env.SAME, process.env.LINK, process.env.LOCAL].join(" ")}</p>',
  '.env': 'PLACE=base\nSAME=base\nHOST_NAME=base',
  '.env.development': 'PLACE=dev\nHOST_NAME=dev\nLINK=http://${HOST_NAME}/a',
  '.env.production': 'PLACE=prod\nHOST_NAME=prod\nLINK=http://${HOST_NAME}/a',
  '.env.local': 'MINE="my value"',
  '.env.development.local': 'LOCAL=dev-local',
  '.env.production.local': 'LOCAL=prod-local',
}

const start = (cwd: string, args: string[], env: Record<string, string> = {}) =>
  Bun.spawn([process.execPath, main, ...args], { cwd, stdout: 'pipe', stderr: 'pipe', env: { PATH: process.env.PATH, ...env } })

async function build(env: Record<string, string> = {}) {
  const root = await makeApp(FILES)
  const child = start(root, ['build'], env)
  const [err, code] = await Promise.all([new Response(child.stderr).text(), child.exited])

  expect({ err, code }).toEqual({ err: '', code: 0 })

  return read(root, 'out/index.html')
}

test('only the values of the files go away', async () => {
  const root = await makeApp(FILES)
  const env = { PATH: '/bin', PLACE: 'shell', SAME: 'base', HOST_NAME: 'dev', LINK: 'http://dev/a', MINE: 'my value', LOCAL: 'dev-local' }

  expect(withoutFiles(env, root)).toEqual({ PATH: '/bin', PLACE: 'shell' })
})

test('build reads the files of production', async () => {
  expect(await build()).toContain('<p>prod my value base http://prod/a prod-local</p>')
})

test('build reads the files of production when the shell is in development', async () => {
  expect(await build({ NODE_ENV: 'development' })).toContain('<p>prod my value base http://prod/a prod-local</p>')
})

test('a value of the shell wins over the files', async () => {
  expect(await build({ PLACE: 'shell', SAME: 'shell' })).toContain('<p>shell my value shell http://prod/a prod-local</p>')
})

test('dev reads the files of development', async () => {
  const child = start(await makeApp(FILES), ['dev', '--port', '0'])

  try {
    const { value } = await child.stdout.getReader().read()
    const url = /http\S+/.exec(new TextDecoder().decode(value))![0]

    expect(await (await fetch(url)).text()).toContain('<p>dev my value base http://dev/a dev-local</p>')
  } finally {
    child.kill('SIGTERM')

    await child.exited
  }
})

test('start gives the executable the values of production', async () => {
  const root = await makeApp({ ...FILES, 'out/server': '#!/bin/sh\necho "$PLACE $LOCAL $NODE_ENV"' })

  chmodSync(join(root, 'out/server'), 0o755)

  const child = start(root, ['start'])

  expect(await new Response(child.stdout).text()).toBe('prod prod-local production\n')
})

test('env says where the app runs, also with a name that only this app has', () => {
  const { TSUGO_ENV, NODE_ENV } = process.env

  expect([env.name, env.test, env.production]).toEqual(['test', true, false])

  process.env.TSUGO_ENV = 'staging'

  expect([env.name, env.staging, env.test, env.production]).toEqual(['staging', true, false, false])

  process.env.TSUGO_ENV = 'preview'

  expect([env.preview, env.staging]).toEqual([true, false])

  // An empty value is no value, and a script of its own has no NODE_ENV.
  process.env.TSUGO_ENV = ''
  delete process.env.NODE_ENV

  expect(env.development).toBe(true)

  Object.assign(process.env, { TSUGO_ENV, NODE_ENV })

  if (TSUGO_ENV === undefined) delete process.env.TSUGO_ENV
})

test('env is still the function for a variable, and the default import has all of the library', () => {
  expect(env('APP_URL')).toEqual({ env: 'APP_URL' })
  expect(env('KEY', { optional: true })).toEqual({ env: 'KEY', optional: true })
  expect(['A', 'B'].map(name => env(name))).toEqual([{ env: 'A' }, { env: 'B' }])
  expect(Reflect.apply(env, undefined, ['A'])).toEqual({ env: 'A' })

  expect(tsugo.env).toBe(env)
  expect(tsugo.dep).toBe(dep)
  expect(tsugo.env.test).toBe(true)

  const action = ({ params }: tsugo.Action) => params

  expect(action({ params: {} } as tsugo.Action)).toEqual({})
})

test('dev is "development", and build is "production"', async () => {
  const files = { 'app/views/index.tsx': "import tsugo from '@tsugo/core'\n\nexport default () => <p>{tsugo.env.name}</p>" }
  const root = await makeApp(files)

  await start(root, ['build']).exited

  expect(await read(root, 'out/index.html')).toContain('<p>production</p>')

  await start(root, ['build'], { TSUGO_ENV: 'staging' }).exited

  expect(await read(root, 'out/index.html')).toContain('<p>staging</p>')

  const child = start(root, ['dev', '--port', '0'])

  try {
    const { value } = await child.stdout.getReader().read()

    expect(await (await fetch(/http\S+/.exec(new TextDecoder().decode(value))![0])).text()).toContain('<p>development</p>')
  } finally {
    child.kill('SIGTERM')

    await child.exited
  }
})

test('one executable reads the environment when it starts, in TypeScript and in Go', async () => {
  const root = await makeGoApp({
    'tsugo.config.ts': SERVER,
    'tsconfig.json': TSCONFIG,
    'app/views/index.tsx': "import { env } from '@tsugo/core'\n\nexport default () => <p>{env.staging ? 'yes' : env.name}</p>",
    'app/actions/place.go': 'package actions\n\nimport (\n\t"os"\n\n\t"go.tsugo.dev/sdk"\n)\n\ntype PlaceOutput struct {\n\tEnv string `json:"env"`\n}\n\nfunc Place(c *tsugo.Ctx[tsugo.None], in tsugo.None) (PlaceOutput, error) {\n\treturn PlaceOutput{Env: os.Getenv("TSUGO_ENV")}, nil\n}\n',
  })

  await start(root, ['build'], { HOME: process.env.HOME! }).exited

  const answers = async (env: Record<string, string>) => {
    const child = Bun.spawn([join(root, 'out/server')], { stdout: 'pipe', stderr: 'ignore', env: { PATH: process.env.PATH, HOST: 'localhost', PORT: '0', SESSION_SECRET: SECRET, ...env } })

    try {
      const { value } = await child.stdout.getReader().read()
      const url = /http\S+/.exec(new TextDecoder().decode(value))![0]

      return [/<p>(\w+)/.exec(await (await fetch(url)).text())![1], await (await fetch(new URL('/place', url))).json()]
    } finally {
      child.kill('SIGTERM')

      await child.exited
    }
  }

  expect(await answers({})).toEqual(['production', { env: 'production' }])
  expect(await answers({ TSUGO_ENV: 'staging', NODE_ENV: 'development' })).toEqual(['yes', { env: 'staging' }])
})
