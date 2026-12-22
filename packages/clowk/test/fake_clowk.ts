import { exportJWK, generateKeyPair, SignJWT } from 'jose'

export const KEY = 'pk_test_app'

/** A server with the same answers as the API of Clowk (api/v1/instances, api/v1/sessions and the JWKS). */
export async function startClowk() {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const other = await generateKeyPair('RS256')
  const keys = [{ ...(await exportJWK(publicKey)), kid: 'one', alg: 'RS256', use: 'sig' }]

  const state = { calls: [] as string[], refused: false, down: false, life: 3600, refreshTokens: new Set<string>() }

  type Options = { audience?: string; issuer?: string; life?: number; forged?: boolean; claims?: object }

  const token = ({ audience = KEY, issuer = 'clowk', life = state.life, forged = false, claims = {} }: Options = {}) =>
    new SignJWT({ email: 'ana@example.com', email_verified: true, name: 'Ana', avatar_url: '', ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'one' })
      .setSubject('user_1')
      .setIssuer(issuer)
      .setAudience(audience)
      .setExpirationTime(Math.floor(Date.now() / 1000) + life)
      .sign(forged ? other.privateKey : privateKey)

  const pair = async () => {
    const refresh = `rt_${crypto.randomUUID()}`

    state.refreshTokens.add(refresh)

    return Response.json({ access_token: await token(), refresh_token: refresh, token_type: 'Bearer', expires_in: state.life, refresh_expires_in: 604800, session_id: 's1' })
  }

  const no = (status: number) => Response.json({ error: 'no' }, { status })

  const server = Bun.serve({
    port: 0,
    hostname: 'localhost',

    async fetch(request) {
      const { pathname, searchParams } = new URL(request.url)

      state.calls.push(pathname)

      if (state.down) return no(503)

      if (pathname === '/.well-known/jwks.json') return Response.json({ keys })

      if (request.headers.get('x-clowk-publishable-key') !== KEY) return no(401)

      if (pathname === '/instances/search') {
        return searchParams.get('query') === `publishable_key:${KEY}` ? Response.json({ instance: { subdomain_url: `${server.url}` } }) : no(404)
      }

      if (state.refused) return no(401)

      const body = (await request.json()) as { refresh_token?: string }

      if (pathname === '/sessions/exchange') return pair()

      if (pathname === '/sessions/revoke') return new Response(null, { status: 204 })

      // Each refresh token works one time.
      return pathname === '/sessions/refresh' && state.refreshTokens.delete(body.refresh_token ?? '') ? pair() : no(401)
    },
  })

  return { state, token, api: `${server.url}`.replace(/\/$/, ''), stop: () => server.stop(true) }
}
