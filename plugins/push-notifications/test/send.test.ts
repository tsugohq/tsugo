import { expect, test } from 'bun:test'
import { createPublicKey, verify } from 'node:crypto'
import { join } from 'node:path'

import { type Device, push } from '@tsugo/plugins/push-notifications'
import { encrypt } from '@tsugo/plugins/push-notifications/encrypt'
import { createPush } from '@tsugo/plugins/push-notifications/send'

const env = { PUSH_PRIVATE_KEY: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94', PUSH_CONTACT: 'mailto:team@example.com' }
const keys = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }
const at = (endpoint: string): Device => ({ endpoint, keys })
const raw = (text: string) => Buffer.from(text, 'base64url')

/** Remembers the requests, and answers with the number in the address: /410. */
function service() {
  const requests: Array<{ url: string; headers: Headers }> = []

  const fake = createPush(() => env, async (url, init) => {
    requests.push({ url, headers: new Headers(init.headers) })

    const status = Number(new URL(url).pathname.slice(1))

    if (!status) throw new TypeError('no network')

    return new Response('the reason', { status })
  })

  return { requests, push: fake }
}

// The example of RFC 8291, appendix A. The Go test has the same one.
test('the encryption gives the text of the standard', () => {
  const body = encrypt('When I grow up, I want to be a watermelon', at('https://push.example.com'), { salt: raw('DGv6ra1nlYgDCS1FRnbzlw'), privateKey: raw('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') })

  expect(Buffer.from(body).toString('base64url')).toBe(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  )
})

test('it sorts the devices, and keeps the other data of each one', async () => {
  const { push } = service()
  const devices = [201, 410, 404, 503, 0].map((status, id) => ({ ...at(`https://push.example.com/${status}`), id }))
  const { sent, gone, failed } = await push.send(devices, { title: 'Hello' })

  expect(sent.map(({ id }) => id)).toEqual([0])
  expect(gone.map(({ id }) => id).sort()).toEqual([1, 2])
  expect(failed.map(({ device, error }) => [device.id, error.message]).sort()).toEqual([[3, 'The push service answered 503: the reason'], [4, 'no network']])
})

test('one device needs no list, and the server proves who it is', async () => {
  const { push, requests } = service()

  await push.send(at('https://push.example.com/201'), { title: 'Hello', ttl: 60, urgency: 'low' })

  const { headers } = requests[0]!
  const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(headers.get('authorization')!)!
  const [head, claims, signature] = token!.split('.') as [string, string, string]
  const point = raw(key!)
  const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.toString('base64url', 1, 33), y: point.toString('base64url', 33) } })

  expect(Object.fromEntries(headers)).toMatchObject({ 'ttl': '60', 'urgency': 'low', 'content-encoding': 'aes128gcm' })
  expect(JSON.parse(raw(claims).toString())).toMatchObject({ aud: 'https://push.example.com', sub: 'mailto:team@example.com' })
  expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, raw(signature))).toBe(true)
})

test('a very large answer does not come into the memory', async () => {
  const large = Bun.gzipSync(new Uint8Array(20_000_000).fill(97))
  let isEnded = false

  const stream = new ReadableStream({
    start: controller => controller.enqueue(large),
    cancel: () => void (isEnded = true),
  })

  const options: BunFetchRequestInit[] = []

  const fake = createPush(() => env, async (_, init) => {
    options.push(init)

    return new Response(stream, { status: 500, headers: { 'content-encoding': 'gzip' } })
  })

  const { failed } = await fake.send(at('https://push.example.com/500'), { title: 'Hello' })

  expect(failed[0]!.error.message.length).toBeLessThan(250)
  expect([isEnded, options[0]!.decompress]).toEqual([true, false])
})

test('an address of a private network receives nothing', async () => {
  const { push, requests } = service()
  const addresses = ['http://push.example.com/201', 'https://localhost/201', 'https://10.0.0.1/201', 'https://[::1]/201', 'https://db.internal/201', 'https://push.example.com:8443/201', 'none']

  expect((await push.send(addresses.map(at), { title: 'Hello' })).failed).toHaveLength(addresses.length)
  expect(requests).toEqual([])
})

test.each([
  [{}, 'a', 'must have a value'],
  [{ ...env, PUSH_PRIVATE_KEY: 'AAAA' }, 'a', 'PUSH_PRIVATE_KEY is not correct'],
  [{ ...env, PUSH_CONTACT: 'team' }, 'a', 'PUSH_CONTACT must be'],
  [env, 'a'.repeat(4000), 'too large'],
])('a wrong key or message: %#', async (values, title, message) => {
  await expect(createPush(() => values).send([], { title })).rejects.toThrow(message)
})

test('push reads the environment, and the command makes keys that work', async () => {
  const run = (...args: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, '../bin/push-notifications.mjs'), ...args])
  const text = run('keys').stdout.toString()

  Object.assign(process.env, { PUSH_PRIVATE_KEY: /PUSH_PRIVATE_KEY=(\S+)/.exec(text)![1], PUSH_CONTACT: 'https://example.com' })

  expect(await push.send([], { title: 'Hello' })).toEqual({ sent: [], gone: [], failed: [] })
  expect(run().exitCode).toBe(1)

  delete process.env.PUSH_PRIVATE_KEY
  delete process.env.PUSH_CONTACT
})
