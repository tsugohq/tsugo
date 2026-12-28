import { afterAll, expect, test } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { findOwnCommand } from '@tsugo/cli/own_command'

const cli = join(import.meta.dir, '..')

// Outside the repository, so that no folder above it has a tsugo.
const place = realpathSync(mkdtempSync(join(tmpdir(), 'tsugo-global-')))
const command = join(place, 'global/node_modules/@tsugo/cli/bin/tsugo.mjs')

for (const part of ['bin', 'src', 'package.json']) cpSync(join(cli, part), join(place, 'global/node_modules/@tsugo/cli', part), { recursive: true })

afterAll(() => rmSync(place, { recursive: true, force: true }))

/** A folder with these files. */
async function folderOf(name: string, files: Record<string, string> = {}) {
  const root = join(place, name)

  mkdirSync(root, { recursive: true })

  for (const [path, text] of Object.entries(files)) await Bun.write(join(root, path), text)

  return root
}

/** Runs the command that is installed for all the computer. */
async function tsugo(cwd: string, ...args: string[]) {
  const child = Bun.spawn([process.execPath, command, ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])

  return { out: out.trim(), err: err.trim(), code }
}

test('in an app, the command of the app runs, with the same arguments', async () => {
  const app = await folderOf('app', { 'node_modules/@tsugo/cli/bin/tsugo.mjs': 'console.log("the app:", ...process.argv.slice(2))', 'app/lib/a.ts': '' })

  expect(await tsugo(app, 'dev', '--port', '4000')).toEqual({ out: 'the app: dev --port 4000', err: '', code: 0 })
  expect((await tsugo(app, '--version')).out).toBe('the app: --version')
  expect((await tsugo(app, 'test', 'setup')).out).toBe('the app: test setup')
  expect((await tsugo(join(app, 'app/lib'), 'routes')).out).toBe('the app: routes')

  // A new app is not a part of this one.
  expect((await tsugo(app, 'new', '--help')).out).toStartWith('Usage: tsugo new <name>')
})

test('pnpm has a link to the command, and the command of the app does not start itself again', async () => {
  const app = await folderOf('linked')

  mkdirSync(join(app, 'node_modules/@tsugo'), { recursive: true })
  symlinkSync(join(place, 'global/node_modules/@tsugo/cli'), join(app, 'node_modules/@tsugo/cli'))

  expect(findOwnCommand(app, command)).toBeUndefined()
  expect(findOwnCommand(app, join(cli, 'bin/tsugo.mjs'))).toBe(command)
})

test('outside an app, it shows its help and its version, and says what is missing', async () => {
  const empty = await folderOf('empty')
  const cloned = await folderOf('cloned', { 'package.json': '{"dependencies":{"@tsugo/core":"1.0.0"}}' })
  const other = await folderOf('other', { 'package.json': '{"name":"other"}' })

  for (const args of [[], ['--help'], ['help']]) expect(await tsugo(empty, ...args)).toMatchObject({ out: expect.stringContaining('Usage: tsugo new <name>'), code: 0 })

  expect((await tsugo(empty, '--version')).out).toBe('0.0.0')

  for (const root of [empty, other]) expect(await tsugo(root, 'dev')).toEqual({ out: '', err: '✗ This folder has no tsugo app. To make one: tsugo new my-app', code: 1 })

  expect((await tsugo(cloned, 'dev')).err).toContain('The packages of this app are not installed')
})
