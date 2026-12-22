import { docs } from '@tsugo/docs'
import { defineConfig } from 'tsugo'

export default defineConfig({
  name: 'Tsugo',
  url: 'https://example.com',
  output: 'static',
  plugins: [docs()],
})
