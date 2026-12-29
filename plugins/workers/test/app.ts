import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const folder = join(import.meta.dir, '.tmp')

export const removeApps = () => rmSync(folder, { recursive: true, force: true })

export type Files = Record<string, string>

const TSCONFIG = JSON.stringify({ compilerOptions: { strict: true, noUncheckedIndexedAccess: true, module: 'esnext', moduleResolution: 'bundler', target: 'esnext', lib: ['esnext', 'dom'], jsx: 'react-jsx', skipLibCheck: true, allowImportingTsExtensions: true, noEmit: true, types: ['bun'], paths: { '@/*': ['./app/*'] } } })

/** The files of an example: a block of code that starts with its name. */
export async function readExamples(): Promise<Files> {
  const text = await Bun.file(`${import.meta.dir}/../README.md`).text()

  return Object.fromEntries([...text.matchAll(/```ts\n\/\/ (\S+)\n([^]*?)```/g)].map(([, name, code]) => [name!, code!]))
}

/** The app is inside the package, so that it finds the packages. */
export async function makeApp(files: Files): Promise<string> {
  mkdirSync(folder, { recursive: true })

  const root = mkdtempSync(join(folder, 'app-'))

  await writeFiles(root, { 'tsconfig.json': TSCONFIG, 'app/views/index.tsx': 'export default () => <p>home</p>', ...files })

  return root
}

export async function writeFiles(root: string, files: Files) {
  await Promise.all(Object.entries(files).map(([name, text]) => Bun.write(join(root, name), text)))
}
