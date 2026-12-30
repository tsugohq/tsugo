import { basename, dirname, join } from 'node:path'

import { Glob } from 'bun'

import { agentsOf } from '@tsugo/cli/agents'
import type { Manager } from '@tsugo/cli/manager'
import { pick } from '@tsugo/cli/versions'
import type { Workspace } from '@tsugo/cli/workspace'

export type Options = { server: boolean; tailwind: boolean; docs: boolean; manager: Manager; workspace?: Workspace }

/**
 * Testing Library for React needs the one for the DOM, and does not bring it. Vitest also accepts Vite 7, and in a workspace it
 * can find the one of another app, so the app says which one it needs.
 */
export const TEST_PACKAGES = ['@testing-library/dom', '@testing-library/react', 'happy-dom', 'vite', 'vitest'] as const

/** @tsugo/plugins does not bring them, because most of the apps need no Tailwind. */
const TAILWIND_PACKAGES = ['@tailwindcss/node', '@tailwindcss/oxide', 'tailwindcss'] as const

/** Without --bun, Vitest runs in Node, and tsugo needs Bun. */
export const TEST_SCRIPTS = { 'test': 'bun --bun vitest run', 'test:watch': 'bun --bun vitest' }

const TEMPLATE = join(import.meta.dir, '../template')
const PLACEHOLDER = 'my-app'

/** npm does not put a .gitignore in a package, so these files have no dot in the template. */
const HIDDEN = ['gitignore', 'env.example']

/** All the files of a new app: name and text. */
export async function filesOf(name: string, options: Options): Promise<Record<string, string>> {
  const { server, tailwind, docs, manager, workspace } = options

  // A later folder replaces the files of an earlier one.
  const files = Object.assign({}, ...(await Promise.all(['base', ...(server ? ['server'] : []), ...(docs ? ['docs'] : [])].map(readFolder)))) as Record<string, string>

  // Git keeps a folder only if it has a file, so an empty one has .keep.
  for (const path of Object.keys(files)) {
    if (basename(path) === '.keep' && Object.keys(files).some(other => other !== path && dirname(other) === dirname(path))) delete files[path]
  }

  if (tailwind) files['app/site.css'] = `@import 'tailwindcss';\n\n${files['app/site.css']}`

  if (docs) files['app/views/index.tsx'] = files['app/views/index.tsx']!.replace('https://tsugo.dev/docs', '/docs')

  if (docs && server) files['app/views/_layout.tsx'] = files['app/views/_layout.tsx']!.replace("title: 'Messages' },\n", "title: 'Messages' },\n  { href: '/docs', title: 'Docs' },\n")

  if (server) Object.assign(files, { Dockerfile: dockerfile(name, options), ...(workspace ? { 'Dockerfile.dockerignore': ignoredIn(workspace) } : { '.dockerignore': 'node_modules\n.tsugo\nout\n.env*\n.git\n' }) })

  if (server && workspace) {
    files['compose.yml'] = files['compose.yml']!.replace('build: .', `build:\n      context: ${above(workspace)}\n      dockerfile: ${workspace.path}/Dockerfile`)
    files['README.md'] = files['README.md']!.replace('\nYou need [Bun]', `\nThis app is a part of a workspace, so its image needs the whole repository. Without Compose, run this in the root of the repository: \`${imageCommand(name, workspace)}\`.\n\nYou need [Bun]`)
  }

  // Yarn 2 and later make no node_modules without .yarnrc.yml, and Bun finds the packages there.
  // The empty lockfile tells Yarn that the app is not a part of a project above it.
  if (isNewYarn(manager)) {
    Object.assign(files, { '.yarnrc.yml': 'nodeLinker: node-modules\n', 'yarn.lock': '' })

    for (const path of ['.gitignore', '.dockerignore']) if (files[path]) files[path] += '.yarn/\n'
  }

  for (const [path, text] of Object.entries(files)) {
    files[path] = text.replaceAll(PLACEHOLDER, name).replaceAll('RUN_DEV', manager.run('dev')).replaceAll('RUN_BUILD', manager.run('build')).replaceAll('RUN_START', manager.run('start')).replaceAll('RUN_TEST', manager.run('test'))
  }

  return { ...files, 'AGENTS.md': agentsOf(name, options), 'package.json': `${JSON.stringify(await packageOf(name, options), null, 2)}\n`, 'tsugo.config.ts': configOf(name, options) }
}

/** Yarn 1 works as npm does. */
const isNewYarn = ({ name, version }: Manager) => name === 'yarn' && !version.startsWith('1.')

async function readFolder(folder: string) {
  const names = [...new Glob('**/*').scanSync({ cwd: join(TEMPLATE, folder), dot: true })].filter(name => !name.endsWith('.DS_Store'))
  const files = await Promise.all(names.map(async name => [HIDDEN.includes(name) ? `.${name}` : name, await Bun.file(join(TEMPLATE, folder, name)).text()] as const))

  return Object.fromEntries(files)
}

