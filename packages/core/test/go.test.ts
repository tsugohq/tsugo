import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test'
import { rmSync, statSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { createDev, type DevEvent } from '@tsugo/core/adapters/dev'
import { createServer } from '@tsugo/core/adapters/server'
import { createBridge } from '@tsugo/core/bridge/process'
import { typeText } from '@tsugo/core/bridge/types'
import { build } from '@tsugo/core/build/build'
import { checkTypes } from '@tsugo/core/build/check'
import { compileGo } from '@tsugo/core/build/go'
import { prepare } from '@tsugo/core/build/prepare'
import { runRoutes } from '@tsugo/core/cli/routes'
import { goPath, readGo } from '@tsugo/core/manifest/go'

import { exists, type Files, makeApp, page, read, removeApps, SECRET, SERVER, TSCONFIG, writeFiles } from '@test/app'

const library = join(import.meta.dir, '..')
const closing: Array<() => unknown> = []

afterEach(async () => {
  for (const close of closing.splice(0)) await close()
})

afterAll(removeApps)

const base: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': SERVER.replace('})', ', settings: { key: "the-key", other: "secret" } })'),
  'app/types.d.ts': 'declare namespace Tsugo {\n  interface Session { id: string }\n}',
  'app/hooks/account.ts': `
    import type { Context } from '@tsugo/core'
    export const before = [({ session }: Context) => {
      const id = session.get('id')
      return id ? { user: { id, password: 'HIDDEN', since: new Date(0) } } : Response.json({ ok: false }, { status: 401 })
    }]
  `,
  'app/actions/in.ts': 'import type { Action } from "@tsugo/core"\nexport default ({ session }: Action) => { session.set("id", "ana") }',
  'app/views/index.tsx': `
    import type { Load, Page } from '@tsugo/core'
    export async function load({ call }: Load) {
      const report = await call('/account/report', { month: '2026-01' })
      return { total: report.ok ? report.data.total.toFixed(1) : report.status }
    }
    export default ({ total }: Page<typeof load>) => <p>{'Total ' + total}</p>
  `,
}

/** The same action, one time in each language. */
const inTypeScript: Files = {
  'app/actions/account/report.ts': `
    import { type Action, invalid, notFound, redirect } from '@tsugo/core'
    import { z } from 'zod'
    export const schema = z.object({ month: z.string().length(7), size: z.coerce.number().int().optional() })
    export default function report({ user, input, settings }: Action<typeof schema, '/account'>) {
      if (input.month === 'missing') return notFound()
      if (input.month === 'goaway!') return redirect('/other', 303)
      if (input.month === 'closed!') return invalid({ month: ['is closed'] })
      if (input.month === 'failure') throw new Error('no database')
      return { total: 42 + (input.size ?? 0), user: user.id, key: settings.key, tags: [] as string[] }
    }
  `,
}

const REPORT = `package account

import (
	"errors"

	"go.tsugo.dev/sdk"
)

type ReportContext struct {
	User struct {
		ID string \`json:"id"\`
	} \`json:"user"\`

	Settings struct {
		Key string \`json:"key"\`
	} \`json:"settings"\`
}

type ReportInput struct {
	Month string \`json:"month" validate:"len=7"\`
	Size  int    \`json:"size,omitzero"\`
}

type ReportOutput struct {
	Total int      \`json:"total"\`
	User  string   \`json:"user"\`
	Key   string   \`json:"key"\`
	Tags  []string \`json:"tags"\`
}

func Report(c *tsugo.Ctx[ReportContext], in ReportInput) (out ReportOutput, err error) {
	switch in.Month {
	case "missing":
		return out, tsugo.ErrNotFound
	case "goaway!":
		return out, tsugo.Redirect("/other")
	case "closed!":
		return out, tsugo.Errors{"month": {"is closed"}}
	case "failure":
		return out, errors.New("no database")
	}

	return ReportOutput{Total: 42 + in.Size, User: c.Values.User.ID, Key: c.Values.Settings.Key}, nil
}
`

const inGo: Files = { 'app/actions/account/report.go': REPORT }

async function goApp(files: Files) {
  const required = (await Bun.file(join(library, 'go/go.mod')).text()).replace(/^module.*\n\ngo.*\n/, '')

  const root = await makeApp({
    ...base,
    'go.mod': `module example.com/app\n\ngo 1.27\n\nrequire go.tsugo.dev/sdk v0.0.0\n\nreplace go.tsugo.dev/sdk => ./node_modules/@tsugo/core/go\n${required}`,
    'go.sum': await Bun.file(join(library, 'go/go.sum')).text(),
    'node_modules/@tsugo/.keep': '',
    ...files,
  })

  symlinkSync(library, join(root, 'node_modules/@tsugo/core'))

  return root
}

