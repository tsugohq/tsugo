import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test'

import { Window } from 'happy-dom'

import type { OIDCUser } from '@tsugo/plugins/openid-connect/react'

const window = new Window({ url: 'https://example.com/cart?a=1' })
const names = ['window', 'document', 'location', 'fetch', 'IS_REACT_ACT_ENVIRONMENT'] as const
const before = names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
const setGlobal = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

const ANA: OIDCUser = { id: 'u1', email: 'ana@example.com', email_verified: true, name: 'Ana', picture: null }

const opened: string[] = []

setGlobal('window', window)
setGlobal('document', window.document)
setGlobal('location', { pathname: '/cart', search: '?a=1', assign: (address: string) => opened.push(address) })

// Testing Library looks for the browser when it loads.
const { cleanup, renderHook, waitFor } = await import('@testing-library/react')
const { useOIDC } = await import('@tsugo/plugins/openid-connect/react')

const answers: Array<() => Response | Promise<Response>> = []
const asked: string[] = []

beforeEach(() => {
  setGlobal('fetch', async (address: string) => {
    asked.push(address)

    return answers.shift()!()
  })
})

afterEach(() => {
  cleanup()

  opened.length = 0
  asked.length = 0
})

afterAll(() => {
  for (const [name, value] of before) {
    if (value) Object.defineProperty(globalThis, name, value)
    else Reflect.deleteProperty(globalThis, name)
  }
})

test('with the user of the page, there is no request', () => {
  expect(renderHook(() => useOIDC(ANA)).result.current).toMatchObject({ status: 'signed-in', user: ANA })
  expect(renderHook(() => useOIDC(null)).result.current).toMatchObject({ status: 'signed-out', user: null })
  expect(asked).toEqual([])
})

test('without it, all the islands share one request, and an error can end at the next island', async () => {
  answers.push(() => Promise.reject(new Error('no network')), () => new Response(null, { status: 500 }), () => Response.json({ user: ANA }))

  const first = renderHook(() => useOIDC())

  expect(first.result.current.status).toBe('loading')

  await waitFor(() => expect(first.result.current.status).toBe('error'))

  renderHook(() => useOIDC())

  await waitFor(() => expect(asked).toHaveLength(2))
  await Bun.sleep(5)

  const third = renderHook(() => useOIDC())

  await waitFor(() => expect(third.result.current).toMatchObject({ status: 'signed-in', user: ANA }))

  expect(first.result.current.user).toEqual(ANA)

  renderHook(() => useOIDC())

  expect(asked).toEqual(['/auth/user', '/auth/user', '/auth/user'])
})

test('signIn opens the address of the plugin, and signOut sends a form without Turbo', () => {
  const { signIn, signOut } = renderHook(() => useOIDC(ANA)).result.current

  signIn()
  signIn({ returnTo: '/account', provider: 'staff' })

  expect(opened).toEqual(['/auth/sign_in?return_to=%2Fcart%3Fa%3D1', '/auth/sign_in?return_to=%2Faccount&provider=staff'])

  const sent: string[] = []

  window.HTMLFormElement.prototype.submit = function () {
    sent.push(this.outerHTML)
  }

  signOut()

  expect(sent).toEqual(['<form method="post" action="/auth/sign_out" data-turbo="false"></form>'])
})
