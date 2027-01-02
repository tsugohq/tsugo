import { join } from 'node:path'

import type { Plugin } from '@tsugo/core'

import { options as DEFAULTS } from '@tsugo/plugins/openid-connect/options'
import type { OpenIDConnectOptions, Options } from '@tsugo/plugins/openid-connect/types'

const fileOf = (name: string) => join(import.meta.dir, `${name}.ts`)

/**
 * Sign-in with a provider of OpenID Connect. Without options, it reads OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET.
 *
 * It brings GET /auth/sign_in, GET /auth/callback, GET /auth/user and POST /auth/sign_out. A line in config/routes.ts with the same
 * address replaces one.
 *
 * @example
 * plugins: [oidc()]
 * plugins: [oidc({ issuer: 'https://accounts.google.com', clientId: env('GOOGLE_ID'), clientSecret: env('GOOGLE_SECRET') })]
 */
export function oidc(given: OpenIDConnectOptions = {}): Plugin {
  const options: Options = { ...DEFAULTS, ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) }
  const { issuer, clientId, clientSecret, scopes, path, runtime } = options

  check(options)

  const texts = new Map([
    [fileOf('options'), `export const options = ${JSON.stringify(options)}\n`],
    [fileOf('path'), `export const path = ${JSON.stringify(path)}\n`],
  ])

  return {
    name: 'openid-connect',
    env: runtime ? [] : [issuer, clientId, clientSecret].flatMap(value => (typeof value === 'object' ? value.env : [])),

    routes: {
      file: fileOf('actions'),
      actions: [
        { method: 'GET', path: `${path}/sign_in`, name: 'signIn', origin: 'any' },
        { method: 'GET', path: `${path}/callback`, name: 'callback', origin: 'any' },
        { method: 'GET', path: `${path}/user`, name: 'user' },
        { method: 'POST', path: `${path}/sign_out`, name: 'signOut' },
      ],
    },

    bundler: [
      {
        name: 'tsugo-openid-connect',

        setup(builder) {
          builder.onLoad({ filter: /[\\/]openid-connect[\\/]src[\\/](options|path)\.ts$/ }, ({ path }) => {
            const contents = texts.get(path)

            return contents === undefined ? undefined : { loader: 'ts', contents }
          })
        },
      },
    ],
  }

  function check({ clientSecret, afterSignIn, afterSignOut, afterError }: Options) {
    // The build writes the options in the executable.
    if (typeof clientSecret === 'string') throw new Error("oidc(): \"clientSecret\" must not be in the code. Write clientSecret: env('OIDC_CLIENT_SECRET')")

    if (!/^(\/[\w-]+)+$/.test(path)) throw new Error(`oidc(): "path" is "${path}". Write it as in this example: '/auth'`)

    if (!scopes.includes('openid')) throw new Error('oidc(): "scopes" must have "openid"')

    for (const [name, page] of Object.entries({ afterSignIn, afterSignOut, afterError })) {
      if (!/^\/(?![/\\])/.test(page)) throw new Error(`oidc(): "${name}" must be a page of the app, for example '/account'`)
    }
  }
}

/** The same function, with the long name. */
export const openIDConnect = oidc
