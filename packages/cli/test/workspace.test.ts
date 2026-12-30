import { afterAll, afterEach, beforeEach, expect, type Mock, spyOn, test } from 'bun:test'
import { chmodSync, existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { managerOf } from '@tsugo/cli/manager'
import { runNew } from '@tsugo/cli/new'
import { workspaceOf } from '@tsugo/cli/workspace'

// Outside the repository, which is a workspace too.
const folder = realpathSync(mkdtempSync(join(tmpdir(), 'tsugo-workspace-')))
const { PATH = '' } = process.env

let log: Mock<typeof console.log>

beforeEach(() => {
  log = spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => log.mockRestore())

afterAll(() => rmSync(folder, { recursive: true, force: true }))

const agent = (text: string, path = PATH) => ({ PATH: path, npm_config_user_agent: `${text} node/v24.0.0 darwin arm64` })
const read = (...path: string[]) => Bun.file(join(...path)).text()

async function repository(files: Record<string, string>) {
  const root = mkdtempSync(join(folder, 'repo-'))

  await Promise.all(Object.entries(files).map(([name, text]) => Bun.write(join(root, name), text)))

  return root
}

const inPackage = (workspaces: unknown) => ({ 'package.json': JSON.stringify({ name: 'root', workspaces }) })

test.each([
  ['pnpm/12.8.1', { 'pnpm-workspace.yaml': 'packages:\n  - apps/*\n' }, true],
  ['pnpm/12.8.1', { 'pnpm-workspace.yaml': "packages:\n  - './apps/**/'\n" }, true],
  ['pnpm/12.8.1', { 'pnpm-workspace.yaml': "packages:\n  - apps/*\n  - '!apps/shop'\n" }, false],
  ['pnpm/12.8.1', { 'pnpm-workspace.yaml': 'packages:\n  - packages/*\n' }, false],
  ['pnpm/12.8.1', { 'pnpm-workspace.yaml': '' }, false],
  ['pnpm/12.8.1', inPackage(['apps/*']), false],
  ['npm/12.0.0', inPackage(['apps/*']), true],
  ['npm/12.0.0', { ...inPackage(['apps/*']), 'apps/package.json': '{}' }, true],
  ['npm/12.0.0', inPackage(undefined), false],
  ['bun/1.4.5', inPackage(['apps/shop']), true],
  ['yarn/1.22.22', inPackage({ packages: ['apps/*'] }), true],
  ['yarn/1.22.22', inPackage({ nohoist: ['a'] }), false],
  ['yarn/4.19.0', inPackage(['apps/*']), false],
])('%s with %j: a part of the workspace is %p', async (manager, files, isPart) => {
  const root = await repository(files)

  expect(workspaceOf(join(root, 'apps/shop'), managerOf(agent(manager)))).toEqual(isPart ? { root, path: 'apps/shop' } : undefined)
})

test.each([
  ['pnpm/12.8.1', { 'pnpm-workspace.yaml': 'packages:\n  - apps/*\n' }, 'RUN pnpm install --frozen-lockfile --filter shop...\n', 'RUN pnpm --filter shop... build\n'],
  ['npm/12.0.0', inPackage(['apps/*']), 'RUN npm ci\n', 'WORKDIR /app/apps/shop\nRUN npm run build\n'],
])('%s: the image of an app in a workspace starts from the root', async (manager, files, install, build) => {
  const root = await repository(files)

  await runNew(['apps/shop', '--skip-install'], root, agent(manager))

  const app = join(root, 'apps/shop')
  const dockerfile = await read(app, 'Dockerfile')

  for (const text of [install, build, 'COPY --from=build /app/apps/shop/out ./\n', '# This image needs the whole repository. In its root: docker build -f apps/shop/Dockerfile -t shop .\n']) expect(dockerfile).toContain(text)

  // Docker takes the file with the name of the Dockerfile, and the secrets of the other packages stay out.
  expect(await read(app, 'Dockerfile.dockerignore')).toBe('**/node_modules\n**/.tsugo\napps/shop/out\n**/.env*\n**/.git\n')
  expect(existsSync(join(app, '.dockerignore'))).toBe(false)
  expect(await read(app, 'compose.yml')).toContain('    build:\n      context: ../..\n      dockerfile: apps/shop/Dockerfile\n')
  expect(await read(app, 'README.md')).toContain('`docker build -f apps/shop/Dockerfile -t shop .`')
})

test('outside a workspace, the app has its own image, and a static site has none', async () => {
  const root = await repository({ 'pnpm-workspace.yaml': 'packages:\n  - apps/*\n' })

  await runNew(['shop', '--skip-install'], root, agent('pnpm/12.8.1'))
  await runNew(['apps/site', '--static', '--skip-install'], root, agent('pnpm/12.8.1'))

  expect(await read(root, 'shop/Dockerfile')).toContain('RUN pnpm build\n')
  expect(await read(root, 'shop/compose.yml')).toContain('    build: .\n')
  expect(await read(root, 'shop/.dockerignore')).toContain('.env*\n')
  expect(await read(root, 'shop/README.md')).not.toContain('workspace')
  expect(existsSync(join(root, 'apps/site/Dockerfile'))).toBe(false)
  expect(existsSync(join(root, 'apps/site/Dockerfile.dockerignore'))).toBe(false)
  expect(await read(root, 'apps/site/README.md')).not.toContain('docker')
})

test('Yarn 1 needs a version in each package, and go.mod finds the packages in the root', async () => {
  const root = await repository({
    ...inPackage(['apps/*']),
    'bin/yarn': '#!/bin/sh\nmkdir -p ../../node_modules/@tsugo/core/go\n',
    'bin/go': '#!/bin/sh\ngrep replace go.mod > tidy\n',
  })

  for (const name of ['yarn', 'go']) chmodSync(join(root, 'bin', name), 0o755)

  await runNew(['apps/shop'], root, agent('yarn/1.22.22', `${join(root, 'bin')}:${PATH}`))

  expect(JSON.parse(await read(root, 'apps/shop/package.json')).version).toBe('0.0.0')
  expect(await read(root, 'apps/shop/tidy')).toBe('replace go.tsugo.dev/sdk => ../../node_modules/@tsugo/core/go\n')
})
