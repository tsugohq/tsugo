import type { Options } from '@tsugo/plugins/openid-connect/types'

/** The build replaces this file with the options of the app. */
export const options: Options = {
  issuer: { env: 'OIDC_ISSUER' },
  clientId: { env: 'OIDC_CLIENT_ID' },
  clientSecret: { env: 'OIDC_CLIENT_SECRET' },
  scopes: ['openid', 'email', 'profile'],
  params: {},
  path: '/auth',
  afterSignIn: '/',
  afterSignOut: '/',
  afterError: '/',
  endSession: false,
  runtime: false,
}
