import { afterAll, beforeAll, expect, test } from 'bun:test'

import { createServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'

import { type Files, makeApp, removeApps, routesFile, SECRET, SERVER } from '@test/app'

afterAll(removeApps)

const show = 'export const load = ({ flash }) => ({ flash })\nexport default ({ flash }) => <p>{JSON.stringify(flash)}</p>'

const files: Files = {
  'tsugo.config.ts': SERVER.replace('})', ', plugins: [{ name: "menu", layouts: [{ path: "/docs", file: import.meta.dir + "/menu.tsx", options: { a: 1 } }] }] })'),
  'menu.tsx': 'export const load = ({ options }) => options\nexport default ({ children, a }) => <main data-a={a}>{children}</main>',
  'config/routes.ts': routesFile("post('/save', 'save')", "post('/twice', 'twice')", "post('/long', 'long')", "post('/out', 'out')", "post('/quiet', 'quiet')"),
  'app/actions/save.ts': 'import { redirect } from "@tsugo/core"\nexport default ({ flash }) => { flash.notice("Pedido salvo ✓"); return redirect("/orders", 303) }',
  'app/actions/twice.ts': 'export default ({ flash }) => { flash.error("one"); flash.error("two"); flash.warning("slow") }',
  'app/actions/long.ts': 'export default ({ flash }) => flash.notice("a".repeat(5000))',
  'app/actions/out.ts': 'export default ({ flash, session }) => { flash.notice("Signed out"); session.clear() }',
  'app/actions/quiet.ts': 'export default () => ({ ok: true })',
  'app/hooks/account.ts': 'import { redirect } from "@tsugo/core"\nexport const before = [{ action: ({ flash }) => { flash.warning("Sign in first"); return redirect("/orders") } }]',
  'app/views/account.tsx': 'export default () => null',
  'app/views/orders.tsx': show,
  'app/views/plain.tsx': 'export default () => <p>plain</p>',
  'app/views/moved.tsx': 'import { redirect } from "@tsugo/core"\nexport const load = ({ flash }) => redirect(flash.notice ? "/orders" : "/plain")\nexport default () => null',
  'app/views/_404.tsx': show,
  'content/docs/start.md': '# Start',
}

let server: Awaited<ReturnType<typeof createServer>>

beforeAll(async () => {
  const root = await makeApp(files)
  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)

  server = await createServer({ modules, manifest, assets, config }, root, { SESSION_SECRET: SECRET })
})

/** A person with a browser, which keeps the cookie. */
function person() {
  let cookie = ''

  const ask = async (path: string, method = 'GET', headers: Record<string, string> = {}) => {
    const response = await server.fetch(new Request(`https://example.com${path}`, { method, headers: { host: 'example.com', cookie, ...headers } }))
    const next = response.headers.getSetCookie()[0]?.split(';')[0]

    if (next !== undefined) cookie = next.endsWith('=') ? '' : next

    return response
  }

  const read = async (path: string, headers?: Record<string, string>) => (await (await ask(path, 'GET', headers)).text()).replaceAll('&quot;', '"')

  return { ask, read, cookie: () => cookie }
}

test('the next page shows the message one time, and the cookie goes away', async () => {
  const { ask, read, cookie } = person()
  const response = await ask('/save', 'POST')

  expect([response.status, response.headers.get('location')]).toEqual([303, '/orders'])
  expect(await read('/orders')).toContain('<p>{"notice":"Pedido salvo ✓"}</p>')
  expect(cookie()).toBe('')
  expect(await read('/orders')).toContain('<p>{}</p>')
})

test('the last text of each name stays, and another person does not see it', async () => {
  const { ask, read } = person()

  await ask('/twice', 'POST')

  expect(await person().read('/orders')).toContain('<p>{}</p>')
  expect(await read('/orders')).toContain('<p>{"error":"two","warning":"slow"}</p>')
})

test('a message waits for a page that reads it', async () => {
  const { ask, read } = person()

  await ask('/save', 'POST')
  await ask('/quiet', 'POST')

  expect(await read('/plain')).toContain('plain')

  // The layout of a plugin receives all the context, but does not ask for the messages.
  expect(await read('/docs/start')).toContain('data-a="1"')

  // An image that does not exist gets the 404 page.
  expect(await read('/lost.png', { 'sec-fetch-dest': 'image', 'accept': 'text/html' })).toContain('<p>{}</p>')

  // This page reads the message, but sends the person to another page.
  expect((await ask('/moved')).headers.get('location')).toBe('/orders')
  expect(await read('/orders', { 'sec-fetch-dest': 'document' })).toContain('Pedido salvo')
  expect(await read('/orders')).toContain('<p>{}</p>')
})

test('the 404 page also shows a message one time', async () => {
  const { ask, read } = person()

  await ask('/save', 'POST')

  expect(await read('/lost', { accept: 'text/html' })).toContain('Pedido salvo')
  expect(await read('/lost', { accept: 'text/html' })).toContain('<p>{}</p>')
})

test('a hook writes a message, and session.clear() keeps it', async () => {
  const { ask, read } = person()

  expect((await ask('/account')).headers.get('location')).toBe('/orders')
  expect(await read('/orders')).toContain('Sign in first')

  await ask('/out', 'POST')

  expect(await read('/orders')).toContain('Signed out')
})

test('a text that is too long for the cookie is an error', async () => {
  expect((await person().ask('/long', 'POST')).status).toBe(500)
})
