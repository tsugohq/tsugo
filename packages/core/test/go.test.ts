import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test'
import { rmSync, statSync } from 'node:fs'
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
import { setCaller } from '@tsugo/core/runtime/caller'
import { createCookies } from '@tsugo/core/runtime/cookies'
import { flashOf } from '@tsugo/core/runtime/flash'
import { Session } from '@tsugo/core/runtime/session'

import { exists, type Files, makeApp, makeGoApp, page, read, removeApps, routesFile, SECRET, SERVER, TSCONFIG, writeFiles } from '@test/app'
import { local } from '@test/local'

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
    export const before = [
      {
        action: ({ session }: Context) => {
          const id = session.get('id')

          return id ? { user: { id, password: 'HIDDEN', since: new Date(0) } } : Response.json({ ok: false }, { status: 401 })
        },
      },
    ]
  `,
  'config/routes.ts': routesFile("post('/in', 'in')", "post('/account/report', 'account/report')"),
  'app/actions/in.ts': 'import type { Action } from "@tsugo/core"\nexport default ({ session }: Action) => { session.set("id", "ana") }',
  'app/views/index.tsx': `
    import type { Load, Page } from '@tsugo/core'
    export async function load({ http }: Load) {
      const report = await http.post('/account/report', { body: { month: '2026-01' } })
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

const goApp = (files: Files) => makeGoApp({ ...base, ...files })

async function serve(root: string) {
  const { config, manifest, assets, entry, go } = await prepare(root)
  const { modules } = await import(entry)

  // The program of the build has the same name, in the folder that createServer receives.
  const server = await createServer({ modules, manifest, assets, config, go: go?.routes }, join(root, '.tsugo/go'), { ...process.env, SESSION_SECRET: SECRET })

  closing.push(server.stop)

  const ask = (path: string, init: RequestInit = {}, cookie = '') => server.fetch(setCaller(new Request(`https://example.com${path}`, { ...init, headers: { ...init.headers, cookie } }), { ip: '203.0.113.7', id: 'abc-1' }))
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
    'config/routes.ts': routesFile("post('/in', 'in')", "post('/account/all', 'account/all')", "destroy('/orders/:id', 'orders/remove', { origin: 'any' })"),
    'app/actions/orders/remove.go': 'package orders\n\nimport . "go.tsugo.dev/sdk"\n\nfunc Remove(*Ctx[None], None) (None, error) { return None{}, nil }\n',
    'app/actions/who.go': 'package actions\n\nimport "go.tsugo.dev/sdk"\n\ntype WhoOutput struct {\n\tIP string `json:"ip"`\n\tID string `json:"id"`\n}\n\nfunc Who(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (WhoOutput, error) { return WhoOutput{IP: c.IP, ID: c.RequestID}, nil }\n',
    'app/views/index.tsx': page('home'),
    'app/hooks/account.ts': 'export const before = [{ action: ({ session }) => session.get("id") ? { user: { id: session.get("id") } } : new Response(null, { status: 401 }) }]',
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

func Index(c *tsugo.Ctx[Params], in Filter) (Order, error) {
	return Order{names.Of(c.Values.Params.ID), in.Page, in.Tags}, nil
}
`,
    'app/actions/account/all.go': 'package account\n\nimport "go.tsugo.dev/sdk"\n\nfunc All(*tsugo.Ctx[tsugo.None], tsugo.None) (map[string]*int, error) { return nil, nil }\n',
  })

  const { ask, cookie } = await serve(root)

  expect(await (await ask('/account/all', { method: 'POST', body: 'null', headers: { 'content-type': 'application/json' } }, cookie)).status).toBeLessThan(500)
  expect((await ask('/account/all', { method: 'POST', body: '{"a":["\\ud800"]}', headers: { 'content-type': 'application/json' } }, cookie)).status).toBe(400)
  expect((await ask('/account/all', { method: 'POST', body: JSON.stringify({ a: 'the text \\ud800' }), headers: { 'content-type': 'application/json' } }, cookie)).status).toBe(200)

  expect(await (await ask('/who')).json()).toEqual({ ip: '203.0.113.7', id: 'abc-1' })

  expect(await (await ask('/orders/a%20b?page=2&tags=x')).json()).toEqual({ name: 'order a b', page: 2, tags: ['x'] })
  expect((await ask('/orders/1', { method: 'DELETE', headers: { origin: 'https://other.com' } })).status).toBe(204)
  expect(await (await ask('/account/all', { method: 'POST' }, cookie)).json()).toEqual({})

  const types = await read(root, '.tsugo/types.d.ts')

  expect(types).toContain('"/orders/:id": { input: { "page"?: number; "tags"?: Array<string> }; output: { "name": string; "page": number; "tags": Array<string> } }')
  expect(types).toContain('"DELETE /orders/:id": { input: undefined; output: undefined }')
  expect(types).toContain('"POST /account/all": { input: undefined; output: Record<string, (number | null)> }')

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
    sent.push(body as string)

    return new Response(null, { status: 204 })
  })

  await run({ request: new Request('https://a.com', { method: 'POST' }), fullUrl: 'https://a.com/', user: { id: 'ana', password: 'HIDDEN' }, settings: { key: 'k', other: 'secret' }, session: { a: 1 }, cookies: createCookies({ now: SECRET }, { secure: false })(), response: { headers: new Headers() }, flash: flashOf(new Session()) })

  expect(JSON.parse(sent[0]!)).toEqual({ context: { user: { id: 'ana' }, settings: { key: 'k' } }, input: {}, text: true, cookies: {} })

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
    'config/routes.ts': base['config/routes.ts']!.replace("post('/in', 'in')", "post('/in', 'in')\n  post('/stop', 'stop')"),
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
  ['two files for one address', { ...inTypeScript }, 'Two files are the action account/report'],
  ['a static site', { 'tsugo.config.ts': SERVER.replace('server', 'static') }, 'config/routes.ts needs a server'],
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

test('in a workspace, dev finds the Go module in the packages of the root', async () => {
  const root = await goApp({})
  const app = join(root, 'apps/shop')

  await writeFiles(app, { ...base, ...inGo })

  const dev = await createDev(app, () => {})
  const { status } = await dev.fetch(new Request('http://localhost/'))

  await dev.close()

  expect(status).toBe(200)
  expect(await read(app, 'go.mod')).toContain('=> ../../node_modules/@tsugo/core/go')
}, 180000)

test('the build stops when Go is not installed', async () => {
  const which = spyOn(Bun, 'which').mockReturnValue(null)

  await expect(build(await goApp(inGo))).rejects.toThrow('Go is not installed')

  which.mockRestore()
})

test('finds the function of a Go file', () => {
  const sdk = 'import "go.tsugo.dev/sdk"\n'

  expect(readGo('app/actions/sign-in.go', `${sdk}func SignIn(c`)).toBe('SignIn')
  expect(readGo('app/actions/id_.go', `${sdk}func Id(c`)).toBe('Id')
  expect(() => readGo('app/actions/a.go', `${sdk}/*\nfunc A(\n*/\nvar a = \`\nfunc A(\``)).toThrow('must have the function A')
  expect(() => readGo('app/actions/a.go', `${sdk}func GetA(c`)).toThrow('Its method is not in the name: write it in config/routes.ts')
  expect(() => readGo('app/actions/a.go', `${sdk}//tsugo:origin any\nfunc A(`)).toThrow('are now in config/routes.ts')
  expect(goPath('orders/id_/item_.go')).toBe('orders/[id]/[item].go')
  expect(() => goPath('orders/[id].go')).toThrow('Write id_')
  expect(typeText({ kind: 'unknown', nullable: true })).toBe('(unknown | null)')
  expect(typeText({ kind: 'string', nullable: true, values: ['a "b"', ''] })).toBe('(("a \\"b\\"" | "") | null)')
  expect(typeText({ kind: 'array', items: { kind: 'number', values: [1, 2] } })).toBe('Array<(1 | 2)>')
})

