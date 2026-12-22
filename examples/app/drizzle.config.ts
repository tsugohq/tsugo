import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'postgresql',
  schema: './app/models/schema.ts',
  out: './db/migrations',
  casing: 'snake_case',
})
