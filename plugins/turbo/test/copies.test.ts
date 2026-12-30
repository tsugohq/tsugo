import { afterAll, expect, test } from 'bun:test'

import { type SseEvent, readSse } from '@tsugo/core/runtime/sse'

import { type Files, makeApp, removeApps, serve } from '@test/app'
import { LIVE } from '@test/live'

afterAll(removeApps)

type Bus = { publish: (text: string) => void; all: Set<(text: string) => void> }

const all = new Set<(text: string) => void>()
const bus: Bus = { all, publish: text => all.forEach(receive => receive(text)) }

Object.assign(globalThis, { bus })

const FILES: Files = {
  ...LIVE,

  'config/turbo.ts': `
    import type { Messenger } from '@tsugo/plugins/turbo'
    const { bus } = globalThis as unknown as { bus: { publish: (text: string) => void; all: Set<(text: string) => void> } }
    export default {
      publish: text => bus.publish(text),
      subscribe(receive, connected) { bus.all.add(receive); connected() },
    } satisfies Messenger`,
}

function read(response: Response) {
  const events: SseEvent[] = []

  void (async () => {
    for await (const event of readSse(response.body!)) if (event.event === 'message') events.push(event)
  })()

  return events
}

test('three copies of the server: a change on one goes to the pages of all, one time', async () => {
  const copies = await Promise.all([1, 2, 3].map(async () => serve(await makeApp(FILES))))
  const ask = (path: string, init: RequestInit = {}) => new Request(`http://localhost${path}`, init)

  // The three copies have the same SESSION_SECRET, so the session of one is correct for the others.
  const entered = await copies[0]!.answer(ask('/enter', { method: 'POST', body: new URLSearchParams({ team: 'three' }) }))
  const cookie = entered.headers.get('set-cookie')!.split(';')[0]!

  const pages = await Promise.all(copies.map(async ({ answer }) => read(await answer(ask('/_channels/chat', { headers: { cookie } })))))
  const send = (copy: number, path: string, values = {}) => copies[copy]!.answer(ask(path, { method: 'POST', headers: { cookie, 'x-turbo-request-id': 'own-7' }, body: new URLSearchParams(values) }))

  await send(0, '/chat', { text: 'from the first' })
  await Bun.sleep(20)
  await send(2, '/chat', { text: 'from the third' })
  await Bun.sleep(50)

  for (const events of pages) {
    expect(events.map(({ data }) => /from the \w+/.exec(data)![0])).toEqual(['from the first', 'from the third'])

    // A browser that changes to another copy gets the same number, so it does not show the message two times.
    expect(events.map(({ id }) => id)).toEqual(pages[0]!.map(({ id }) => id))
  }

  // A trigger of a database sends only the name of the channel.
  bus.publish('team:three')
  await Bun.sleep(20)

  expect(pages.map(events => events.at(-1)!.data)).toEqual(Array(3).fill('<turbo-stream action="refresh"></turbo-stream>'))

  // The browser that made the change ignores its refresh, also when it listens to another copy.
  await Bun.sleep(600)
  await send(1, '/chat/again', {})
  await Bun.sleep(100)

  expect(pages.every(events => events.at(-1)!.data.includes('from an action') && events.some(({ data }) => data.includes('request-id="own-7"')))).toBe(true)

  copies.forEach(({ leave }) => leave())
})
