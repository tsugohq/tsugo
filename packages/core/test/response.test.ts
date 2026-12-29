import { afterAll, expect, spyOn, test } from 'bun:test'

import { createServer } from '@tsugo/core/adapters/server'
import { build } from '@tsugo/core/build/build'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'

import { type Files, makeApp, page, removeApps, routesFile, SECRET, SERVER, TSCONFIG } from '@test/app'

afterAll(removeApps)

const ACTIONS = `
import { type Action, invalid, redirect } from '@tsugo/core'

export function created({ response }: Action) {
  response.status = 201
  response.headers.set('x-total', '42')

  return { id: 1 }
}

export function empty({ response }: Action) {
  response.headers.set('x-total', '42')
}

export function accepted({ response }: Action) {
  response.status = 202
}

export function dropped({ response }: Action) {
  response.status = 204

  return { id: 1 }
}

export function typed({ response }: Action) {
  response.headers.set('content-type', 'application/vnd.api+json')
  response.headers.append('set-cookie', 'a=1')
  response.headers.append('set-cookie', 'b=2')

  return { id: 1 }
}

export function own({ response }: Action) {
  response.status = 201
  response.headers.set('x-total', '42')
  response.headers.set('x-more', '1')

  return new Response('own', { status: 202, headers: { 'x-total': '7' } })
}

export function wrongData({ response }: Action) {
  response.status = 201
  response.headers.set('x-total', '42')

  return invalid({ a: ['is wrong'] })
}

export function away({ response }: Action) {
  response.status = 201
  response.headers.set('x-total', '42')

  return redirect('/other')
}

export function failed({ response }: Action): object {
  response.headers.set('x-total', '42')

  throw new Error('known')
}

export function wrong({ response }: Action) {
  response.status = 42

  return {}
}

export const after = [
  {
    action: (_: Action, response: Response) => {
      if (response.headers.get('x-more')) response.headers.delete('x-more')

      response.headers.set('x-seen', response.headers.get('x-total') ?? 'none')
    },
  },
]

export const rescue = [{ action: (error: unknown) => (error instanceof Error && error.message === 'known' ? new Response('rescued', { status: 409 }) : undefined) }]
`

const NAMES = ['created', 'empty', 'accepted', 'dropped', 'typed', 'own', 'wrongData', 'away', 'failed', 'wrong']

const FILES: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': SERVER,
  'config/routes.ts': `import { routes } from '@tsugo/core'\n\nexport default routes(({ get }) => {\n${NAMES.map(name => `  get('/a/${name}', 'a/${name}')`).join('\n')}\n})\n`,
  'app/actions/a.ts': ACTIONS,
  'app/hooks/index.ts': `
import type { Context } from '@tsugo/core'

export const before = [
  {
    action: ({ response, query }: Context) => {
      response.headers.set('x-limit', '100')

      if (query.has('stop')) return new Response('stopped', { status: 429 })
    },
  },
]
`,
  'app/views/index.tsx': page('Home'),
  'app/views/old.tsx': `
import { type Load, notFound } from '@tsugo/core'

export function load({ response, query }: Load) {
  response.status = 410
  response.headers.set('cache-control', 'public, max-age=60')

  return query.has('lost') ? notFound() : {}
}

export default () => <p>Gone</p>
`,
}

async function serve(files: Files) {
  const root = await makeApp(files)
  const { entry, manifest, config, assets } = await prepare(root)
  const { modules } = await import(entry)
  const { fetch, stop } = await createServer({ modules, manifest, config, assets }, root, { SESSION_SECRET: SECRET })

  return { root, stop, ask: (path: string) => fetch(new Request(`https://example.com${path}`)) }
}

test('an action changes the status and the headers, and returns a normal value', async () => {
  const { root, ask, stop } = await serve(FILES)
  const log = spyOn(console, 'error').mockImplementation(() => {})

  await checkTypes(root)

  const of = async (name: string) => {
    const response = await ask(`/a/${name}`)

    expect(response.headers.get('x-limit')).toBe(name === 'wrong' ? null : '100')

    return [response.status, response.headers.get('x-total'), await response.text()]
  }

  expect(await of('created')).toEqual([201, '42', '{"id":1}'])
  expect(await of('empty')).toEqual([204, '42', ''])
  expect(await of('accepted')).toEqual([202, null, ''])
  expect(await of('dropped')).toEqual([204, null, ''])

  // These are complete answers, so they keep their status and their own headers.
  expect(await of('own')).toEqual([202, '7', 'own'])
  expect(await of('wrongData')).toEqual([422, '42', '{"ok":false,"errors":{"a":["is wrong"]}}'])
  expect(await of('away')).toEqual([302, '42', ''])
  expect(await of('failed')).toEqual([409, '42', 'rescued'])

  expect((await of('wrong'))[0]).toBe(500)
  expect(String((log.mock.calls[0] as unknown[])[1])).toContain('response.status is 42')

  const typed = await ask('/a/typed')

  expect([typed.headers.get('content-type'), typed.headers.getSetCookie()]).toEqual(['application/vnd.api+json', ['a=1', 'b=2']])

  // A hook sees the headers of the action, and can remove one.
  const own = await ask('/a/own')

  expect([own.headers.get('x-seen'), own.headers.has('x-more')]).toEqual(['7', false])
  expect((await ask('/a/created')).headers.get('x-seen')).toBe('42')

  // The hook that stops the request keeps its headers too.
  const stopped = await ask('/a/created?stop')

  expect([stopped.status, stopped.headers.get('x-limit')]).toEqual([429, '100'])

  log.mockRestore()
  await stop()
})

