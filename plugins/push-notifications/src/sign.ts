import { createECDH, createPrivateKey, sign } from 'node:crypto'

/** The services accept 24 hours at most. */
const LIFE = 12 * 60 * 60

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

/** Proves to a push service which server sends, as RFC 8292 says. It gives the header "Authorization". */
export function createSigner(privateKey: string, contact: string) {
  const secret = Buffer.from(privateKey, 'base64url')

  if (secret.length !== 32) throw new Error('PUSH_PRIVATE_KEY is not correct. Make the keys with: push-notifications keys')

  if (!/^(mailto:.+@|https:\/\/)/.test(contact)) throw new Error('PUSH_CONTACT must be an address for the push services: mailto:you@example.com')

  const pair = createECDH('prime256v1')

  pair.setPrivateKey(secret)

  const point = pair.getPublicKey()
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: privateKey, x: point.toString('base64url', 1, 33), y: point.toString('base64url', 33) } })

  return (endpoint: string) => {
    const text = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + LIFE, sub: contact })}`
    const signature = sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' })

    return `vapid t=${text}.${signature.toString('base64url')}, k=${point.toString('base64url')}`
  }
}
