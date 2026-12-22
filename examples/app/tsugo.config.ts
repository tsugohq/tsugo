import { defineConfig, env } from 'tsugo'

export default defineConfig({
  name: 'Notes',
  url: process.env.APP_URL ?? 'http://localhost:3000',
  output: 'server',

  settings: {
    databaseUrl: env('DATABASE_URL'),
  },
})