test('a page has it in load, and a static site refuses it', async () => {
  const { ask, stop } = await serve(FILES)
  const [old, lost] = await Promise.all([ask('/old'), ask('/old?lost')])

  expect([old.status, old.headers.get('cache-control'), (await old.text()).includes('Gone')]).toEqual([410, 'public, max-age=60', true])
  expect(lost.status).toBe(404)

  await stop()

  await expect(build(await makeApp({ 'app/views/index.tsx': "export const load = ({ response }) => { response.headers.set('a', 'b') }\n\nexport default () => <p />" }))).rejects.toThrow('"response" needs a server')
})

test('the types of the answer stay, and the name belongs to tsugo', async () => {
  const send = (line: string) => `import { http } from '@tsugo/core/http'\n\nexport async function send() {\n  const result = await http.get('/a/created')\n\n  if (result.ok) ${line}\n}\n`
  const good = await makeApp({ ...FILES, 'app/lib/send.ts': send('return result.data.id.toFixed()') })
  const bad = await makeApp({ ...FILES, 'app/lib/send.ts': send('return result.data.name') })

  await prepare(good)
  await checkTypes(good)

  await prepare(bad)
  await expect(checkTypes(bad)).rejects.toThrow("Property 'name' does not exist")

  await expect(prepare(await makeApp({ ...FILES, 'app/deps/response.ts': 'export default 1' }))).rejects.toThrow('the name "response" is already in use by tsugo')
})

test('a Response with a text and no type is a text, and not a file that the browser saves', async () => {
  const { ask, stop } = await serve({
    'tsugo.config.ts': SERVER,
    'app/views/index.tsx': page('Home'),
    'app/hooks/refused.ts': "export const before = [{ action: () => new Response('Wait a moment', { status: 429 }) }]",
    'app/actions/refused.ts': 'export default () => null',
    'config/routes.ts': routesFile(...['text', 'long', 'bytes', 'latin', 'typed', 'none', 'slow', 'stopped'].map(name => `get('/a/${name}', 'a/${name}')`)),
    'app/actions/a.ts': `
const late = () => new ReadableStream({
  async pull(controller) {
    await Bun.sleep(30)

    controller.enqueue(new TextEncoder().encode('late'))
    controller.close()
  },
})

const broken = () => new ReadableStream({ pull: controller => controller.error(new Error('no')) })

export const text = ({ cookies }) => {
  cookies.set('a', '1')

  return new Response('Olá, 世界')
}

export const long = () => new Response('é'.repeat(100_001))
export const bytes = () => new Response(new Uint8Array([137, 80, 78, 71, 0, 1]))
export const latin = () => new Response(new Uint8Array([225, 79, 108]))
export const typed = () => new Response('a{}', { headers: { 'content-type': 'text/css' } })
export const none = () => new Response(null, { status: 204 })
export const slow = () => new Response(late())
export const stopped = () => new Response(broken())
`,
  })

  const see = async (path: string) => {
    const response = await ask(path)

    return [response.headers.get('content-type'), (await response.text().catch(() => 'stopped')).length]
  }

  const text = 'text/plain; charset=utf-8'

  expect(await see('/a/text')).toEqual([text, 7])
  expect(await see('/a/long')).toEqual([text, 100_001])
  expect(await see('/refused')).toEqual([text, 13])
  // Bun sends these as application/octet-stream.
  expect(await see('/a/bytes')).toEqual([null, 6])
  expect(await see('/a/latin')).toEqual([null, 3])
  expect(await see('/a/typed')).toEqual(['text/css', 3])
  expect(await see('/a/none')).toEqual([null, 0])
  expect(await see('/a/slow')).toEqual([null, 4])
  expect((await see('/a/stopped'))[0]).not.toBe(text)

  await stop()
})
