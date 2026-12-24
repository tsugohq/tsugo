import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'

import type { BuildMetafile } from 'bun'

import { hasUseClient, ISLAND, SERVER } from '@tsugo/core/manifest/suffix'
import { closest, didYouMean } from '@tsugo/core/suggest'

type Alias = { start: string; end: string; folder: string }

const CODE = /\.[jt]sx?$/
const SUFFIX = /\.(client|web|server)$/
const SKIP = new Set(['node_modules', 'out', 'public'])

const LOCKS = { 'pnpm-lock.yaml': 'pnpm', 'bun.lock': 'bun', 'yarn.lock': 'yarn', 'package-lock.json': 'npm' }

/** The bundler says only that a name is wrong. This text says what is there. */
export function explainName(root: string, message: string, importer = root): string {
  const [, name] = /^Could not resolve: "([^]+?)"/.exec(message) ?? []

  if (name) return explainImport(root, name, importer)

  const [, file, wanted] = /^No matching export in "(.+)" for import "(.+)"$/.exec(message) ?? []

  // The bundler writes the path from the folder where the process started.
  return file ? explainExport(root, resolve(file.replace(/\?original$/, '')), wanted!) : message
}

/** The same help for a package that is outside the bundle. Gives nothing for an error of the code itself. */
export async function explainStart(root: string, message: string, { inputs }: BuildMetafile): Promise<string | undefined> {
  const importersOf = (isWanted: (path: string) => boolean) =>
    Object.entries(inputs).flatMap(([file, { imports }]) => (imports.some(({ path }) => isWanted(path)) ? [relative(root, resolve(file.replace(/\?original$/, '')))] : []))

  const [, name] = /^Cannot find (?:module|package) '([^']+)'/.exec(message) ?? []

  if (name) {
    // For a part that does not exist, the message can have only the name of the package.
    const paths = Object.values(inputs).flatMap(({ imports }) => imports.map(({ path }) => path))
    const missing = paths.find(path => (path === name || path.startsWith(`${name}/`)) && !resolvesTo(root, path))

    // Without an importer in the app, a package itself has the problem.
    return missing && `${importersOf(path => path === missing).join(', ')}: ${explainImport(root, missing, root)}`
  }

  const [, wanted, file] = /^Export named '([^']+)' not found in module '([^']+)'/.exec(message) ?? []

  if (!wanted) return undefined

  const owner = Object.values(inputs).flatMap(({ imports }) => imports.map(({ path }) => path)).find(path => resolvesTo(root, path, file!))
  const near = didYouMean(closest(wanted, Object.keys(await import(file!))).map(quoted))

  return owner && `${importersOf(path => path === owner).join(', ')}: "${owner}" does not export "${wanted}"${near}`
}

/** Without "file", any place is good. */
function resolvesTo(root: string, name: string, file?: string): boolean {
  try {
    const found = Bun.resolveSync(name, root)

    return !file || found === file
  } catch {
    return false
  }
}

function explainImport(root: string, name: string, importer: string): string {
  const aliases = aliasesOf(root)
  const alias = aliases.find(({ start, end }) => name.startsWith(start) && name.endsWith(end))

  if (name.startsWith('.')) return explainFile(root, name, resolve(dirname(importer), name), importer, aliases)

  if (alias) return explainFile(root, name, join(alias.folder, name.slice(alias.start.length, name.length - alias.end.length)), importer, aliases)

  if (/^[@~]?\//.test(name)) return `"${name}" is not a package, and tsconfig.json has no "paths" for it. Add: "paths": { "${name.split('/')[0]}/*": ["./app/*"] }`

  return explainPackage(root, name)
}

function explainFile(root: string, name: string, wanted: string, importer: string, aliases: Alias[]): string {
  const extension = CODE.test(wanted) || SUFFIX.test(wanted) ? '' : extname(wanted)
  const isRelative = name.startsWith('.')
  const folders = isRelative ? [join(root, relative(root, importer).split('/')[0]!)] : aliases.map(({ folder }) => folder)

  const isLive = ISLAND.test(importer) || (CODE.test(importer) && hasUseClient(readFileSync(importer, 'utf8')))

  const files = [...new Set(folders.flatMap(filesIn))].filter(file => {
    // The code of a .server.tsx file cannot go to the browser.
    if (file === importer || (isLive && SERVER.test(file))) return false

    return extension ? extname(file) === extension : CODE.test(file)
  })

  const nameOf = (file: string) => `"${isRelative ? relativeName(importer, file) : aliasName(aliases, file)}"`

  return `there is no file "${name}" (${relative(root, wanted)})${didYouMean(nearFiles(wanted, files).map(nameOf))}`
}

/** First the same name with another end, then the same name in another folder, then a name with other letters. */
function nearFiles(wanted: string, files: string[]): string[] {
  const keyOf = (file: string) => plain(file).toLowerCase()
  const key = keyOf(wanted)
  const beside = files.filter(file => dirname(plain(file)) === dirname(plain(wanted)))

  const same = files.filter(file => keyOf(file) === key)
  const moved = files.filter(file => basename(keyOf(file)) === basename(key))

  if (same.length) return same

  if (moved.length) return moved

  const nearIn = (list: string[], textOf: (file: string) => string) => {
    const near = closest(textOf(wanted), list.map(textOf))

    return list.filter(file => near.includes(textOf(file)))
  }

  const near = nearIn(beside, file => basename(plain(file)))

  return near.length ? near : nearIn(files, file => plain(file))
}

/** counter.web.tsx, counter.client and counter/index.ts are all "counter". */
const plain = (file: string) => withoutCode(file).replace(SUFFIX, '')

const withoutCode = (file: string) => file.replace(CODE, '').replace(/\/index$/, '')

function relativeName(importer: string, file: string): string {
  const name = relative(dirname(importer), withoutCode(file))

  return name.startsWith('.') ? name : `./${name}`
}

function aliasName(aliases: Alias[], file: string): string {
  const { start, end, folder } = aliases.find(({ folder }) => file.startsWith(`${folder}/`))!

  return start + relative(folder, withoutCode(file)) + end
}

function filesIn(folder: string): string[] {
  if (!existsSync(folder)) return []

  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    if (entry.isFile()) return [join(folder, entry.name)]

    return entry.isDirectory() && !entry.name.startsWith('.') && !SKIP.has(entry.name) ? filesIn(join(folder, entry.name)) : []
  })
}