async function serve(root: string) {
  const { config, manifest, assets, entry, go } = await prepare(root)
  const { modules } = await import(entry)

  // The program of the build has the same name, in the folder that createServer receives.
  const server = await createServer({ modules, manifest, assets, config, go: go?.routes }, join(root, '.tsugo/go'), { ...process.env, SESSION_SECRET: SECRET })

  closing.push(server.stop)

  const ask = (path: string, init: RequestInit = {}, cookie = '') => server.fetch(new Request(`https://example.com${path}`, { ...init, headers: { ...init.headers, cookie } }))
  const cookie = (await ask('/in', { method: 'POST' })).headers.getSetCookie()[0]!.split(';')[0]!
  const post = (path: string, body: unknown, user = cookie) => ask(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }, user)

  return { ask, post, cookie }
}

/** Runs the function, and gives what it writes in the log. */
async function logOf(run: () => Promise<unknown>) {
  const log = spyOn(console, 'error').mockImplementation(() => {})

  await run()

  const text = log.mock.calls.flat().join(' ')

  log.mockRestore()

  return text
}

describe.each([['TypeScript', inTypeScript], ['Go', inGo]])('the same app with the action in %s', (_, files) => {
  test('hooks, input, answers, the page and the types are the same', async () => {
    const root = await goApp(files)
    const { ask, post, cookie } = await serve(root)

    // The hooks and the check of the origin protect it.
    expect((await post('/account/report', { month: '2026-01' }, '')).status).toBe(401)
    expect((await ask('/account/report', { method: 'POST', headers: { origin: 'https://evil.com' } }, cookie)).status).toBe(403)
    expect((await ask('/account/report', {}, cookie)).status).toBe(405)

    // The input.
    expect(await (await post('/account/report', { month: '2026-01', size: 1 })).json()).toEqual({ total: 43, user: 'ana', key: 'the-key', tags: [] })
    expect(await (await ask('/account/report', { method: 'POST', body: new URLSearchParams({ month: '2026-01', size: '2' }) }, cookie)).json()).toMatchObject({ total: 44 })

    const wrong = await post('/account/report', { month: 'x', size: 'x' })

    expect([wrong.status, Object.keys((await wrong.json()).errors)]).toEqual([422, ['month', 'size']])
    expect((await post('/account/report', {})).status).toBe(422)
    expect((await ask('/account/report', { method: 'POST', body: '{', headers: { 'content-type': 'application/json' } }, cookie)).status).toBe(400)

    // The answers.
    const away = await post('/account/report', { month: 'goaway!' })
    const form = { method: 'POST', body: new URLSearchParams({ month: 'closed!' }), headers: { accept: 'text/html', referer: 'https://example.com/form', host: 'example.com' } }

    expect((await post('/account/report', { month: 'missing' })).status).toBe(404)
    expect([away.status, away.headers.get('location')]).toEqual([303, '/other'])
    expect(await (await post('/account/report', { month: 'closed!' })).json()).toEqual({ ok: false, errors: { month: ['is closed'] } })
    expect((await ask('/account/report', form, cookie)).headers.get('location')).toBe('/form')

    const log = await logOf(async () => {
      const failure = await post('/account/report', { month: 'failure' })

      expect([failure.status, await failure.text()]).toEqual([500, '{"ok":false,"errors":{}}'])
    })

    expect(log).toContain('no database')

    // The page calls it, and does not know the language.
    expect(await (await ask('/', {}, cookie)).text()).toContain('Total 42.0')
    expect(await (await ask('/')).text()).toContain('Total 401')

    await checkTypes(root)
  }, 180000)
})

