import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test'

import { Window } from 'happy-dom'

const KEY = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'
const window = new Window({ url: 'https://example.com' })
const names = ['window', 'document', 'navigator', 'Notification', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT'] as const
const before = names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
const setGlobal = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

setGlobal('window', window)
setGlobal('document', window.document)

// Testing Library looks for the browser when it loads.
const { act, cleanup, renderHook, waitFor } = await import('@testing-library/react')

// Without the build, there is no key. A mock stays for all the test files, so only this one can look at the real module.
const { publicKey: keyWithoutBuild } = await import('@tsugo/plugins/push-notifications/key')

await mock.module('@tsugo/plugins/push-notifications/key', () => ({ publicKey: KEY }))

const { usePushNotification } = await import('@tsugo/plugins/push-notifications/react')
const { subscribe, unsubscribe } = await import('@tsugo/plugins/push-notifications/browser')

const device = { endpoint: 'https://push.example.com/a', keys: { p256dh: 'p', auth: 'a' } }

type Values = { permission?: string; answer?: string; oldKey?: Uint8Array; isOn?: boolean; agent?: string; touch?: number; hasPush?: boolean }

/** A browser with a push service. */
function useBrowser({ permission = 'default', answer = 'granted', oldKey = Buffer.from(KEY, 'base64url'), isOn = false, agent = 'Chrome', touch = 0, hasPush = true }: Values = {}) {
  const log: string[] = []

  const subscription = {
    options: { applicationServerKey: new Uint8Array(oldKey).buffer },
    toJSON: () => device,

    unsubscribe: async () => {
      isOn = false
      log.push('unsubscribe')
    },
  }

  const pushManager = {
    getSubscription: async () => (isOn ? subscription : null),

    subscribe: async ({ applicationServerKey }: { applicationServerKey: Uint8Array }) => {
      isOn = true
      log.push(`subscribe ${applicationServerKey.length}`)

      return subscription
    },
  }

  const serviceWorker = { getRegistration: async () => ({ pushManager }), register: async (file: string) => void log.push(file), ready: Promise.resolve({ pushManager }) }

  const Notification = {
    permission,

    requestPermission: async () => {
      log.push('question')

      return (Notification.permission = answer)
    },
  }

  setGlobal('navigator', { userAgent: agent, platform: agent, maxTouchPoints: touch, ...(hasPush ? { serviceWorker } : {}) })
  setGlobal('matchMedia', () => ({ matches: false }))
  setGlobal('Notification', Notification)

  if (hasPush) {
    Object.assign(window, { PushManager: {}, Notification })
  } else {
    delete (window as { PushManager?: object }).PushManager
  }

  return { log, Notification }
}

beforeEach(() => void useBrowser())

afterEach(cleanup)

afterAll(async () => {
  for (const [name, descriptor] of before) {
    if (descriptor) {
      Object.defineProperty(globalThis, name, descriptor)
    } else {
      delete (globalThis as Record<string, unknown>)[name]
    }
  }

  await window.happyDOM.close()
})

async function start(values?: Values) {
  const browser = useBrowser(values)
  const { result } = renderHook(usePushNotification)

  expect(result.current.status).toBe('loading')

  await waitFor(() => expect(result.current.status).not.toBe('loading'))

  return { ...browser, result }
}

test('without the build, there is no key', () => {
  expect(keyWithoutBuild).toBe('')
})

test('a person turns the messages on, and then off', async () => {
  const { result, log } = await start()

  expect(result.current).toMatchObject({ status: 'off', device: null })
  expect(await act(() => result.current.turnOn())).toEqual(device)
  expect(result.current).toMatchObject({ status: 'on', device })
  expect(await act(() => result.current.turnOff())).toEqual(device)
  expect(result.current).toMatchObject({ status: 'off', device: null })
  expect(log).toEqual(['question', '/sw.js', 'subscribe 65', 'unsubscribe'])
  expect(await unsubscribe()).toBeNull()
})

test.each([['denied', 'blocked'], ['default', 'off']])('the answer "%s" gives the status "%s", and no device', async (answer, status) => {
  const { result } = await start({ answer })

  expect(await act(() => result.current.turnOn())).toBeNull()
  expect(result.current.status).toBe(status as 'off')
})

test.each<[Values, string]>([
  [{ permission: 'denied' }, 'blocked'],
  [{ hasPush: false }, 'unsupported'],
  [{ hasPush: false, agent: 'iPhone' }, 'install'],
  [{ hasPush: false, agent: 'MacIntel', touch: 5 }, 'install'],
  [{ isOn: true, permission: 'granted' }, 'on'],
])('%j is "%s"', async (values, status) => {
  const { result, log } = await start(values)

  expect(result.current.status).toBe(status as 'on')

  if (status !== 'on') expect(await act(() => result.current.turnOn())).toBeNull()

  expect(log).toEqual([])
})

test('a new key of the server replaces the old one', async () => {
  const { log } = useBrowser({ isOn: true, oldKey: new Uint8Array(65) })

  await subscribe(KEY)

  expect(log).toEqual(['question', '/sw.js', 'unsubscribe', 'subscribe 65'])
  await expect(subscribe('')).rejects.toThrow('tsugo.config.ts')
})

test('the person changes the permission in the settings, and comes back', async () => {
  const { result, Notification } = await start({ permission: 'denied' })

  Notification.permission = 'default'

  act(() => void window.document.dispatchEvent(new window.Event('visibilitychange')))

  await waitFor(() => expect(result.current.status).toBe('off'))
})
