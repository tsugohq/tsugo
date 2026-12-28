import { afterAll, expect, test } from 'bun:test'
import { join } from 'node:path'

import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'

import { type Files, makeApp, read, removeApps, routesFile, SECRET, SERVER, TSCONFIG } from '@test/app'

afterAll(removeApps)

const HOOKS = `
  import type { Action, Context } from '@tsugo/core'

  export function signedIn({ session, flash }: Context & Pick<Action, 'flash'>) {
    const id = session.get('userId')

    if (!id) flash.error('Sign in first')

    return id ? { user: { id } } : Response.json({ ok: false }, { status: 401 })
  }

  export async function withPlan({ user }: Context & { user: { id: string } }) {
    return { plan: user.id === 'ana' ? 'pro' : 'free' }
  }
`

const base: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': SERVER.replace('})', ', settings: { key: "k" } })'),
  'app/types.d.ts': 'declare namespace Tsugo {\n  interface Session { userId: string }\n}',
  'app/lib/hooks.ts': HOOKS,
  'app/hooks/account.ts': 'import { signedIn } from "@/lib/hooks"\nexport const before = [{ action: signedIn }]',
  'app/deps/store.ts': 'import { dep } from "@tsugo/core"\nexport default dep({ start: async ({ settings }) => new Map([[settings.key, 1]]) })',
  'app/views/account/index.tsx': `
    import type { Load, Page } from '@tsugo/core'
    import { withPlan } from '@/lib/hooks'
    export const before = [{ action: withPlan }]
    export async function load({ user, plan, store, flash }: Load<'/account'> & { plan: string }) {
      return { id: user.id.toUpperCase(), plan, size: store.size, saved: flash.notice?.trim() }
    }
    export default ({ id, plan, size }: Page<typeof load>) => <p>{id}{plan}{size.toFixed()}</p>
  `,
  'app/actions/account/save.ts': `
    import type { Action } from '@tsugo/core'
    import { z } from 'zod'
    export const schema = z.object({ size: z.coerce.number<string>(), at: z.string().optional() })
    export default async function save({ user, input, flash }: Action<typeof schema, '/account'>) {
      flash.notice('Saved')

      return { by: user.id, size: input.size, at: new Date() }
    }
  `,
  'config/initializers/watch.ts': 'import type { Initializer } from "@tsugo/core"\nexport default function watch({ store, settings }: Initializer) {\n  const timer = setInterval(() => store.get(settings.key)?.toFixed(), 1000)\n  return () => clearInterval(timer)\n}',
  'app/actions/items/remove.ts': 'export default ({ params }: { params: Record<string, string> }) => ({ gone: params.id })',
  'app/actions/items/list.ts': 'import type { Action } from "@tsugo/core"\nimport { z } from "zod"\nexport const schema = z.object({ page: z.coerce.number<string>() })\nexport default ({ input }: Action<typeof schema>) => ({ page: input.page })',
  'config/routes.ts': routesFile("post('/account/save', 'account/save')", "destroy('/items/:id', 'items/remove')"),
  'app/save.client.tsx': `
    import { http } from '@tsugo/core/http'
    import { z } from 'zod'
    export default function Save() {
      const run = async () => {
        const result = await http.post('/account/save', { body: { size: '1' }, query: { from: 'menu' }, headers: { 'x-a': '1' } })
        if (result.ok) result.data.at.slice(0, 4)
        await http.delete('/items/:id', { params: { id: '1' } })
        const { get, destroy } = http
        const gone = await destroy('/items/:id', { params: { id: '1' } })
        if (gone.ok) gone.data.gone?.trim()
        const price = await http.get('https://api.example.com/price', { schema: z.object({ total: z.number() }), retry: 2, timeout: 1000 })
        if (price.ok) price.data.total.toFixed()
        const events = await http.post(new URL('https://api.example.com/ai'), { as: 'sse', body: { a: 1 }, compress: 'gzip' })
        if (events.ok) for await (const event of events.data) event.data.trim()
        const bytes = await get('/items/list', { query: { page: '2' }, as: 'streaming' })
        if (bytes.ok) for await (const part of bytes.data) part.byteLength.toFixed()
        const list = await get('/items/list', { query: { page: '2' } })
        if (list.ok) list.data.page.toFixed()
      }
      return <button onClick={run}>Save</button>
    }
  `,
}

async function check(files: Files) {
  const root = await makeApp({ ...base, ...files })

  await prepare(root)
  await checkTypes(root)

  return root
}

test('a correct app passes, and the types of its parts are there', async () => {
  const root = await check({ 'app/views/live.web.tsx': 'export default ({ start = 1 }: { start?: number }) => <p>{start}</p>', 'app/views/none.web.tsx': 'export default () => <p>none</p>' })
  const types = await read(root, '.tsugo/types.d.ts')

  for (const name of ['store:', '"key": string', '"/account":', '"POST /account/save":', '"items/remove": true', '"DELETE /items/:id":']) expect(types).toContain(name)
})

