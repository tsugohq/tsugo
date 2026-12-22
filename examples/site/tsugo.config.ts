import { docs } from '@tsugo/docs'
import { defineConfig } from 'tsugo'

export default defineConfig({
  name: 'Tsugo',
  url: 'https://example.com',
  output: 'static',
  pwa: { description: 'A web framework where a file is a route.', color: { light: '#ffffff', dark: '#0c0a09' } },
  plugins: [docs()],
})
