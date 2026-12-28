import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const file = join(import.meta.dir, '../bin/tsugo.mjs')
const folder = mkdtempSync(join(tmpdir(), 'tsugo-name-'))

afterAll(() => rmSync(folder, { recursive: true, force: true }))

const start = (program: string, ...args: string[]) => {
  const { exitCode, stdout, stderr } = Bun.spawnSync([program, file, ...args], { cwd: folder })

  return { exitCode, stdout: stdout.toString(), stderr: stderr.toString() }
}

test('makes an app, as @tsugo/cli does', async () => {
  expect(start(process.execPath, 'new', 'shop', '--skip-install')).toMatchObject({ exitCode: 0, stderr: '' })
  expect((await Bun.file(join(folder, 'shop/package.json')).json()).devDependencies).toHaveProperty('@tsugo/cli')
})

// Yarn starts the command with Node, and Node starts Bun.
test('works from Node, and gives the code of an error', () => {
  const { exitCode, stderr } = start('node', 'routes')

  expect(exitCode).toBe(1)
  expect(stderr).toContain('There is no tsugo.config.ts')
})
