import type { Size } from '@tsugo/core/config/size'
import type { Plugin } from '@tsugo/core/plugin'

export type Secret = { env: string }

/** A variable that can be without a value. */
export type Optional = Secret & { optional: true }

export type PwaConfig = {
  /** The name under the icon. The default is `name`. */
  shortName?: string
  description?: string

  /** The color of the bar of the browser or of the device. */
  color?: string | { light: string; dark: string }

  /** The color of the first screen, before the page is ready. */
  background?: string
  display?: 'standalone' | 'fullscreen' | 'minimal-ui' | 'browser'

  /** The first page of the installed app. */
  start?: string

  /** The bar of the iPhone. "black-translucent" puts the page behind it. */
  statusBar?: 'default' | 'black' | 'black-translucent'
}

type Sources = string | Secret | Array<string | Secret>

/** Addresses, next to those of the site itself. A text can have more than one, with a comma between them. */
export type CspConfig = {
  scripts?: Sources
  styles?: Sources
  images?: Sources
  fonts?: Sources

  /** Where the page can send a request: http.get('https://...'), fetch and WebSocket. */
  connect?: Sources

  /** Other sites in an <iframe>. */
  frames?: Sources
  media?: Sources
}

/**
 * Headers by address: "*" is for all the answers, "/admin/*" for a folder, and "/about" for one address. The more exact line wins.
 *
 * @example
 * headers: {
 *   '*': { 'strict-transport-security': 'max-age=63072000' },
 *   '/admin/*': { 'x-robots-tag': 'noindex' },
 * }
 */
export type HeadersConfig = Record<string, Record<string, string>>

export type Config = {
  /** Name of the site or app. */
  name: string

  /** Public address, for example https://example.com. With env('APP_URL'), the server reads it when it starts, so one build works at more than one address. */
  url: string | Secret

  /** static: files in out/. server: one executable. */
  output?: 'static' | 'server'

  /** Language of the default HTML document. */
  lang?: string

  /** Values for `load`, actions, hooks and deps. Use env('NAME') for a secret, and env('NAME', { optional: true }) if it can be without a value. */
  settings?: Record<string, string | Secret | Optional>

  /** An app with public/icon.png is a PWA. Use false to stop that. */
  pwa?: PwaConfig | false

  /** tsugo makes the tags for search engines and shared links. With false, only a page that exports "seo" has them. */
  seo?: boolean

  /** A browser runs and loads only what comes from the site itself, and from these addresses. The default is false. */
  csp?: boolean | CspConfig

  /** Headers for the answers, by address: { '*': { 'x-frame-options': 'DENY' } }. Files and error pages have them too. */
  headers?: HeadersConfig

  /** The largest body that an action accepts. The default is '10mb'. One route can have its own: post('/videos', 'videos/create', { maxBody: '200mb' }). */
  maxBody?: Size

  /** The largest message that a WebSocket of an action accepts. The default is '1mb'. tsugo dev reads it only when it starts. */
  maxMessage?: Size

  /** The header where the proxy of the internet puts the address of the person, for example 'cf-connecting-ip' of Cloudflare. A proxy in the private network needs no line. */
  ipHeader?: string

  /** How the server writes each request and its errors in the log. The default is 'text'. With 'json', each one is an object in one line, for a program that reads the logs. */
  logs?: 'text' | 'json'

  plugins?: Plugin[]
}

export function defineConfig(config: Config): Config {
  return config
}

/**
 * Points to an environment variable by name. The value is never written to a file.
 * The app does not start without the value. With `optional`, it starts, and the value is undefined.
 */
export function env(name: string): Secret
export function env(name: string, options: { optional: true }): Optional

export function env(name: string, { optional }: { optional?: true } = {}): Secret {
  return { env: name, ...(optional && { optional }) }
}