/** All the packages of tsugo have the same version. */
async function packageOf(name: string, { server, tailwind, docs, manager, workspace }: Options) {
  const { version } = await Bun.file(join(import.meta.dir, '../package.json')).json()

  return {
    name,
    private: true,
    type: 'module',

    // Yarn 1 and Yarn 4 are very different, so the app says which one it uses.
    ...(manager.name === 'yarn' ? { packageManager: `yarn@${manager.version}` } : {}),

    // In a workspace, Yarn 1 ignores a package without a version.
    ...(manager.name === 'yarn' && workspace ? { version: '0.0.0' } : {}),

    scripts: { dev: 'tsugo dev', build: 'tsugo build', start: 'tsugo start', ...(server ? { console: 'tsugo console' } : {}), ...TEST_SCRIPTS },

    dependencies: {
      '@tsugo/core': version,
      ...(server || tailwind || docs ? { '@tsugo/plugins': version } : {}),
      ...pick('react', 'react-dom', ...(server ? (['zod'] as const) : [])),
    },

    devDependencies: {
      '@tsugo/cli': version,
      ...pick(...TEST_PACKAGES, '@types/react', '@types/react-dom', ...(tailwind ? TAILWIND_PACKAGES : []), 'typescript'),
    },
  }
}

function configOf(name: string, { server, tailwind, docs }: Options): string {
  const names = server ? 'defineConfig, env' : 'defineConfig'
  const plugins = [server && 'turbo()', tailwind && 'tailwind()', docs && `docs({ brand: { name: '${name}' } })`].filter(Boolean)

  return [
    `import { ${names} } from '@tsugo/core'`,
    docs && `import { docs } from '@tsugo/plugins/docs'`,
    tailwind && `import { tailwind } from '@tsugo/plugins/tailwind'`,
    server && `import { turbo } from '@tsugo/plugins/turbo'`,
    '',
    'export default defineConfig({',
    `  name: '${name}',`,
    server ? `  url: env('APP_URL'),` : `  url: 'https://example.com',`,
    `  output: '${server ? 'server' : 'static'}',`,
    '  csp: true,',
    plugins.length > 0 && `  plugins: [${plugins.join(', ')}],`,
    '})',
    '',
  ]
    .filter(line => line !== false)
    .join('\n')
}

/** From the app to the root of the workspace: "../..". */
const above = ({ path }: Workspace) => path.split('/').map(() => '..').join('/')

const imageCommand = (name: string, { path }: Workspace) => `docker build -f ${path}/Dockerfile -t ${name} .`

/** Docker reads this file, and not the one of the root, because it has the name of the Dockerfile. The other packages also have files that must not go in. */
const ignoredIn = ({ path }: Workspace) => `**/node_modules\n**/.tsugo\n${path}/out\n**/.env*\n**/.git\n`

function dockerfile(name: string, { manager, workspace }: Options): string {
  const place = workspace ? `/app/${workspace.path}` : '/app'
  const isFiltered = workspace && manager.name === 'pnpm'

  const install = {
    pnpm: `RUN npm install --global pnpm@${manager.version}\n\nWORKDIR /app\nCOPY . .\nRUN pnpm install --frozen-lockfile${isFiltered ? ` --filter ${name}...` : ''}`,
    npm: 'WORKDIR /app\nCOPY . .\nRUN npm ci',
    yarn: `RUN npm install --global --force corepack && corepack enable\n\nWORKDIR /app\nCOPY . .\nRUN yarn install ${isNewYarn(manager) ? '--immutable' : '--frozen-lockfile'}`,
    bun: 'WORKDIR /app\nCOPY . .\nRUN bun install --frozen-lockfile',
  }

  const build = [
    isFiltered && '# The packages of the workspace that this app uses come first, if they have a build.',
    workspace && !isFiltered && `WORKDIR ${place}`,
    `RUN ${isFiltered ? `pnpm --filter ${name}... build` : manager.run('build')}`,
  ]

  const blocks = [
    ...(workspace ? [`# This image needs the whole repository. In its root: ${imageCommand(name, workspace)}`] : []),
    'FROM golang:1.27 AS go',
    `FROM oven/bun:${Bun.version}-slim AS bun`,
    'FROM node:24-slim AS build',
    'COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun',
    [
      '# Go downloads its modules over HTTPS, and this image has no certificates.',
      'COPY --from=go /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/',
      'COPY --from=go /usr/local/go /usr/local/go',
      'ENV PATH=$PATH:/usr/local/go/bin',
    ].join('\n'),
    install[manager.name],
    build.filter(Boolean).join('\n'),
    'FROM gcr.io/distroless/cc-debian12:nonroot',
    `WORKDIR /app\nCOPY --from=build ${place}/out ./`,
    '# It needs SESSION_SECRET, with 32 characters or more, and APP_URL, the public address: https://example.com\nEXPOSE 3000\nCMD ["./server"]',
  ]

  return `${blocks.join('\n\n')}\n`
}