test('TypeScript knows the values of "oneof"', async () => {
  const caller = (theme: string) => `import type { Action } from '@tsugo/core'\n\nexport default async function relay({ http }: Action) {\n  return (await http.get('/paint', { query: { theme: '${theme}' } })).status\n}`

  const root = await goApp({
    ...inGo,
    'app/actions/paint.go': 'package actions\n\nimport "go.tsugo.dev/sdk"\n\ntype PaintInput struct {\n\tTheme string `json:"theme" validate:"oneof=light dark"`\n}\n\nfunc Paint(_ *tsugo.Ctx[tsugo.None], in PaintInput) (PaintInput, error) { return in, nil }\n',
    'app/actions/relay.ts': caller('dark'),
  })

  await prepare(root)
  await checkTypes(root)

  await Bun.write(join(root, 'app/actions/relay.ts'), caller('blue'))
  await expect(checkTypes(root)).rejects.toThrow("Type '\"blue\"' is not assignable to type")
})

test('a Go action receives files, and TypeScript knows them', async () => {
  const root = await goApp({
    ...inGo,
    'config/routes.ts': routesFile("post('/in', 'in')", "post('/account/report', 'account/report')", "post('/photos', 'photos', { maxBody: '60mb' })"),
    'app/actions/photos.go': `package actions

import (
	"io"
	"mime/multipart"

	"go.tsugo.dev/sdk"
)

type PhotosInput struct {
	Title string                  \`json:"title"\`
	Photo *multipart.FileHeader   \`json:"photo" validate:"required"\`
	Extra *multipart.FileHeader   \`json:"extra"\`
	More  []*multipart.FileHeader \`json:"more,omitzero"\`
}

type PhotosOutput struct {
	Name  string \`json:"name"\`
	Type  string \`json:"type"\`
	Size  int64  \`json:"size"\`
	Text  string \`json:"text"\`
	Extra bool   \`json:"extra"\`
	More  int    \`json:"more"\`
}

func Photos(c *tsugo.Ctx[tsugo.None], in PhotosInput) (out PhotosOutput, err error) {
	file, err := in.Photo.Open()

	if err != nil {
		return out, err
	}

	defer file.Close()

	text, err := io.ReadAll(io.LimitReader(file, 20))

	return PhotosOutput{in.Photo.Filename, in.Photo.Header.Get("Content-Type"), in.Photo.Size, string(text), in.Extra != nil, len(in.More)}, err
}
`,
  })

  const { ask } = await serve(root)

  const send = async (values: Record<string, string | File | File[]>) => {
    const form = new FormData()

    for (const [name, value] of Object.entries(values)) for (const item of [value].flat()) form.append(name, item as string)

    return (await ask('/photos', { method: 'POST', body: form })).json()
  }

  const photo = new File(['a "photo"'], 'férias 1.png', { type: 'image/png' })
  const nothing = new File([], '', { type: 'application/octet-stream' })

  expect(await send({ title: 'a', photo })).toEqual({ name: photo.name, type: 'image/png', size: 9, text: 'a "photo"', extra: false, more: 0 })
  expect(await send({ title: 'a', photo, extra: photo, more: [photo, nothing, photo] })).toMatchObject({ extra: true, more: 2 })
  expect(await send({ title: 'a', photo, extra: nothing, more: photo })).toMatchObject({ extra: false, more: 1 })

  // What is above the limit of the memory goes to a temporary file.
  expect(await send({ title: 'a', photo: new File([new Uint8Array(45 << 20).fill(97)], 'large.bin') })).toMatchObject({ size: 45 << 20, text: 'a'.repeat(20) })

  const refused = (message: string, name = 'photo') => ({ ok: false, errors: { [name]: [message] } })

  expect(await send({ title: 'a' })).toEqual(refused('is required'))
  expect(await send({ title: 'a', photo: nothing })).toEqual(refused('is required'))
  expect(await send({ title: 'a', photo: '0' })).toEqual(refused('must be a file'))
  expect(await send({ title: photo, photo })).toEqual(refused('must be text', 'title'))

  // Nobody can point to a file that is not in the request.
  for (const place of [{ file: 0 }, { file: -1 }, {}, 0]) {
    const body = JSON.stringify({ title: 'a', photo: place })

    expect(await (await ask('/photos', { method: 'POST', body, headers: { 'content-type': 'application/json' } })).json()).toEqual(refused('must be a file'))
  }

  expect(await read(root, '.tsugo/types.d.ts')).toContain('{ input: { "title": string; "photo": File; "extra"?: File; "more"?: Array<File> }')
}, 180000)

