import { defineConfig, env } from '@tsugo/core'

export default defineConfig({
  name: 'Notes',
  url: process.env.APP_URL ?? 'http://localhost:3000',
  output: 'server',

  pwa: {
    description: 'A small app for notes.',
    color: { light: '#faf8f5', dark: '#171412' },
    background: '#faf8f5',
    start: '/notes',
  },

  settings: {
    databaseUrl: env('DATABASE_URL'),
  },
})
