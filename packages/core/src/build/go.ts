import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'

import { Glob } from 'bun'

import type { GoRoute } from '@tsugo/core/bridge/types'
import { TsugoError } from '@tsugo/core/errors'
import type { ActionEntry, Manifest } from '@tsugo/core/manifest/scan'

const MODULE = 'go.tsugo.dev/sdk'
const FOLDER = 'node_modules/@tsugo/core/go'

/** All the code of the app can be Go, but not its packages or what the build makes. */
const OUTSIDE = /(^|\/)(node_modules|\.tsugo|out|\.git)\//

/** Without the folders of this computer in the program. */
const TRIMPATH = '-trimpath'

export type GoBuild = { binary: string; routes: GoRoute[] }

type Kept = { hash: string; routes: GoRoute[] }

/** The line of go.mod with a version. The line "replace" has the same name, but no version after it. */
const REQUIRED = /^\s*(require\s+)?go\.tsugo\.dev\/sdk\s+v/m

/** Compiles the Go actions, if there are some. Without a change in Go, it uses the last result. */
export async function buildGo(root: string, { actions }: Manifest, isDev = false): Promise<GoBuild | null> {
  const entries = actions.filter(({ go }) => go)

  if (!entries.length) return null

  // A build only reads the files of the app, because it can run in CI.
  if (isDev && !REQUIRED.test(await readMod(root))) await addModule(root)

  const folder = join(root, '.tsugo/go')
  const binary = join(folder, 'actions')
  const keep = Bun.file(join(folder, 'build.json'))

  await Bun.write(join(folder, 'main.go'), mainFile(await moduleOf(root), entries))

  const hash = await hashOf(root)
  const kept: Kept | null = existsSync(binary) && (await keep.exists()) ? await keep.json() : null

  if (kept?.hash === hash) return { binary, routes: kept.routes }

  // With the flag of compileGo, the build uses the packages that are ready, and does not compile all of them again.
  await compile(root, binary, isDev ? [] : [TRIMPATH])

  const list = join(folder, 'routes.json')
  const { err, code } = await run([binary, 'describe', list], root)

  if (code) throw new TsugoError(`The types of a Go action are not correct:\n  ${err.trim()}`)

  const routes = (await Bun.file(list).json()) as GoRoute[]

  await keep.write(JSON.stringify({ hash, routes } satisfies Kept))

  return { binary, routes }
}

/** Makes the program for the production, also for another computer: "linux-x64". */
export function compileGo(root: string, binary: string, target?: string): Promise<void> {
  const [os, arch] = target?.split('-') ?? []

  return compile(root, binary, [TRIMPATH, '-ldflags=-s -w'], os && arch ? { GOOS: os, GOARCH: arch === 'x64' ? 'amd64' : arch } : {})
}

async function compile(root: string, binary: string, flags: string[] = [], env: Record<string, string> = {}) {
  needGo()

  // Without cgo, the program works in an image without a C library.
  const { err, code } = await run(['go', 'build', ...flags, '-o', binary, '.tsugo/go/main.go'], root, { CGO_ENABLED: '0', ...process.env, ...env })

  if (code) throw new TsugoError(`The Go code does not compile:\n  ${err.trim().replaceAll('\n', '\n  ')}`)
}

async function run(command: string[], cwd: string, env: Record<string, string | undefined> = process.env) {
  const child = Bun.spawn(command, { cwd, env, stdout: 'ignore', stderr: 'pipe' })
  const [err, code] = await Promise.all([new Response(child.stderr).text(), child.exited])

  return { err, code }
}

function needGo() {
  if (!Bun.which('go')) throw new TsugoError('This app has Go actions, and Go is not installed: https://go.dev/dl')
}

async function readMod(root: string): Promise<string> {
  const file = Bun.file(join(root, 'go.mod'))

  return (await file.exists()) ? file.text() : ''
}

/** Makes go.mod, or adds the Go module of tsugo to the one that the app has. The app keeps it in Git. */
async function addModule(root: string) {
  needGo()

  const isNew = !existsSync(join(root, 'go.mod'))

  const steps = [
    // Without the second step, Go writes its exact version, and an image with an earlier one refuses the app.
    ...(isNew ? [['mod', 'init', `example.com/${basename(root).replaceAll(/[^\w.-]/g, '-')}`], ['mod', 'edit', '-go=1.27']] : []),
    ['mod', 'edit', `-require=${MODULE}@v0.0.0`, `-replace=${MODULE}=./${FOLDER}`],
    ['mod', 'tidy'],
  ]

  for (const step of steps) {
    const { err, code } = await run(['go', ...step], root)

    if (code) throw new TsugoError(`"go ${step.join(' ')}" failed:\n  ${err.trim().replaceAll('\n', '\n  ')}`)
  }
}

async function moduleOf(root: string): Promise<string> {
  const text = await readMod(root)
  const name = /^module\s+"?([^\s"]+)/m.exec(text)?.[1]

  if (name && REQUIRED.test(text)) return name

  throw new TsugoError(`This app has Go actions, and its go.mod does not have ${MODULE}. Run "tsugo dev" one time: it writes go.mod and go.sum. Then put the two files in Git.`)
}

/** Each folder of actions is one normal Go package. */
function mainFile(module: string, entries: ActionEntry[]): string {
  const packages = [...new Set(entries.map(({ file }) => file.slice(0, file.lastIndexOf('/'))))]
  const imports = packages.map((folder, i) => `\ta${i} ${JSON.stringify(`${module}/${folder}`)}`)

  const routes = entries.map(({ file, method, path, go }) => {
    const name = `a${packages.indexOf(file.slice(0, file.lastIndexOf('/')))}`

    return `\t\ttsugo.Action(${JSON.stringify(method)}, ${JSON.stringify(path)}, ${name}.${go}),`
  })

  return `// Code generated by tsugo. DO NOT EDIT.

package main

import (
\t"${MODULE}"

${imports.join('\n')}
)

func main() {
\ttsugo.Run(
${routes.join('\n')}
\t)
}
`
}

/** Go is slow to start when nothing changed, so tsugo looks at the files itself. */
async function hashOf(root: string): Promise<string> {
  const own = [...new Glob('**/*.go').scanSync(root)].filter(file => !OUTSIDE.test(file) && !file.endsWith('_test.go'))
  const library = [...new Glob('**/*.{go,mod}').scanSync(join(root, FOLDER))].map(file => `${FOLDER}/${file}`)
  const files = [...own, ...library, 'go.mod', 'go.sum', '.tsugo/go/main.go'].sort()
  const hash = new Bun.CryptoHasher('sha256')

  for (const name of files) {
    const file = Bun.file(join(root, name))

    hash.update(`${name}\n`)

    if (await file.exists()) hash.update(await file.arrayBuffer())
  }

  return hash.digest('hex')
}