test('a Go action with *http.Request receives the bytes, and each content type', async () => {
  const echo = `package actions

import (
	"net/http"

	"go.tsugo.dev/sdk"
)

func Echo(c *tsugo.Ctx[tsugo.None], r *http.Request) (*http.Response, error) {
	theme, _ := c.Cookies.Get("theme")

	header := http.Header{
		"Content-Type": {r.Header.Get("Content-Type")},
		"X-Seen":       {r.Method + " " + r.URL.String() + " " + r.Host},
		"X-Signature":  {r.Header.Get("X-Signature")},
		"X-Private":    {r.Header.Get("Cookie") + r.Header.Get("X-Tsugo-Call")},
		"X-Theme":      {theme},
	}

	return &http.Response{Header: header, Body: r.Body}, nil
}
`

  const root = await goApp({
    ...inGo,
    'config/routes.ts': routesFile("post('/in', 'in')", "post('/account/report', 'account/report')", "post('/echo', 'echo', { maxBody: '60mb' })", "post('/small', 'echo', { maxBody: '1kb' })", "get('/look', 'echo')", "post('/length', 'length')", "post('/json', 'json')"),
    'app/actions/echo.go': echo,
    'app/actions/length.go': 'package actions\n\nimport (\n\t"io"\n\t"net/http"\n\n\t"go.tsugo.dev/sdk"\n)\n\ntype LengthOutput struct {\n\tSaid int64 `json:"said"`\n\tRead int   `json:"read"`\n}\n\nfunc Length(c *tsugo.Ctx[tsugo.None], r *http.Request) (out LengthOutput, err error) {\n\tall, err := io.ReadAll(r.Body)\n\n\treturn LengthOutput{r.ContentLength, len(all)}, err\n}\n',
    'app/actions/json.go': 'package actions\n\nimport (\n\t"net/http"\n\n\t"go.tsugo.dev/sdk"\n)\n\nfunc Json(c *tsugo.Ctx[tsugo.None], _ *http.Request) (tsugo.None, error) {\n\treturn tsugo.None{}, tsugo.Errors{"query": {"is wrong"}}\n}\n',
    'app/actions/relay.ts': 'import type { Action } from "@tsugo/core"\nexport default async ({ http }: Action) => { const r = await http.post("/length", { body: new Uint8Array([0, 255, 128]) }); return r.ok ? r.data.read : r.status }',
  })

  const { ask } = await serve(root)

  await checkTypes(root)

  const all = Uint8Array.from({ length: 256 }, (_, i) => i)
  const type = 'application/timestamp-query'
  const answer = await ask('/echo?a=1&b=%20', { method: 'POST', body: all, headers: { 'content-type': type, 'x-signature': 't=1', 'x-tsugo-call': 'evil' } }, 'session=secret; theme=dark')

  expect(new Uint8Array(await answer.arrayBuffer())).toEqual(all)
  expect(['content-type', 'x-seen', 'x-signature', 'x-private', 'x-theme'].map(name => answer.headers.get(name) ?? '')).toEqual([type, 'POST https://example.com/echo?a=1&b=%20 example.com', 't=1', '', 'dark'])

  // The signature of a webhook is for these exact bytes, so nobody reads the JSON or the form first.
  for (const [type, body] of [['application/json', '{ "a": 1,  "a": 2 }'], ['application/json', '{'], ['application/x-www-form-urlencoded', 'b=1&a=%zz']] as const) {
    expect(await (await ask('/echo', { method: 'POST', body, headers: { 'content-type': type } })).text()).toBe(body)
  }

  // What is above the limit of the memory is in a temporary file, and it is there until the end of the answer.
  const large = new Uint8Array(45 << 20).fill(200)

  expect(Bun.hash(await (await ask('/echo', { method: 'POST', body: large })).arrayBuffer())).toBe(Bun.hash(large))

  expect(await (await ask('/length', { method: 'POST', body: all })).json()).toEqual({ said: 256, read: 256 })
  expect(await (await ask('/length', { method: 'POST' })).json()).toEqual({ said: 0, read: 0 })
  expect(await (await ask('/relay')).json()).toBe(3)

  const look = await ask('/look?a=1')

  expect([look.headers.get('x-seen'), await look.text()]).toEqual(['GET https://example.com/look?a=1 example.com', ''])

  // The limit, also without content-length.
  const stream = () => new Blob([new Uint8Array(2000)]).stream()

  expect((await ask('/small', { method: 'POST', body: new Uint8Array(2000), headers: { 'content-length': '2000' } })).status).toBe(413)
  expect((await ask('/small', { method: 'POST', body: stream() })).status).toBe(413)

  const wrong = await ask('/json', { method: 'POST', body: all })

  expect([wrong.status, await wrong.json()]).toEqual([422, { ok: false, errors: { query: ['is wrong'] } }])

  expect(await read(root, '.tsugo/types.d.ts')).toContain('"POST /length": { input: unknown; output: { "said": number; "read": number } }')
}, 180000)

