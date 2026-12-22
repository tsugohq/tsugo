import { docs } from '@tsugo/docs'
import { defineConfig } from '@tsugo/core'

export default defineConfig({
  name: 'Tsugo',
  url: 'https://tsugo.clowk.dev',
  output: 'static',
  pwa: { description: 'A web framework where a file is a route.', color: { light: '#ffffff', dark: '#0c0a09' } },

  plugins: [
    docs({
      brand: { name: 'Tsugo', version: 'v0.3' },
      links: [{ title: 'Blog', href: '/blog' }],
      action: { title: 'GitHub', href: 'https://github.com/tsugohq/tsugo' },
    }),
  ],
})
