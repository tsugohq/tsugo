import type { Plugin } from '@tsugo/core/plugin'

export type Secret = { env: string }

export type Config = {
  /** Name of the site or app. */
  name: string

  /** Public address, for example https://example.com. The sitemap uses it. */
  url: string

  /** static: files in out/. server: not ready yet. */
  output?: 'static' | 'server'

  /** Language of the default HTML document. */
  lang?: string

  /** Values for `load`. Use env('NAME') for a secret. */
  settings?: Record<string, string | Secret>

  plugins?: Plugin[]
}

export function defineConfig(config: Config): Config {
  return config
}

/** Points to an environment variable by name. The value is never written to a file. */
export function env(name: string): Secret {
  return { env: name }
}