test('a Go action can ask for the public address of the request', async () => {
  const root = await goApp({
    ...inGo,
    'app/actions/where.go': `package actions

import tsugo "go.tsugo.dev/sdk"

type WhereContext struct {
	URL     string \`json:"url"\`
	FullURL string \`json:"fullUrl"\`
	Route   string \`json:"route"\`
}

type WhereOutput struct {
	URL     string \`json:"url"\`
	FullURL string \`json:"fullUrl"\`
	Route   string \`json:"route"\`
}

func Where(c *tsugo.Ctx[WhereContext], _ tsugo.None) (WhereOutput, error) {
	return WhereOutput{URL: c.Values.URL, FullURL: c.Values.FullURL, Route: c.Values.Route}, nil
}
`,
  })

  const { ask } = await serve(root)

  expect(await (await ask('/where?a=1')).json()).toEqual({ url: 'https://example.com', fullUrl: 'https://example.com/where?a=1', route: '/where' })
})

/** One file of the package "account". */
const goFile = (imports: string[], code: string) => `package account\n\nimport (\n${[...imports, 'go.tsugo.dev/sdk'].map(name => `\t"${name}"\n`).join('')})\n${code}`

const askingInGo: Files = {
  'app/actions/account/sum.go': goFile([], `
type Total struct {
	Total int \`json:"total"\`
	User  string \`json:"user"\`
}

type SumInput struct {
	Month string \`json:"month"\`
}

func Sum(c *tsugo.Ctx[tsugo.None], in SumInput) (out Total, err error) {
	return c.HTTP.Post[Total]("/account/report", tsugo.Request{Body: in})
}
`),

  'app/actions/account/watch.go': goFile(['io', 'net/http'], `
func Watch(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (*http.Response, error) {
	reader, writer := io.Pipe()

	go func() {
		defer writer.Close()

		for _, month := range []string{"2026-01", "2026-02"} {
			sum, err := c.HTTP.Post[Total]("/account/report", tsugo.Request{Body: SumInput{Month: month}})

			if err != nil {
				writer.CloseWithError(err)

				return
			}

			io.WriteString(writer, "event: "+sum.User+"\\ndata: "+month+"\\n\\n")
		}
	}()

	return &http.Response{Header: http.Header{"Content-Type": {"text/event-stream"}, "X-Mine": {"1"}}, Body: reader}, nil
}
`),

  'app/actions/account/read.go': goFile([], `
func Read(c *tsugo.Ctx[tsugo.None], _ tsugo.None) ([]string, error) {
	events, err := c.HTTP.Get[tsugo.SSE]("/account/watch")

	if err != nil {
		return nil, err
	}

	names := []string{}

	for event, err := range events {
		if err != nil {
			return nil, err
		}

		names = append(names, event.Name+" "+event.Data)
	}

	return names, nil
}
`),

  'app/actions/account/look.go': goFile([], `
type Seen struct {
	Cookie string \`json:"cookie"\`
	Agent  string \`json:"agent"\`
	Host   string \`json:"host"\`
	Mine   string \`json:"mine"\`
}

func Look(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (Seen, error) {
	return c.HTTP.Get[Seen]("/seen", tsugo.Request{Headers: map[string]string{"x-mine": "a"}})
}
`),

  'app/actions/account/wrong.go': goFile([], `
func Wrong(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (tsugo.None, error) {
	return c.HTTP.Get[tsugo.None]("/nothing")
}
`),

  'app/actions/account/pay.go': goFile([], `
func Pay(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (tsugo.None, error) {
	c.Flash.Notice("Pago ✓")
	c.Flash.Warning("100% \\"sure\\"")
	c.Flash.Error("one")
	c.Flash.Error("two")

	return tsugo.None{}, tsugo.Redirect("/messages")
}
`),

  'app/actions/account/download.go': goFile(['net/http'], `
func Download(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (*http.Response, error) {
	c.Flash.Notice("Downloaded")

	return &http.Response{Header: http.Header{"X-Tsugo-Flash": {"%7B%22error%22%3A%22false%22%7D"}}}, nil
}
`),

  'app/actions/account/empty.go': goFile(['net/http'], `
func Empty(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (*http.Response, error) {
	return &http.Response{StatusCode: 204}, nil
}
`),
}