test('parameters, other methods, another package and an open origin', async () => {
  const root = await goApp({
    'app/views/index.tsx': page('home'),
    'app/hooks/account.ts': 'export const before = [({ session }) => session.get("id") ? { user: { id: session.get("id") } } : new Response(null, { status: 401 })]',
    'app/lib/names/names.go': 'package names\n\nfunc Of(id string) string { return "order " + id }\n',
    'app/lib/names/names_test.go': 'package names\n\nfunc broken( {\n',
    'app/actions/orders/id_/index.go': `package order

import (
	"example.com/app/app/lib/names"
	"go.tsugo.dev/sdk"
)

type Params struct {
	Params struct {
		ID string \`json:"id"\`
	} \`json:"params"\`
}

type Filter struct {
	Page int      \`json:"page,omitzero"\`
	Tags []string \`json:"tags,omitzero"\`
}

type Order struct {
	Name string   \`json:"name"\`
	Page int      \`json:"page"\`
	Tags []string \`json:"tags"\`
}

//tsugo:origin any

func GetIndex(c *tsugo.Ctx[Params], in Filter) (Order, error) {
	return Order{names.Of(c.Values.Params.ID), in.Page, in.Tags}, nil
}

func DeleteIndex(*tsugo.Ctx[tsugo.None], tsugo.None) (tsugo.None, error) { return tsugo.None{}, nil }
`,
    'app/actions/account/all.go': 'package account\n\nimport "go.tsugo.dev/sdk"\n\nfunc All(*tsugo.Ctx[tsugo.None], tsugo.None) (map[string]*int, error) { return nil, nil }\n',
  })

  const { ask, cookie } = await serve(root)

  expect(await (await ask('/orders/a%20b?page=2&tags=x')).json()).toEqual({ name: 'order a b', page: 2, tags: ['x'] })
  expect((await ask('/orders/1', { method: 'DELETE', headers: { origin: 'https://other.com' } })).status).toBe(204)
  expect(await (await ask('/account/all', { method: 'POST' }, cookie)).json()).toEqual({})

  const files = new FormData()

  files.set('file', new File(['x'], 'x.txt'))

  expect(await (await ask('/account/all', { method: 'POST', body: files }, cookie)).json()).toEqual({ ok: false, errors: { file: ['A Go action cannot receive a file'] } })

  const types = await read(root, '.tsugo/types.d.ts')

  expect(types).toContain('"GET /orders/:id": { input: { "page"?: number; "tags"?: Array<string> }; output: { "name": string; "page": number; "tags": Array<string> } }')
  expect(types).toContain('"DELETE /orders/:id": { input: undefined; output: undefined }')
  expect(types).toContain('"/account/all": { input: undefined; output: Record<string, (number | null)> }')

  const lines: string[] = []
  const log = spyOn(console, 'log').mockImplementation(line => void lines.push(line))

  await runRoutes(root)

  log.mockRestore()

  expect(lines).toContain('GET     /orders/:id   app/actions/orders/id_/index.go')
  expect(lines).toContain('POST    /account/all  app/actions/account/all.go       hooks/account')
}, 180000)

test('only the declared fields go to Go, and never the key of the sessions', async () => {
  const root = await goApp(inGo)
  const { go } = await prepare(root)
  const sent: string[] = []
  const { goAction } = await import('@tsugo/core/bridge/action')

  const run = goAction(go!.routes.find(({ name }) => name === 'POST /account/report')!, async (_, body) => {
    sent.push(body)

    return new Response(null, { status: 204 })
  })

  await run({ request: new Request('https://a.com', { method: 'POST' }), user: { id: 'ana', password: 'HIDDEN' }, settings: { key: 'k', other: 'secret' }, session: { a: 1 } })

  expect(JSON.parse(sent[0]!)).toEqual({ context: { user: { id: 'ana' }, settings: { key: 'k' } }, input: {}, text: true })

  // A program that writes its environment in place of an answer.
  await writeFiles(root, { 'env.sh': '#!/bin/sh\nenv > "$(dirname "$0")/env.txt"\nexit 7\n' })
  await Bun.$`chmod +x ${root}/env.sh`

  const bridge = createBridge(join(root, 'env.sh'), { SESSION_SECRET: SECRET, DATABASE_URL: 'postgres://x' })

  await expect(bridge.start()).rejects.toThrow('The Go program stopped when it started (code 7)')
  await bridge.close()

  expect(await read(root, 'env.txt')).toContain('DATABASE_URL=postgres://x')
  expect(await read(root, 'env.txt')).not.toContain('SESSION_SECRET')
  await expect(bridge.send('x', '', new AbortController().signal)).rejects.toThrow('is closed')
}, 180000)

test('a Go program that stops starts again with the next request', async () => {
  const root = await goApp({
    ...inGo,
    'app/actions/stop.go': 'package actions\n\nimport (\n\t"os"\n\n\t"go.tsugo.dev/sdk"\n)\n\nfunc Stop(*tsugo.Ctx[tsugo.None], tsugo.None) (tsugo.None, error) {\n\tos.Exit(3)\n\n\treturn tsugo.None{}, nil\n}\n',
  })

  const { ask, post } = await serve(root)

  for (let i = 0; i < 10; i++) {
    await logOf(async () => expect((await ask('/stop', { method: 'POST' })).status).toBe(500))

    const answers = await Promise.all([1, 2, 3].map(() => post('/account/report', { month: '2026-01' })))

    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200])
  }
}, 180000)

