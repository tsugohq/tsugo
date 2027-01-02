import { defineConfig, env } from '@tsugo/core'
import { oidc } from '@tsugo/plugins/openid-connect'

export default defineConfig({
  name: 'Panel',
  url: env('APP_URL'),
  output: 'server',

  // The photo of the person comes from the provider.
  csp: { images: 'https:' },

  plugins: [oidc({ afterSignIn: '/account' })],
})