test('c.HTTP asks another action as the same user, and *http.Response sends a stream', async () => {
  const root = await goApp({
    ...inGo,
    ...askingInGo,
    'config/routes.ts': routesFile("post('/in', 'in')", "post('/account/report', 'account/report')", "post('/account/sum', 'account/sum')"),
    'app/views/messages.tsx': 'import type { Load, Page } from "@tsugo/core"\nexport const load = ({ flash }: Load) => ({ flash })\nexport default ({ flash }: Page<typeof load>) => <p>{flash.notice}|{flash.warning}|{flash.error}</p>',
    'app/actions/seen.ts': 'import type { Action } from "@tsugo/core"\nexport default ({ request }: Action) => ({ cookie: String(request.headers.has("cookie")), agent: request.headers.get("user-agent") ?? "none", host: request.headers.get("host") ?? "none", mine: request.headers.get("x-mine")! })',
    'app/actions/relay.ts': 'import type { Action } from "@tsugo/core"\nexport default async ({ http }: Action) => { const r = await http.get("/account/watch", { as: "sse" }); return r.ok ? await Array.fromAsync(r.data) : null }',
  })

  const { ask, post, cookie } = await serve(root)
  const json = async (path: string) => (await ask(path, { headers: { host: 'example.com' } }, cookie)).json()

  expect(await (await post('/account/sum', { month: '2026-01' })).json()).toEqual({ total: 42, user: 'ana' })

  // The mistake that the other action found goes to the user.
  const wrong = await post('/account/sum', { month: 'closed!' })

  expect([wrong.status, await wrong.json()]).toEqual([422, { ok: false, errors: { month: ['is closed'] } }])

  const watch = await ask('/account/watch', {}, cookie)

  expect([watch.status, watch.headers.get('content-type'), watch.headers.get('x-mine'), watch.headers.has('x-tsugo-response')]).toEqual([200, 'text/event-stream', '1', false])
  expect(await watch.text()).toBe('event: ana\ndata: 2026-01\n\nevent: ana\ndata: 2026-02\n\n')

  expect(await json('/account/read')).toEqual(['ana 2026-01', 'ana 2026-02'])
  expect(await json('/relay')).toMatchObject([{ event: 'ana', data: '2026-01' }, { event: 'ana', data: '2026-02' }])
  expect(await json('/account/look')).toEqual({ cookie: 'true', agent: 'none', host: 'example.com', mine: 'a' })
  expect((await ask('/account/empty', {}, cookie)).status).toBe(204)

  // c.Flash goes to the next page, and the header of Go stays on the server.
  const flashOf = async (response: Response) => {
    expect(response.headers.has('x-tsugo-flash')).toBe(false)

    const html = await (await ask('/messages', {}, response.headers.getSetCookie()[0]!.split(';')[0]!)).text()

    return /<p>(.*)<\/p>/.exec(html)![1]!.replaceAll('<!-- -->', '')
  }

  const paid = await ask('/account/pay', {}, cookie)

  expect([paid.status, paid.headers.get('location')]).toEqual([303, '/messages'])
  expect(await flashOf(paid)).toBe('Pago ✓|100% &quot;sure&quot;|two')
  expect(await flashOf(await ask('/account/download', {}, cookie))).toBe('Downloaded||')

  // Without the user, the hook of the other action stops it too.
  expect((await ask('/account/watch')).status).toBe(401)

  expect(await logOf(async () => expect((await ask('/account/wrong', {}, cookie)).status).toBe(500))).toContain('GET /nothing: status 404')
}, 180000)

