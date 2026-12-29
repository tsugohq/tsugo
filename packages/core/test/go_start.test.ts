import { afterAll, afterEach, expect, spyOn, test } from 'bun:test'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { createServer } from '@tsugo/core/adapters/server'
import { build } from '@tsugo/core/build/build'
import { packagesInC, whyWithoutC } from '@tsugo/core/build/cgo'
import { compileGo } from '@tsugo/core/build/go'
import { prepare } from '@tsugo/core/build/prepare'

import { exists, type Files, makeGoApp, page, removeApps, SECRET, SERVER, TSCONFIG } from '@test/app'

const closing: Array<() => unknown> = []

afterEach(async () => {
  for (const close of closing.splice(0)) await close()
})

afterAll(removeApps)

const answer = (body: string, imports = '') => `package actions

import (
${imports}
	"go.tsugo.dev/sdk"
)

func Text(_ *tsugo.Ctx[tsugo.None], _ tsugo.None) (string, error) {
	${body}
}
`

const base: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': SERVER,
  'app/views/index.tsx': page('home'),
  'app/actions/text.go': answer('return memory.Text, nil', '\t"example.com/app/app/models/memory"'),
  'app/models/memory/memory.go': 'package memory\n\nvar Text = "empty"\n',
}

const initializer = (name: string, body: string, imports = '') => `package initializers

import (
	"context"
${imports}
	"example.com/app/app/models/memory"
)

func ${name}(ctx context.Context) error {
	${body}
}
`

async function start(files: Files) {
  const root = await makeGoApp({ ...base, ...files })
  const { config, manifest, assets, entry, go } = await prepare(root)
  const { modules } = await import(entry)
  const server = await createServer({ modules, manifest, assets, config, go: go!.routes }, join(root, '.tsugo/go'), { ...process.env, SESSION_SECRET: SECRET })

  closing.push(async () => {
    await server.leave()
    await server.stop()
  })

  return { root, server, text: async () => (await server.fetch(new Request('http://localhost/text'))).json() }
}

test('initializers in Go run in order, before the first request', async () => {
  const { text } = await start({
    'config/initializers/1_second.go': initializer('Second', 'memory.Text += " one"\n\n\treturn nil'),
    'config/initializers/0_first.go': initializer('First', 'memory.Text = "ready"\n\n\treturn ctx.Err()'),
    'config/initializers/first_test.go': 'package initializers\n',
    'config/initializers/web.ts': 'export default () => {}',
  })

  expect(await text()).toBe('ready one')
}, 180000)

test('an error stops the start, with the name of the file', async () => {
  const files = { 'config/initializers/listener.go': initializer('Listener', 'return errors.New("no models in " + memory.Text)', '\t"errors"') }

  await expect(start(files)).rejects.toThrow('config/initializers/listener.go did not start: no models in empty')
}, 180000)

test.each([
  ['another function', { 'config/initializers/listener.go': 'package initializers\n\nfunc Start() {}\n' }, 'config/initializers/listener.go must have this function: func Listener(ctx context.Context) error'],
  ['no letter', { 'config/initializers/1.go': 'package initializers\n' }, 'so it needs a letter'],
  ['another shape', { 'config/initializers/listener.go': 'package initializers\n\nfunc Listener() {}\n' }, 'func(context.Context) error'],
  ['a static site', { 'config/initializers/listener.go': initializer('Listener', 'return nil'), 'tsugo.config.ts': SERVER.replace('server', 'static'), 'app/actions/text.go': undefined }, 'config/initializers/listener.go needs a server'],
])('the build stops: %s', async (_, files, message) => {
  const all = Object.fromEntries(Object.entries({ ...base, ...files }).filter(([, text]) => text !== undefined)) as Files

  await expect(build(await makeGoApp(all))).rejects.toThrow(message)
}, 180000)

const EXTENSION = process.platform === 'darwin' ? 'dylib' : 'so'