const page = (load: string) => `import type { Load } from '@tsugo/core'\n${load}\nexport default () => null`

const refused: Array<[string, Files, string]> = [
  ['a page asks for user, but has no hook', { 'app/views/open.tsx': page('export const load = ({ user }: Load & { user: { id: string } }) => ({ user })') }, "Property 'user' is missing"],
  ['a page uses the area of another address', { 'app/views/open.tsx': page('export const load = ({ user }: Load<"/account">) => ({ user })') }, "Property 'user' is missing"],
  ['an action asks for user, but has no hook', { 'app/actions/open.ts': 'export default ({ user }: { user: { id: string } }) => user' }, "Property 'user' is missing"],
  ['a layout asks for user, but its folder has no hook', { 'app/views/_layout.tsx': 'export const load = ({ user }: { user: { id: string } }) => user\nexport default ({ children }: { children: React.ReactNode }) => <html>{children}</html>' }, "Property 'user' is missing"],
  ['a hook sometimes gives nothing', { 'app/lib/hooks.ts': HOOKS.replace("Response.json({ ok: false }, { status: 401 })", 'undefined') }, "'user' is possibly 'undefined'"],
  ['a hook gives any', { 'app/lib/hooks.ts': HOOKS.replace('return id ?', 'return JSON.parse(id!)\n return id ?'), 'app/actions/account/own.ts': 'export default ({ user }: { user: { id: string } }) => user' }, "asks for a value that its hooks do not give"],
  ['a hook can give only a Response', { 'app/lib/hooks.ts': HOOKS.replace('{ user: { id } }', 'undefined'), 'app/actions/account/own.ts': 'export default ({ user }: { user: { id: string } }) => user' }, "asks for a value that its hooks do not give"],
  ['a hook sometimes gives nothing, and the action has its own type', { 'app/lib/hooks.ts': HOOKS.replace('Response.json({ ok: false }, { status: 401 })', 'undefined'), 'app/actions/account/own.ts': 'export default ({ user }: { user: { id: string } }) => user' }, "asks for a value that its hooks do not give"],
  ['a hook gives one of two values', { 'app/lib/hooks.ts': HOOKS.replace('{ user: { id } }', '(id > "m" ? { user: { id } } : { guest: { id } })') }, "'user'"],
  ['a hook gives another type', { 'app/lib/hooks.ts': HOOKS.replace('{ user: { id } }', '{ user: { id: 1 } }'), 'app/actions/account/own.ts': 'export default ({ user }: { user: { id: string } }) => user' }, "asks for a value that its hooks do not give"],
  ['a hook asks for a value that no hook gives', { 'app/hooks/items.ts': 'import { withPlan } from "@/lib/hooks"\nexport const before = [{ action: withPlan }]' }, "Property 'user' is missing"],
  ['the input is not the schema of the file', { 'app/actions/x.ts': 'import { z } from "zod"\nexport const schema = z.object({ a: z.string() })\nexport default ({ input }: { input: { a: number } }) => input' }, 'not assignable'],
  ['an island calls with a wrong value', { 'app/save.client.tsx': 'import { http } from "@tsugo/core/http"\nexport default () => <a onClick={() => http.post("/account/save", { body: { size: true } })} />' }, 'save.client.tsx'],
  ['an island calls an action that does not exist', { 'app/save.client.tsx': 'import { http } from "@tsugo/core/http"\nexport default () => <a onClick={() => http.post("/acount/save", { body: { size: "1" } })} />' }, 'save.client.tsx'],
  ['an island calls with a wrong method', { 'app/save.client.tsx': 'import { http } from "@tsugo/core/http"\nexport default () => <a onClick={() => http.get("/account/save", { query: { size: "1" } })} />' }, 'save.client.tsx'],
  ['a request without its parameters', { 'app/save.client.tsx': 'import { http } from "@tsugo/core/http"\nexport default () => <a onClick={() => http.delete("/items/:id")} />' }, 'save.client.tsx'],
  ['the old http.del', { 'app/save.client.tsx': 'import { http } from "@tsugo/core/http"\nexport default () => <a onClick={() => http.del("/items/:id", { params: { id: "1" } })} />' }, '"http.del" is now "http.delete"'],
  ['a request without its body', { 'app/save.client.tsx': 'import { http } from "@tsugo/core/http"\nexport default () => <a onClick={() => http.post("/account/save")} />' }, 'save.client.tsx'],
  ['a GET with a body', { 'app/save.client.tsx': 'import { http } from "@tsugo/core/http"\nexport default () => <a onClick={() => http.get("/items/list", { body: { page: "1" } })} />' }, 'save.client.tsx'],
  ['the old call in a page', { 'app/views/open.tsx': page('export const load = ({ call }: Load) => call') }, "http.get('/orders', { query: { page: 2 } })"],
  ['a live page asks for props', { 'app/views/month.web.tsx': 'export default ({ month }: { month: string }) => <p>{month}</p>' }, 'for example to app/components/month.web.tsx'],
  ['a page with "use client" asks for props', { 'app/views/month.tsx': '"use client"\nexport default ({ month }: { month: string }) => <p>{month}</p>' }, 'for example to app/components/month.tsx'],
  ['an action reads the input from the context', { 'app/actions/x.ts': 'export default ({ month }: { month: string }) => month' }, 'If "month" comes from the browser, it is in "input"'],
  ['an action reads the input next to "input"', { 'app/actions/x.ts': 'import type { Action } from "@tsugo/core"\nexport default ({ month }: Action) => month' }, 'return input.month'],
  ['an action writes a message with another name', { 'app/actions/x.ts': 'import type { Action } from "@tsugo/core"\nexport default ({ flash }: Action) => flash.success("a")' }, "'success'"],
  ['a page writes a message', { 'app/views/open.tsx': page('export const load = ({ flash }: Load) => flash.notice("a")') }, 'not callable'],
  ['an initializer asks for a dep that is not there', { 'config/initializers/watch.ts': 'import type { Initializer } from "@tsugo/core"\nexport default ({ queue }: Initializer) => queue' }, "'queue' does not exist"],
  ['an initializer has its own type for a dep', { 'config/initializers/watch.ts': 'export default ({ store }: { store: string }) => store' }, 'it receives only the settings and the deps'],
  ['an initializer without a function', { 'config/initializers/watch.ts': 'export const watch = 1' }, 'An initializer must have a default function'],
  ['a session value that the app did not declare', { 'app/actions/x.ts': 'import type { Action } from "@tsugo/core"\nexport default ({ session }: Action) => session.set("role", "admin")' }, '"role"'],
]

