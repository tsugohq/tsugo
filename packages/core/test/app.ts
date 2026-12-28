import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { build } from '@tsugo/core/build/build'

/** One folder for each process, so that the files can run at the same time: bun test --parallel. */
const folder = join(import.meta.dir, '.tmp', String(process.pid))

export const CONFIG = `
import { defineConfig } from '@tsugo/core'

export default defineConfig({ name: 'Test', url: 'https://example.com' })
`

export const SERVER = CONFIG.replace('})', ", output: 'server' })")

export const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, module: 'esnext', moduleResolution: 'bundler', target: 'esnext', lib: ['esnext', 'dom'], jsx: 'react-jsx', skipLibCheck: true, allowImportingTsExtensions: true, noEmit: true, types: ['bun'], paths: { '@/*': ['./app/*'] } },
})

export const SECRET = 'a-secret-of-32-characters-or-more!'

/** A page that shows only a text. */
export const page = (text: string) => `export default () => <p>${text}</p>`

/** The file config/routes.ts, with these lines: post('/in', 'in'). */
export const routesFile = (...lines: string[]) => `import { routes } from '@tsugo/core'\n\nexport default routes(({ get, post, put, patch, destroy }) => {\n  ${lines.join('\n  ')}\n})\n`

export type Files = Record<string, string>

/** Writes an app in a new folder. It is inside the package, so that it finds "@tsugo/core" and React. */
export async function makeApp(files: Files): Promise<string> {
  mkdirSync(folder, { recursive: true })

  const root = mkdtempSync(join(folder, 'app-'))

  await writeFiles(root, { 'tsugo.config.ts': CONFIG, ...files })

  return root
}

export async function writeFiles(root: string, files: Files) {
  await Promise.all(Object.entries(files).map(([name, text]) => Bun.write(join(root, name), text)))
}

/** Builds a static app, and gives its pages. */
export async function buildStatic(root: string) {
  const result = await build(root)

  if (result.output !== 'static') throw new Error('The output is not static')

  return result
}

export const read = (root: string, name: string) => Bun.file(join(root, name)).text()

export const exists = (root: string, name: string) => Bun.file(join(root, name)).exists()

export function removeApps() {
  rmSync(folder, { recursive: true, force: true })
}

const library = join(import.meta.dir, '..')

/** An app with Go actions, and the module of this repository. */
export async function makeGoApp(files: Files): Promise<string> {
  const required = (await Bun.file(join(library, 'go/go.mod')).text()).replace(/^module.*\n\ngo.*\n/, '')

  const root = await makeApp({
    'go.mod': `module example.com/app\n\ngo 1.27\n\nrequire go.tsugo.dev/sdk v0.0.0\n\nreplace go.tsugo.dev/sdk => ./node_modules/@tsugo/core/go\n${required}`,
    'go.sum': await Bun.file(join(library, 'go/go.sum')).text(),
    'node_modules/@tsugo/.keep': '',
    ...files,
  })

  symlinkSync(library, join(root, 'node_modules/@tsugo/core'))

  return root
}