local('HEAD and an answer 304 do not keep the Go function open', async () => {
  const root = await goApp({
    ...inGo,
    'app/actions/large.go': 'package actions\n\nimport "go.tsugo.dev/sdk"\n\nfunc Large(c *tsugo.Ctx[tsugo.None], _ tsugo.None) ([]byte, error) {\n\tc.Response.Header.Set("ETag", "\\"1\\"")\n\n\treturn make([]byte, 2_000_000), nil\n}\n',
    'app/actions/count.go': 'package actions\n\nimport (\n\t"runtime"\n\n\t"go.tsugo.dev/sdk"\n)\n\nfunc Count(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (int, error) { return runtime.NumGoroutine(), nil }\n',
  })

  const { ask } = await serve(root)
  const count = async () => Number(await (await ask('/count')).text())
  const before = await count()

  for (const [init, status] of [[{ method: 'HEAD' }, 200], [{ headers: { 'if-none-match': '"1"' } }, 304]] as const) {
    const answers = await Promise.all(Array.from({ length: 100 }, () => ask('/large', init)))

    expect(new Set(answers.map(answer => answer.status))).toEqual(new Set([status]))
  }

  // Go sees a closed connection a moment later.
  for (let i = 0; i < 50 && (await count()) > before + 20; i++) await Bun.sleep(100)

  expect(await count()).toBeLessThanOrEqual(before + 20)
}, 180000)

