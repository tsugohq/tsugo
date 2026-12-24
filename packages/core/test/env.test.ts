import { afterAll, expect, test } from 'bun:test'
import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { makeApp, read, removeApps } from '@test/app'
import { withoutFiles } from '@tsugo/core/cli/environment'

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
