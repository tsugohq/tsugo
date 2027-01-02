import { createHash, generateKeyPairSync, sign } from 'node:crypto'

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const others = generateKeyPairSync('rsa', { modulusLength: 2048 })

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

type Claims = Record<string, unknown>

/** What a test changes in the answers. */
export type Mistakes = { claims?: Claims; info?: Claims | null; hasWrongKey?: boolean; tokenError?: string; hasEnd?: boolean; methods?: string[] }

export const ANA = { sub: 'u1', email: 'ana@example.com', email_verified: true, name: 'Ana', picture: 'https://cdn.example.com/ana.png' }

/** A small provider of OpenID Connect, which checks what the app sends. */
export function startProvider(secret: string | null = 'secret', mistakes: Mistakes = {}) {
  const codes = new Map<string, URLSearchParams>()
  const seen: string[] = []

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',

    async fetch(request): Promise<Response> {
      const { pathname } = new URL(request.url)

      seen.push(pathname)

      if (pathname === '/.well-known/openid-configuration') {
        return Response.json({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          ...(mistakes.info !== undefined && { userinfo_endpoint: `${issuer}/userinfo` }),
          ...(mistakes.hasEnd && { end_session_endpoint: `${issuer}/logout` }),
          ...(mistakes.methods && { token_endpoint_auth_methods_supported: mistakes.methods }),
          response_types_supported: ['code'],
          id_token_signing_alg_values_supported: ['RS256'],
        })
      }

      if (pathname === '/jwks') return Response.json({ keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] })

      if (pathname === '/userinfo') return mistakes.info ? Response.json(mistakes.info) : new Response(null, { status: 503 })

      if (pathname === '/token') return token(request, new URLSearchParams(await request.text()))

      return new Response(null, { status: 404 })
    },
  })

  const issuer: string = server.url.origin

  function token(request: Request, body: URLSearchParams) {
    const asked = codes.get(body.get('code')!)
    const basic = request.headers.get('authorization')
    const given = basic ? atob(basic.slice(6)).split(':')[1] : body.get('client_secret')

    codes.delete(body.get('code')!)

    if (mistakes.tokenError) return Response.json({ error: mistakes.tokenError }, { status: 400 })

    if (given !== secret) return Response.json({ error: 'invalid_client' }, { status: 401, headers: { 'www-authenticate': 'Basic' } })

    const isCorrect = asked && createHash('sha256').update(body.get('code_verifier')!).digest('base64url') === asked.get('code_challenge') && body.get('redirect_uri') === asked.get('redirect_uri')

    if (!isCorrect) return Response.json({ error: 'invalid_grant' }, { status: 400 })

    const now = Math.floor(Date.now() / 1000)
    const claims = { iss: issuer, aud: asked.get('client_id'), iat: now, exp: now + 60, nonce: asked.get('nonce'), ...(mistakes.claims ?? ANA) }
    const text = `${part({ alg: 'RS256', kid: 'k1' })}.${part(claims)}`
    const proof = sign('sha256', Buffer.from(text), (mistakes.hasWrongKey ? others : keys).privateKey).toString('base64url')

    return Response.json({ access_token: 'access', token_type: 'Bearer', expires_in: 60, id_token: `${text}.${proof}` })
  }

  /** The person says yes. It gives the address that the browser opens next. */
  function accept(address: string): string {
    const { origin, pathname, searchParams } = new URL(address)

    if (origin !== issuer || pathname !== '/authorize') throw new Error(`${address} is not the page of the provider`)

    const code = crypto.randomUUID()

    codes.set(code, searchParams)

    return `${searchParams.get('redirect_uri')}?${new URLSearchParams({ code, state: searchParams.get('state')! })}`
  }

  return { issuer, accept, seen, mistakes, stop: () => server.stop(true) }
}