test('c.Response changes the status and the headers, as response in TypeScript', async () => {
  const action = (name: string, output: string, body: string, imports = '') => `package actions\n\nimport (\n\t"net/http"\n${imports}\n\t"go.tsugo.dev/sdk"\n)\n\nfunc ${name}(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (${output}, error) {\n\tc.Response.Header.Set("X-Total", "42")\n${body}\n}\n`

  const root = await goApp({
    ...inGo,
    'config/routes.ts': routesFile("post('/in', 'in')", "post('/account/report', 'account/report')"),
    'app/hooks/index.ts': 'import type { Context } from "@tsugo/core"\nexport const before = [{ action: ({ response }: Context) => { response.headers.set("x-limit", "100") } }]',
    'app/actions/made.go': action('Made', 'map[string]int', '\tc.Response.Status = http.StatusCreated\n\tc.Response.Header.Set("Content-Type", "application/vnd.api+json")\n\tc.Response.Header.Add("Set-Cookie", "a=1")\n\tc.Response.Header.Add("Set-Cookie", "b=2")\n\n\treturn map[string]int{"id": 1}, nil'),
    'app/actions/accepted.go': action('Accepted', 'tsugo.None', '\tc.Response.Status = http.StatusAccepted\n\n\treturn tsugo.None{}, nil'),
    'app/actions/lost.go': action('Lost', 'tsugo.None', '\tc.Response.Status = http.StatusCreated\n\n\treturn tsugo.None{}, tsugo.ErrNotFound'),
    'app/actions/own.go': action('Own', '*http.Response', '\tc.Response.Status = http.StatusCreated\n\n\treturn &http.Response{StatusCode: 202, Header: http.Header{"X-Total": {"7"}, "X-Tsugo-Reply": {"evil"}}}, nil'),
    'app/actions/wrong.go': action('Wrong', 'tsugo.None', '\tc.Response.Status = 20 + http.StatusContinue\n\n\treturn tsugo.None{}, nil'),
  })
  const { ask } = await serve(root)

  const of = async (path: string) => {
    const { status, headers } = await ask(path)

    expect(headers.has('x-tsugo-reply')).toBe(false)

    return [status, headers.get('x-total'), headers.get('x-limit')]
  }

  const made = await ask('/made')

  expect([made.status, made.headers.get('content-type'), made.headers.getSetCookie(), await made.json()]).toEqual([201, 'application/vnd.api+json', ['a=1', 'b=2'], { id: 1 }])
  expect(await of('/made')).toEqual([201, '42', '100'])
  expect((await ask('/made', { headers: { 'accept-encoding': 'gzip' } })).headers.has('content-encoding')).toBe(false)
  expect(await of('/accepted')).toEqual([202, '42', '100'])
  expect(await of('/lost')).toEqual([404, '42', '100'])
  expect(await of('/own')).toEqual([202, '7', '100'])
  expect(await logOf(async () => expect((await ask('/wrong')).status).toBe(500))).toContain('c.Response.Status is 120')
}, 180000)

