import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { Glob } from 'bun'

import { createDev } from '@tsugo/core/adapters/dev'
import { build } from '@tsugo/core/build/build'
import { checkTypes } from '@tsugo/core/build/check'
import { pushNotifications } from '@tsugo/plugins/push-notifications'
import { publicKey } from '@tsugo/plugins/push-notifications/key'
import { WORKER } from '@tsugo/plugins/push-notifications/worker'

const KEY = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const folder = join(import.meta.dir, '.tmp')

afterAll(() => rmSync(folder, { recursive: true, force: true }))

const FILES = {
  'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, module: 'esnext', moduleResolution: 'bundler', target: 'esnext', lib: ['esnext', 'dom'], jsx: 'react-jsx', skipLibCheck: true, noEmit: true, types: ['bun'], paths: { '@/*': ['./app/*'] } } }),
  'tsugo.config.ts': `import { defineConfig } from '@tsugo/core'
import { pushNotifications } from '@tsugo/plugins/push-notifications'

export default defineConfig({ name: 'Shop', url: 'https://example.com', output: 'server', plugins: [pushNotifications({ publicKey: '${KEY}' })] })
`,
  'go.mod': 'module example.com/shop\n\ngo 1.27\n\nrequire go.tsugo.dev/sdk v0.0.0\n\nreplace go.tsugo.dev/sdk => ./node_modules/@tsugo/core/go\n',
  'config/routes.ts': `import { routes } from '@tsugo/core'\n\nexport default routes(({ post }) => {\n  post('/tell', 'tell')\n  post('/go', 'go')\n})\n`,
  'app/actions/tell.ts': `import { push } from '@tsugo/plugins/push-notifications'\n\nexport default async () => ({ sent: (await push.send([], { title: 'Hello' })).sent.length })\n`,
  'app/actions/go.go': `package actions

import (
	"go.tsugo.dev/sdk"
	"go.tsugo.dev/sdk/push"
)

type GoInput struct {
	Device push.Device \`json:"device"\`
}

type GoOutput struct {
	Gone int \`json:"gone"\`
}

func Go(c *tsugo.Ctx[tsugo.None], in GoInput) (GoOutput, error) {
	result, err := push.Send(c, []push.Device{in.Device}, push.Message{Title: "Hello", Badge: new(3)})

	return GoOutput{Gone: len(result.Gone)}, err
}
`,
  'app/components/bell.tsx': `'use client'

import { http } from '@tsugo/core/http'
import { usePushNotification } from '@tsugo/plugins/push-notifications/react'

export default function Bell() {
  const { status, turnOn, turnOff } = usePushNotification()

  async function join() {
    const device = await turnOn()

    if (device) await http.post('/go', { body: { device } })
  }

  return <button onClick={status === 'on' ? turnOff : join}>{status}</button>
}
`,
  'app/views/index.tsx': `import Bell from '@/components/bell'\n\nexport default () => <Bell />\n`,
}

async function makeApp(files: Record<string, string> = {}, hasIcon = true) {
  mkdirSync(folder, { recursive: true })

  const root = mkdtempSync(join(folder, 'app-'))

  await Promise.all(Object.entries({ ...FILES, ...files }).map(([name, text]) => Bun.write(join(root, name), text)))

  if (hasIcon) await Bun.write(join(root, 'public/icon.png'), await new Bun.Image(PIXEL).resize(600, 600, { fit: 'fill' }).png().bytes())

  mkdirSync(join(root, 'node_modules/@tsugo'), { recursive: true })
  symlinkSync(join(import.meta.dir, '../../../packages/core'), join(root, 'node_modules/@tsugo/core'))

  await Bun.spawn(['go', 'mod', 'tidy'], { cwd: root, stderr: 'ignore' }).exited

  return root
}

/** The files that a browser gets. */
async function scriptsOf(html: string, get: (path: string) => Promise<Response>) {
  const queue = [...html.matchAll(/\/_tsugo\/[\w./-]+\.js/g)].map(([path]) => path)
  const found = new Map<string, string>()

  for (const path of queue) {
    if (found.has(path)) continue

    const text = await (await get(path)).text()

    found.set(path, text)
    queue.push(...[...text.matchAll(/["'](?:\.\/|\/_tsugo\/)([\w./-]+\.js)["']/g)].map(([, name]) => `/_tsugo/${name}`))
  }

  return [...found.values()].join('\n')
}

test('an app builds with the worker, and its types are correct in TypeScript and Go', async () => {
  const root = await makeApp()

  await build(root)
  await checkTypes(root)

  const read = (pattern: string) => Promise.all([...new Glob(pattern).scanSync(join(root, 'out'))].map(name => Bun.file(join(root, 'out', name)).text()))
  const [worker] = await read('**/sw.js')

  expect(worker).toContain("addEventListener('fetch'")
  expect(worker).toContain("addEventListener('push'")
  expect((await read('**/_tsugo/*.js')).join('')).toContain(KEY)
})

test('in dev, the browser has the key, and the worker has only the messages', async () => {
  const dev = await createDev(await makeApp(), () => {})
  const get = (path: string) => dev.fetch(new Request(`http://localhost${path}`))
  const html = await (await get('/')).text()
  const worker = await (await get('/sw.js')).text()

  expect(html).toContain('loading</button>')
  expect(await scriptsOf(html, get)).toContain(KEY)
  expect(worker).toContain("addEventListener('push'")
  expect(worker).not.toContain("addEventListener('fetch'")

  await dev.close()
})

test('an app without an icon gets a clear message, and a wrong key too', async () => {
  await expect(build(await makeApp({}, false))).rejects.toThrow('The plugin "push-notifications" is for a PWA, and this app is not one. Add public/icon.png')
  expect(publicKey).toBe('')
  expect(() => pushNotifications({ publicKey: 'abc' })).toThrow('Make the keys with')
})

type Page = { focus: () => Promise<void>; navigate: (url: string) => Promise<object | null> }

/** Runs the worker as a browser does. */
function startWorker(pages: Page[] = []) {
  const listeners = new Map<string, (event: object) => void>()
  const calls: unknown[] = []

  const self = {
    location: { origin: 'https://example.com' },
    addEventListener: (name: string, run: (event: object) => void) => listeners.set(name, run),
    registration: { showNotification: async (...values: unknown[]) => void calls.push(values) },
    navigator: { setAppBadge: async (count: number) => void calls.push(count) },
    clients: { matchAll: async () => pages, openWindow: async (url: string) => void calls.push(url) },
  }

  new Function('self', WORKER)(self)

  const send = async (name: string, event: object) => {
    let work: Promise<unknown> | undefined

    listeners.get(name)!({ ...event, waitUntil: (value: Promise<unknown>) => (work = value) })

    await work
  }

  return { calls, send }
}

test('the worker shows each message, also an empty one, and changes the number', async () => {
  const { calls, send } = startWorker()

  await send('push', { data: { json: () => ({ title: 'New order', body: 'Ana', url: '/orders/7', badge: 3, tag: 'o' }) } })
  await send('push', { data: null })

  expect(calls).toEqual([['New order', { body: 'Ana', tag: 'o', icon: '/icon.png', data: { url: '/orders/7' } }], 3, ['New message', { body: undefined, tag: undefined, icon: '/icon.png', data: { url: '/' } }]])
})

test('a touch moves the open page, or opens a new one', async () => {
  const moved: string[] = []
  const touch = { notification: { close: () => {}, data: { url: '/orders/7' } } }

  const page = (result: object | null): Page => ({
    focus: async () => {},

    navigate: async url => {
      moved.push(url)

      return result
    },
  })

  const open = startWorker([page({})])
  const stuck = startWorker([page(null)])
  const closed = startWorker()

  for (const { send } of [open, stuck, closed]) await send('notificationclick', touch)

  expect(moved).toEqual(['https://example.com/orders/7', 'https://example.com/orders/7'])
  expect([open.calls, stuck.calls, closed.calls]).toEqual([[], ['https://example.com/orders/7'], ['https://example.com/orders/7']])
})