test('dev compiles Go only when a Go file changes, and shows a mistake', async () => {
  const root = await goApp(inGo)
  const events: DevEvent[] = []
  const dev = await createDev(root, event => events.push(event))

  closing.push(dev.close)

  const text = async (path: string, init?: RequestInit) => (await dev.fetch(new Request(`http://localhost${path}`, init))).text()
  const time = () => statSync(join(root, '.tsugo/go/actions')).mtimeMs

  const change = async (files: Files, wanted: () => Promise<boolean>) => {
    await writeFiles(root, files)

    for (let i = 0; i < 500 && !(await wanted()); i++) await Bun.sleep(20)

    expect(await wanted()).toBe(true)
  }

  const cookie = (await dev.fetch(new Request('http://localhost/in', { method: 'POST' }))).headers.getSetCookie()[0]!.split(';')[0]!
  const before = time()

  expect(await text('/', { headers: { cookie } })).toContain('Total 42.0')

  await change({ 'app/views/index.tsx': base['app/views/index.tsx']!.replace('Total', 'Sum') }, async () => (await text('/', { headers: { cookie } })).includes('Sum 42.0'))

  expect(time()).toBe(before)

  await change({ 'app/actions/account/report.go': REPORT.replace('Total: 42', 'Total: 50') }, async () => (await text('/', { headers: { cookie } })).includes('Sum 50.0'))

  expect(time()).toBeGreaterThan(before)

  await change({ 'app/actions/account/report.go': REPORT.replace('Total: 42', 'Totl: 42') }, async () => (await text('/')).includes('unknown field Totl'))
  await change({ 'app/actions/account/report.go': REPORT }, async () => (await text('/', { headers: { cookie } })).includes('Sum 42.0'))
}, 180000)

test('the build puts the Go program next to the server, also for another computer', async () => {
  const root = await goApp(inGo)

  await build(root)

  expect(await exists(root, 'out/server')).toBe(true)
  expect(await exists(root, 'out/actions')).toBe(true)

  await compileGo(root, join(root, 'other'), 'linux-x64')

  // The start of a Linux program for x64.
  const bytes = new Uint8Array(await Bun.file(join(root, 'other')).slice(0, 20).arrayBuffer())

  expect([bytes.subarray(1, 4).toString(), bytes[18]]).toEqual(['69,76,70', 62])
}, 180000)

test('an app without Go files does not need Go', async () => {
  const root = await makeApp({ ...base, ...inTypeScript })
  const which = spyOn(Bun, 'which').mockReturnValue(null)

  await build(root)

  which.mockRestore()

  expect(await exists(root, '.tsugo/go/main.go')).toBe(false)
  expect(await exists(root, 'out/actions')).toBe(false)
}, 180000)

const refused: Array<[string, Files, string]> = [
  ['the code does not compile', { 'app/actions/account/report.go': REPORT.replace('errors.New', 'errors.Now') }, 'app/actions/account/report.go:40:22: undefined: errors.Now'],
  ['the function has another shape', { 'app/actions/x.go': 'package actions\n\nimport _ "go.tsugo.dev/sdk"\n\nfunc X() {}\n' }, 'The Go code does not compile'],
  ['the hooks do not give a value', { 'app/actions/account/report.go': REPORT.replace('json:"user"', 'json:"person"') }, 'app/actions/account/report.go: error TS2322'],
  ['the hooks give another type', { 'app/actions/account/report.go': REPORT.replace('ID string', 'ID int') }, 'app/actions'],
  ['a setting does not exist', { 'app/actions/account/report.go': REPORT.replaceAll('json:"key"', 'json:"keey"') }, 'keey'],
  ['the page uses a value that Go does not send', { 'app/actions/account/report.go': REPORT.replace('json:"total"', 'json:"sum"') }, "Property 'total' does not exist"],
  ['a wrong rule', { 'app/actions/account/report.go': REPORT.replace('len=7', 'length=7') }, "The types of a Go action are not correct:\n  POST /account/report: Undefined validation function 'length'"],
  ['a go.mod without tsugo', { 'go.mod': 'module example.com/x\n' }, 'Run "tsugo dev" one time'],
  ['a file without the import', { 'app/actions/x.go': 'package actions\n\nfunc X() {}\n' }, 'app/actions/x.go must have this import: import "go.tsugo.dev/sdk"'],
  ['two files for one address', { ...inTypeScript }, 'Two files have the address /account/report'],
  ['a static site', { 'tsugo.config.ts': SERVER.replace('server', 'static') }, 'app/actions/account/report.go needs'],
]

