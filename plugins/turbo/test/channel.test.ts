import { afterAll, expect, spyOn, test } from 'bun:test'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { createDev } from '@tsugo/core/adapters/dev'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'
import { readSse } from '@tsugo/core/runtime/sse'

import { makeApp, removeApps, serve, writeFiles } from '@test/app'
import { LIVE } from '@test/live'

afterAll(removeApps)

type Fetch = (request: Request) => Response | Promise<Response>

const ask = (path: string, init: RequestInit = {}) => new Request(`http://localhost${path}`, init)

/** A person of a team, who can listen and send. */
async function enter(answer: Fetch, team: string) {
  const entered = await answer(ask('/enter', { method: 'POST', body: new URLSearchParams({ team }) }))
  const cookie = entered.headers.get('set-cookie')!.split(';')[0]!

  return {
    send: (path: string, values: Record<string, string> = {}, headers: Record<string, string> = {}) => answer(ask(path, { method: 'POST', headers: { cookie, ...headers }, body: new URLSearchParams(values) })),
    listen: (path = '/_channels/chat', headers: Record<string, string> = {}) => answer(ask(path, { headers: { cookie, ...headers } })),
  }
}

/** Collects the messages while the test works. */
function read(response: Response) {
  const messages: string[] = []
  const names: string[] = []

  const ended = (async () => {
    for await (const { event, data } of readSse(response.body!)) {
      names.push(event)

      if (event === 'message') messages.push(data)
    }
  })()

  return { messages, names, ended }
}

/** A busy computer gives the messages later. If they never come, the "expect" after it shows what is missing. */
async function until(isTrue: () => boolean) {
  for (let i = 0; i < 1000 && !isTrue(); i++) await Bun.sleep(10)
}

test('a tag goes to all who listen, and to no other team', async () => {
  const root = await makeApp(LIVE)
  const { answer, leave } = await serve(root)

  await checkTypes(root)

  // The files of tests share one process, in an order that is not the same on each computer. A new team has no messages from them.
  const team = crypto.randomUUID()

  const [ana, bia, other] = await Promise.all([enter(answer, team), enter(answer, team), enter(answer, 'blue')])
  const response = await ana.listen()

  expect(response.headers.get('content-type')).toBe('text/event-stream')
  expect(response.headers.get('cache-control')).toContain('no-transform')

  const pages = [response, await bia.listen(), await other.listen()].map(read)

  await ana.send('/chat', { text: '<b>hello</b>' })
  await until(() => pages[0]!.messages.length > 0 && pages[1]!.messages.length > 0)

  // If the other team gets it by mistake, it is a moment later.
  await Bun.sleep(50)

  expect(pages.map(({ messages }) => messages.length)).toEqual([1, 1, 0])
  expect(pages.map(({ names }) => names[0])).toEqual(['open', 'open', 'open'])

  const [text] = pages[1]!.messages as [string]

  expect(text).toStartWith('<turbo-stream action="append" target="messages"><template><li id="message_0">&lt;b&gt;hello')
  expect(text).toContain('data-src="/_tsugo/star')

  // A server that stops ends the connections.
  leave()

  await Promise.all(pages.map(({ ended }) => ended))
})