/** An app with a library in C that is only a binary, as the ones for a model. */
async function appInC() {
  const root = await makeGoApp({
    ...base,
    'app/actions/text.go': answer('return hello.Text(), nil', '\t"example.com/app/app/models/hello"'),
    'app/models/hello/hello.c.txt': 'const char *hello(void) { return "from C"; }',
    'app/models/hello/lib/.keep': '',
    'app/models/hello/hello.go': `package hello

// #cgo LDFLAGS: -L\${SRCDIR}/lib -lhello -Wl,-rpath,\${SRCDIR}/lib
// const char *hello(void);
import "C"

func Text() string { return C.GoString(C.hello()) }
`,
  })

  const name = `libhello.${EXTENSION}`
  const folder = join(root, 'app/models/hello')
  const made = Bun.spawnSync(['cc', '-shared', '-fPIC', '-x', 'c', join(folder, 'hello.c.txt'), '-o', join(folder, 'lib', name), ...(EXTENSION === 'dylib' ? ['-install_name', `@rpath/${name}`] : [])])

  expect(made.stderr.toString()).toBe('')

  return { root, name, folder }
}

test('a package in C needs no setting, and its library goes to out/lib', async () => {
  const { root, name, folder } = await appInC()

  await build(root)

  expect(await exists(root, `out/lib/${name}`)).toBe(true)

  // Another computer has only the folder out/.
  rmSync(join(folder, 'lib'), { recursive: true })

  const child = Bun.spawn([join(root, 'out/server')], { env: { ...process.env, SESSION_SECRET: SECRET, PORT: '0' }, stdout: 'pipe', stderr: 'pipe' })

  closing.push(async () => {
    child.kill()

    await child.exited
  })

  let printed = ''

  for await (const part of child.stdout) {
    printed += new TextDecoder().decode(part)

    if (printed.includes('http')) break
  }

  const address = /http:\/\/\S+/.exec(printed)![0]

  expect(await (await fetch(new URL('/text', address))).json()).toBe('from C')
}, 180000)

test('without a compiler for it, the message says what to do', async () => {
  const { root } = await appInC()
  const env = { ...process.env, CGO_ENABLED: undefined, CC: undefined }

  await prepare(root)

  expect(await packagesInC(root, '.tsugo/go/main.go', env)).toEqual([{ name: 'example.com/app/app/models/hello', libraries: [join(root, `app/models/hello/lib/libhello.${EXTENSION}`)] }])

  expect(await whyWithoutC(root, undefined, env)).toBeUndefined()
  expect(await whyWithoutC(root, 'linux-arm64', { ...env, CC: 'aarch64-linux-gnu-gcc' })).toContain('no C compiler (aarch64-linux-gnu-gcc). In Debian: apt-get install gcc libc6-dev')

  const target = process.arch === 'x64' ? 'linux-arm64' : 'linux-x64'

  await expect(compileGo(root, join(root, 'other/actions'), target)).rejects.toThrow('app/models/hello uses C. Only a computer of the same kind can compile that')
  expect(existsSync(join(root, 'other/lib'))).toBe(false)
}, 180000)

test('a package that also works without C only gives a warning', async () => {
  const root = await makeGoApp({
    ...base,
    'app/models/memory/memory.go': 'package memory\n\nvar Text = text()\n',
    'app/models/memory/with.go': '//go:build cgo\n\npackage memory\n\nimport "C"\n\nfunc text() string { return "with C" }\n',
    'app/models/memory/without.go': '//go:build !cgo\n\npackage memory\n\nfunc text() string { return "without C" }\n',
  })

  await prepare(root)

  const warn = spyOn(console, 'warn').mockImplementation(() => {})

  closing.push(() => warn.mockRestore())

  await compileGo(root, join(root, 'other/actions'), process.arch === 'x64' ? 'linux-arm64' : 'linux-x64')

  expect(warn.mock.calls.flat().join()).toContain('! The Go program is without C, and example.com/app/app/models/memory uses C.')
}, 180000)