test.each(refused)('the build stops: %s', async (_, files, message) => {
  await expect(build(await goApp({ ...inGo, ...files }))).rejects.toThrow(message)
}, 180000)

test.each([
  ['makes go.mod', undefined, 'module example.com/app-'],
  ['adds tsugo to go.mod', 'module example.com/mine\n\ngo 1.27\n', 'module example.com/mine\n'],
])('dev %s, and the build then uses it', async (_, mod, name) => {
  const root = await goApp(inGo)

  rmSync(join(root, 'go.mod'))
  rmSync(join(root, 'go.sum'))

  if (mod) await writeFiles(root, { 'go.mod': mod })

  const dev = await createDev(root, () => {})
  const { status } = await dev.fetch(new Request('http://localhost/'))

  await dev.close()
  await build(root)

  expect(status).toBe(200)
  expect(await read(root, 'go.mod')).toStartWith(name)
  expect(await read(root, 'go.mod')).toContain('\ngo 1.27\n')
  expect(await exists(root, 'go.sum')).toBe(true)
  expect(await exists(root, 'out/actions')).toBe(true)
}, 180000)

test('the build stops when Go is not installed', async () => {
  const which = spyOn(Bun, 'which').mockReturnValue(null)

  await expect(build(await goApp(inGo))).rejects.toThrow('Go is not installed')

  which.mockRestore()
})

test('finds the functions of a Go file', () => {
  const sdk = 'import "go.tsugo.dev/sdk"\n'
  const names = (file: string, source: string) => readGo(file, sdk + source).functions.map(({ name }) => name)

  expect(names('app/actions/sign-in.go', 'func SignIn(c')).toEqual(['SignIn'])
  expect(names('app/actions/id_.go', 'func GetId(c\nfunc Id(c\nfunc (x X) PutId(c\n/*\nfunc PatchId(c\n*/\nvar a = `\nfunc DeleteId(`')).toEqual(['GetId', 'Id'])
  expect(() => readGo('app/actions/a.go', 'func B()')).toThrow('must have the function A')
  expect(() => readGo('app/actions/a.go', `${sdk}//tsugo:origin some\nfunc A()`)).toThrow('can only be "any"')
  expect(goPath('orders/id_/item_.go')).toBe('orders/[id]/[item].go')
  expect(() => goPath('orders/[id].go')).toThrow('Write id_')
  expect(typeText({ kind: 'unknown', nullable: true })).toBe('(unknown | null)')
})

test('a comment above the function sets its method', () => {
  const sdk = 'import "go.tsugo.dev/sdk"\n'
  const methods = (source: string) => readGo('app/actions/report.go', sdk + source).functions.map(({ method, name }) => `${method} ${name}`)

  expect(methods('func Report(c')).toEqual(['POST Report'])
  expect(methods('//tsugo:method GET\nfunc Report(c')).toEqual(['GET Report'])
  expect(methods('// Report counts.\n//\n//tsugo:method PUT, PATCH\n//nolint\nfunc Report(c')).toEqual(['PUT Report', 'PATCH Report'])
  expect(methods('//tsugo:method GET\nfunc Report(c\nfunc DeleteReport(c')).toEqual(['GET Report', 'DELETE DeleteReport'])
  expect(methods('/*\n//tsugo:method GET\n*/\nfunc Report(c')).toEqual(['POST Report'])

  expect(() => methods('//tsugo:method get\nfunc Report(c')).toThrow('for example: //tsugo:method GET')
  expect(() => methods('//tsugo:method\nfunc Report(c')).toThrow('for example: //tsugo:method GET')
  expect(() => methods('//tsugo:method GET\n\nfunc Report(c')).toThrow('directly above func Report')
  expect(() => methods('//tsugo:method GET\nfunc GetReport(c\nfunc Report(c')).toThrow('directly above func Report')
  expect(() => methods('//tsugo:method GET\n//tsugo:method PUT\nfunc Report(c')).toThrow('one time in the file')
  expect(() => methods('//tsugo:method GET\nfunc Report(c\nfunc GetReport(c')).toThrow('two functions for GET')
})
