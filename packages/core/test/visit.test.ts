import { expect, test } from 'bun:test'

import { policyOf } from '@tsugo/core/runtime/csp'
import { isOpened } from '@tsugo/core/runtime/flash'
import { redirect } from '@tsugo/core/runtime/responses'
import { forVisit } from '@tsugo/core/runtime/visit'

const HERE = 'https://shop.example.com'

const ask = (headers: Record<string, string> = {}) => new Request('http://10.0.0.1:3000/pay', { headers })

test('a script gets the address of another site, and a normal request gets the redirect', () => {
  const away = redirect('https://pay.example.com/1', 303)

  away.headers.append('set-cookie', 'a=1')

  const answer = forVisit(ask({ 'x-tsugo-visit': 'page' }), away, HERE)

  expect([answer.status, answer.headers.get('x-tsugo-go'), answer.headers.get('location')]).toEqual([204, 'https://pay.example.com/1', null])
  expect(answer.headers.getSetCookie()).toEqual(['a=1'])
  expect(forVisit(ask(), away, HERE)).toBe(away)
})

test('a redirect in the same site stays, also behind a proxy', () => {
  const visit = { 'x-tsugo-visit': 'page' }
  const stays = (response: Response, request = ask(visit)) => forVisit(request, response, HERE) === response

  expect(stays(redirect('/orders'))).toBe(true)
  expect(stays(redirect(`${HERE}/orders`))).toBe(true)
  expect(stays(redirect('https://www.example.com/orders'), ask({ ...visit, origin: 'https://www.example.com' }))).toBe(true)
  expect(stays(redirect('//evil.example.com'))).toBe(false)
  expect(stays(new Response('created', { status: 201, headers: { location: 'https://other.example.com' } }))).toBe(true)
  expect(stays(new Response('ok'))).toBe(true)
})

test('only a page that the person sees uses a message', () => {
  const isSeen = (visit: string) => isOpened(ask({ 'x-tsugo-visit': visit, 'sec-fetch-dest': 'empty' }))

  expect(['page', 'frame', 'prefetch'].map(isSeen)).toEqual([true, false, false])
})

test('the policy permits the styles of a plugin, but not next to unsafe-inline', () => {
  const plugins = [{ name: 'bar', styles: ['a{}'] }]
  const hash = `'sha256-${new Bun.CryptoHasher('sha256').update('a{}').digest('base64')}'`

  expect(policyOf({ csp: true, plugins }, {})).toContain(`style-src 'self' ${hash};`)
  expect(policyOf({ csp: { styles: "'unsafe-inline'" }, plugins }, {})).toContain("style-src 'self' 'unsafe-inline';")
})