test('c.Cookies reads and writes the same cookies as TypeScript', async () => {
  const root = await goApp({
    ...inGo,
    'config/routes.ts': routesFile("post('/in', 'in')", "post('/account/report', 'account/report')", "post('/mix', 'mix')", "get('/read', 'read')", "post('/pass', 'pass')", "post('/bad', 'bad')"),
    'app/actions/in.ts': 'import type { Action } from "@tsugo/core"\nexport default ({ session, cookies }: Action) => { session.set("id", "ana"); cookies.encrypted.set("cart", { items: [1, 2] }); cookies.signed.set("old", 7); cookies.set("theme", "olá") }',
    'app/actions/mix.go': `package actions

import (
	"net/http"
	"time"

	"go.tsugo.dev/sdk"
)

type Cart struct {
	Items []int \`json:"items"\`
}

type MixOutput struct {
	Theme    string \`json:"theme"\`
	Session  bool   \`json:"session"\`
	Items    []int  \`json:"items"\`
	Changed  bool   \`json:"changed"\`
	Missing  bool   \`json:"missing"\`
	Again    []int  \`json:"again"\`
}

func Mix(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (out MixOutput, err error) {
	out.Theme, _ = c.Cookies.Get("theme")
	_, out.Session = c.Cookies.Get("session")

	cart, _ := c.Cookies.Encrypted.Get[Cart]("cart")
	out.Items = cart.Items

	_, out.Changed = c.Cookies.Signed.Get[int]("theme")
	_, out.Missing = c.Cookies.Signed.Get[int]("nothing")

	c.Cookies.Encrypted.Set("cart", Cart{Items: []int{3}}, tsugo.CookieOptions{MaxAge: time.Hour, SameSite: http.SameSiteStrictMode})
	c.Cookies.Set("theme", "dark ✓", tsugo.CookieOptions{HTTPOnly: new(false)})
	c.Cookies.Permanent.Signed.Set("device", 12)
	c.Cookies.Delete("old")

	again, _ := c.Cookies.Encrypted.Get[Cart]("cart")
	out.Again = again.Items

	return out, nil
}
`,
    'app/actions/pass.go': 'package actions\n\nimport (\n\t"net/http"\n\n\t"go.tsugo.dev/sdk"\n)\n\nfunc Pass(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (*http.Response, error) {\n\tc.Cookies.Set("passed", "yes")\n\n\treturn &http.Response{StatusCode: 204, Header: http.Header{"X-Tsugo-Cookies": {"evil"}, "Set-Cookie": {"a=1", "b=2"}}}, nil\n}\n',
    'app/actions/bad.go': 'package actions\n\nimport "go.tsugo.dev/sdk"\n\nfunc Bad(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (tsugo.None, error) {\n\tc.Cookies.Signed.Set("a", func() {})\n\n\treturn tsugo.None{}, nil\n}\n',
    'app/actions/read.ts': 'import type { Action } from "@tsugo/core"\nexport default ({ cookies }: Action) => ({ cart: cookies.encrypted.get<object>("cart"), theme: cookies.get("theme"), device: cookies.signed.get<number>("device") })',
  })

  const { ask } = await serve(root)
  const browser = new Map<string, string>()

  const visit = async (path: string, method = 'POST') => {
    const response = await ask(path, { method }, [...browser].map(pair => pair.join('=')).join('; '))

    for (const line of response.headers.getSetCookie()) browser.set(line.split('=')[0]!, line.slice(line.indexOf('=') + 1).split(';')[0]!)

    return response
  }

  await visit('/in')

  const mixed = await visit('/mix')
  const lines = mixed.headers.getSetCookie()

  expect(mixed.headers.has('x-tsugo-cookies')).toBe(false)
  expect(await mixed.json()).toEqual({ theme: 'olá', session: false, items: [1, 2], changed: false, missing: false, again: [3] })
  expect(lines.find(line => line.startsWith('cart='))).toEndWith('; Max-Age=3600; Path=/; HttpOnly; Secure; SameSite=Strict')
  expect(lines.find(line => line.startsWith('theme='))).toEndWith('; Path=/; Secure; SameSite=Lax')
  expect(lines.find(line => line.startsWith('old='))).toStartWith('old=; Max-Age=0')

  expect(await (await visit('/read', 'GET')).json()).toEqual({ cart: { items: [3] }, theme: 'dark ✓', device: 12 })

  const passed = (await visit('/pass')).headers

  expect([passed.getSetCookie().filter(line => !line.includes('session')), passed.has('x-tsugo-cookies')]).toEqual([['a=1', 'b=2', 'passed=yes; Path=/; HttpOnly; Secure; SameSite=Lax'], false])
  expect(await logOf(async () => expect((await visit('/bad')).status).toBe(500))).toContain('the cookie "a"')
}, 180000)

local('slow Go actions do not stop the others, and a browser that leaves is not an error', async () => {
  const root = await goApp({
    ...inGo,
    'config/routes.ts': routesFile("post('/in', 'in')", "post('/account/report', 'account/report')", "get('/wait', 'wait')"),
    'app/actions/wait.go': 'package actions\n\nimport (\n\t"time"\n\n\t"go.tsugo.dev/sdk"\n)\n\nfunc Wait(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (tsugo.None, error) {\n\tselect {\n\tcase <-c.Done():\n\tcase <-time.After(time.Second):\n\t}\n\n\treturn tsugo.None{}, c.Err()\n}\n',
  })

  const { ask, post } = await serve(root)

  await ask('/wait')

  const start = performance.now()
  const slow = Array.from({ length: 700 }, () => ask('/wait'))

  expect((await post('/account/report', { month: '2026-01' })).status).toBe(200)
  expect(new Set((await Promise.all(slow)).map(({ status }) => status)).size).toBe(1)

  // With 256 at the same time, this would need three seconds.
  expect(performance.now() - start).toBeLessThan(2500)

  const text = await logOf(async () => {
    const control = new AbortController()
    const answer = ask('/wait', { signal: control.signal })

    await Bun.sleep(50)

    control.abort()

    await answer.catch(() => {})
    await Bun.sleep(50)
  })

  expect(text).toBe('')
}, 180000)