test('the hooks and the function decide who listens', async () => {
  const { answer } = await serve(await makeApp(LIVE))
  const ana = await enter(answer, 'red')

  const stranger = await answer(ask('/_channels/chat'))

  expect([stranger.status, stranger.headers.get('location')]).toEqual([302, '/enter'])
  expect((await ana.listen('/_channels/chat', { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
  expect((await ana.listen('/_channels/rooms/8')).status).toBe(404)
  expect((await ana.listen('/_channels/other')).status).toBe(404)

  const room = await ana.listen('/_channels/rooms/7')

  expect(room.status).toBe(200)

  await room.body!.cancel()

  const log = spyOn(console, 'error').mockImplementation(() => {})

  expect((await ana.listen('/_channels/empty')).status).toBe(500)
  expect(String(log.mock.calls[0]![1])).toContain('app/channels/empty.ts must return the name of the channel')

  log.mockRestore()
})

test('the tags keep their order, an error stops only one, and the person has a number', async () => {
  const { answer } = await serve(await makeApp(LIVE))
  const ana = await enter(answer, 'green')
  const page = read(await ana.listen())
  const log = spyOn(console, 'error').mockImplementation(() => {})

  await ana.send('/chat/again', {}, { 'x-turbo-request-id': 'number-1' })
  await until(() => page.messages.length >= 3)

  expect(page.messages.map(text => /first|second|from an action/.exec(text)?.[0])).toEqual(['first', 'second', 'from an action'])
  expect(page.messages[1]).toEndWith('<turbo-stream request-id="number-1" action="refresh"></turbo-stream>')
  expect(String(log.mock.calls[0]![1])).toContain('broken component')

  // A text from outside cannot become HTML.
  await ana.send('/chat/again', {}, { 'x-turbo-request-id': '"><script>' })
  await until(() => page.messages.length >= 6)

  expect(page.messages.at(-2)).toEndWith('<turbo-stream action="refresh"></turbo-stream>')

  log.mockRestore()
})

test('100 refreshes in a second become a few, and the last change is never lost', async () => {
  const { answer } = await serve(await makeApp(LIVE))
  const [ana, bia] = await Promise.all([enter(answer, 'many'), enter(answer, 'many')])
  const page = read(await ana.listen())

  await Promise.all([ana.send('/chat/many', {}, { 'x-turbo-request-id': 'a' }), bia.send('/chat/many', {}, { 'x-turbo-request-id': 'b' })])

  const before = page.messages.length

  await Bun.sleep(600)

  expect(before).toBeGreaterThanOrEqual(1)
  expect(page.messages.length).toBeGreaterThan(before)
  expect(page.messages.length).toBeLessThan(6)

  // Both changed something, so nobody can ignore the last one.
  expect(page.messages[1]).toBe('<turbo-stream action="refresh"></turbo-stream>')
})

test('a static site has no channels', async () => {
  const root = await makeApp({ 'tsugo.config.ts': `import { turbo } from '@tsugo/plugins/turbo'\nexport default { name: 'Shop', url: 'http://localhost', output: 'static', plugins: [turbo()] }` })

  await Promise.all(['config/routes.ts', 'app/actions/orders/create.ts', 'app/actions/pay.ts', 'app/actions/notes/create.tsx', 'app/actions/notes/update.ts'].map(name => Bun.file(join(root, name)).delete()))
  await writeFiles(root, { 'app/channels/orders.ts': 'export default () => "orders"' })

  await expect(prepare(root)).rejects.toThrow('app/channels/orders.ts needs a server')
})

test('a Go action sends a tag too, also after its answer', async () => {
  const root = await makeApp({
    ...LIVE,
    'app/actions/chat/tell.go': `package chat

import (
	"context"
	"time"

	"go.tsugo.dev/sdk"
	"go.tsugo.dev/sdk/turbo"
)

type TellContext struct {
	Team string \`json:"team"\`
}

func Tell(c *tsugo.Ctx[TellContext], _ tsugo.None) (tsugo.None, error) {
	name := "team:" + c.Values.Team
	later := context.WithoutCancel(c)

	go func() {
		time.Sleep(50 * time.Millisecond)

		_ = turbo.Broadcast(later, name, \`<turbo-stream action="remove" target="b"></turbo-stream>\`)
	}()

	return tsugo.None{}, turbo.Broadcast(c, name, "<turbo-stream action=\\"refresh\\">\\n</turbo-stream>")
}
`,
  })

  mkdirSync(join(root, 'node_modules/@tsugo'), { recursive: true })
  symlinkSync(join(import.meta.dir, '../../../packages/core'), join(root, 'node_modules/@tsugo/core'))

  const dev = await createDev(root, () => {})
  const ana = await enter(dev.fetch, 'go')
  const page = read(await ana.listen())
  const told = await dev.fetch(ask('/chat/tell', { headers: { 'cookie': (await enterCookie(dev.fetch, 'go')), 'x-turbo-request-id': 'n1' } }))

  expect(told.status).toBe(204)

  await until(() => page.messages.length >= 2)

  expect(page.messages).toEqual(['<turbo-stream request-id="n1" action="refresh">\n</turbo-stream>', '<turbo-stream action="remove" target="b"></turbo-stream>'])

  // A new version of the app has new functions, so the page connects again.
  await writeFiles(root, { 'app/channels/empty.ts': 'export default () => "new"' })
  await page.ended

  const next = read(await ana.listen('/_channels/empty'))

  await dev.close()
  await next.ended

  expect(next.names).toEqual(['open'])
})

const enterCookie = async (answer: Fetch, team: string) => (await answer(ask('/enter', { method: 'POST', body: new URLSearchParams({ team }) }))).headers.get('set-cookie')!.split(';')[0]!
