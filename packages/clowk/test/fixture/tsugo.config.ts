import { defineConfig, env } from 'tsugo'

export default defineConfig({
  name: 'Clowk test',
  url: 'https://app.test',
  output: 'server',

  // The coverage tool sees the files of the package only if they stay outside the bundle.
  plugins: [
    {
      name: 'coverage',
      bundler: [{ name: 'coverage', setup: build => void build.onResolve({ filter: /^@tsugo\/clowk/ }, ({ path }) => ({ path, external: true })) }],
    },
  ],

  settings: {
    clowkKey: env('CLOWK_PUBLISHABLE_KEY'),
    clowkApi: env('CLOWK_API'),
  },
})