test.concurrent.each(refused)('the types stop: %s', async (_, files, message) => {
  await expect(check(files)).rejects.toThrow(message)
})

// It ends immediately after a long list of files, as the compiler of a large app does. Only Linux lost the end of the list.
const FAKE_COMPILER = `
  for (let i = 0; i < 20000; i++) process.stdout.write('/app/node_modules/a/long/path/file_' + i + '.ts\\n')

  process.stdout.write('/app/.tsugo/check.ts\\n')
  process.exit(0)
`

test('a long list of files arrives complete', async () => {
  const root = await makeApp({ ...base, 'node_modules/typescript/package.json': '{"bin":{"tsc":"tsc.js"}}', 'node_modules/typescript/tsc.js': FAKE_COMPILER })

  for (let i = 0; i < 4; i++) await checkTypes(root)

  await Bun.write(join(root, 'node_modules/typescript/tsc.js'), '')

  await expect(checkTypes(root)).rejects.toThrow('did not read')
})

test('the executable answers, hides its folder, and stops when it is asked', async () => {
  const root = await makeApp({ ...base, 'public/a.txt': 'public', 'app/views/index.tsx': 'import Save from "@/save.client"\nexport default () => <Save />' })
  const tsugo = join(import.meta.dir, '../../cli/bin/tsugo.mjs')
  const build = Bun.spawn([process.execPath, tsugo, 'build'], { cwd: root, stdout: 'pipe', stderr: 'pipe' })

  expect([await build.exited, await new Response(build.stderr).text()]).toEqual([0, ''])

  // Another folder, with only the output and with no node_modules: as in a Docker image.
  const place = join(import.meta.dir, '.tmp', crypto.randomUUID())

  await Bun.$`mkdir -p ${place} && mv ${join(root, 'out')} ${place}/out && rm -rf ${root}`.quiet()

  const server = Bun.spawn([join(place, 'out/server')], { cwd: '/', stdout: 'pipe', env: { PORT: '0', HOST: 'localhost', SESSION_SECRET: SECRET } })
  const reader = server.stdout.getReader()
  const url = /http\S+/.exec(new TextDecoder().decode((await reader.read()).value))![0]

  const home = await (await fetch(url)).text()
  const script = /src="(\/_tsugo\/[^"]+)"/.exec(home)![1]

  expect((await fetch(new URL(script!, url))).headers.get('cache-control')).toContain('immutable')
  expect(await (await fetch(`${url}a.txt`)).text()).toBe('public')
  expect((await fetch(`${url}account`)).status).toBe(401)
  expect(await (await fetch(`${url}sitemap.xml`)).text()).not.toContain('/account')

  server.kill('SIGTERM')

  expect(await server.exited).toBe(0)
})