function explainPackage(root: string, name: string): string {
  const parts = name.split('/')
  const owner = parts.slice(0, name.startsWith('@') ? 2 : 1).join('/')
  const folder = foldersAbove(root).map(folder => join(folder, 'node_modules', owner)).find(existsSync)

  if (folder) {
    const { exports } = readJson(join(folder, 'package.json')) as { exports?: unknown }
    const names = typeof exports === 'object' && exports !== null ? Object.keys(exports).filter(key => key.startsWith('./') && !key.includes('*')) : []

    return `the package "${owner}" has no "${name}"${didYouMean(closest(name, names.map(key => owner + key.slice(1))).map(quoted))}`
  }

  const { dependencies, devDependencies } = readJson(join(root, 'package.json')) as Record<string, Record<string, string> | undefined>
  const installed = Object.keys({ ...dependencies, ...devDependencies })
  const manager = Object.entries(LOCKS).find(([file]) => foldersAbove(root).some(folder => existsSync(join(folder, file))))?.[1] ?? 'pnpm'

  if (installed.includes(owner)) return `the package "${owner}" is in package.json, but it is not installed. Run: ${manager} install`

  // A package with a wrong name can be dangerous, so the command to install it comes only when no name is near.
  const near = didYouMean(closest(owner, installed).map(other => quoted(other + name.slice(owner.length))))

  return `the package "${owner}" is not installed${near || `. Run: ${manager} ${manager === 'npm' ? 'install' : 'add'} ${owner}`}`
}

function explainExport(root: string, file: string, wanted: string): string {
  const transpiler = new Bun.Transpiler({ loader: 'tsx' })
  const names = CODE.test(file) && existsSync(file) ? transpiler.scan(readFileSync(file, 'utf8')).exports : []
  const named = names.filter(name => name !== 'default')
  const path = relative(root, file)

  if (wanted === 'default') return `${path} has no default export${didYouMean(named.map(name => `import { ${name} }`))}`

  const near = closest(wanted, named).map(quoted)

  if (!near.length && names.includes('default')) return `${path} does not export "${wanted}", but it has a default export${didYouMean([`import ${wanted}`])}`

  const list = named.length ? `. It exports: ${named.join(', ')}` : ''

  return `${path} does not export "${wanted}"${didYouMean(near) || list}`
}

const quoted = (name: string) => `"${name}"`

function foldersAbove(folder: string): string[] {
  const parent = dirname(folder)

  return parent === folder ? [folder] : [folder, ...foldersAbove(parent)]
}

function aliasesOf(root: string): Alias[] {
  const { compilerOptions } = readJson(join(root, 'tsconfig.json')) as { compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } }
  const base = join(root, compilerOptions?.baseUrl ?? '.')

  return Object.entries(compilerOptions?.paths ?? {}).flatMap(([name, targets]) => {
    const [start, end] = name.split('*')

    // A name without "*" is one file, and not a folder.
    return end === undefined ? [] : targets.filter(target => target.endsWith('/*')).map(target => ({ start: start!, end, folder: join(base, target.slice(0, -2)) }))
  })
}

/** tsconfig.json can have comments. A file with a mistake must not hide the first error. */
function readJson(file: string): object {
  try {
    return Bun.JSONC.parse(readFileSync(file, 'utf8')) as object
  } catch {
    return {}
  }
}
