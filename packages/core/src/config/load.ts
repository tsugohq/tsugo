import { existsSync } from 'node:fs'
import { join, posix } from 'node:path'

import { z } from 'zod'

import { isOrigin } from '@tsugo/core/config/address'
import { type Drawn, ROUTES } from '@tsugo/core/config/routes'
import { bytesOf } from '@tsugo/core/config/size'
import { TsugoError } from '@tsugo/core/errors'
import type { Plugin } from '@tsugo/core/plugin'

const pwa = z.strictObject({
  shortName: z.string().min(1).optional(),
  description: z.string().optional(),
  color: z.union([z.string(), z.strictObject({ light: z.string(), dark: z.string() })]).optional(),
  background: z.string().default('#ffffff'),
  display: z.enum(['standalone', 'fullscreen', 'minimal-ui', 'browser']).default('standalone'),
  start: z.string().startsWith('/').default('/'),
  statusBar: z.enum(['default', 'black', 'black-translucent']).default('default'),
})

const source = z.union([z.string(), z.strictObject({ env: z.string().min(1) })])
const setting = z.union([z.string(), z.strictObject({ env: z.string().min(1), optional: z.literal(true).optional() })])
const sources = z.union([source, z.array(source)]).optional()

const csp = z.strictObject({ scripts: sources, styles: sources, images: sources, fonts: sources, connect: sources, frames: sources, media: sources })

const ADDRESS = /^(\*|\/(?:[^*\s]*\/)?\*|\/[^*\s]*)$/

const HEADER = /^[\w!#$%&'*+.^`|~-]+$/

const headers = z.record(
  z.string().regex(ADDRESS, 'is not an address. Use "*", "/admin/*" or "/about"'),
  z.record(z.string().regex(HEADER, 'is not the name of a header').refine(name => name.toLowerCase() !== 'set-cookie', 'would give the same cookie to all the people. Use "cookies" in an action'), z.string().regex(/^[\x20-\x7e]+$/, 'must be a text of one line, without accents')),
)

const size = z.string().refine(size => bytesOf(size) !== undefined, 'is not a size. Write it as in these examples: 500kb, 10mb, 1gb')

/** A path in the project, as the code writes it, so that embedded() gets the same text. */
const fileName = z.string().min(1).refine(name => name === posix.normalize(name) && !/^(\/|\.\.(\/|$)|[a-z]:)|\\|\/$/i.test(name), 'is not the path of a file in the project, for example data/cities.json')

const schema = z.strictObject({
  name: z.string().min(1),
  url: z.union([z.url({ protocol: /^https?$/ }).refine(isOrigin, 'must have no path, for example https://example.com'), z.strictObject({ env: z.string().min(1) })]),
  output: z.enum(['static', 'server']).default('static'),
  embed: z.union([z.boolean(), z.array(fileName)]).default(false),
  lang: z.string().min(2).default('en'),
  settings: z.record(z.string(), setting).default({}),
  pwa: z.union([z.literal(false), pwa]).optional(),
  seo: z.boolean().default(true),
  csp: z.union([z.boolean(), csp]).default(false),
  headers: headers.default({}),
  maxBody: size.default('10mb').transform(size => bytesOf(size)!),
  maxMessage: size.default('1mb').transform(size => bytesOf(size)!),
  ipHeader: z.string().regex(HEADER, 'is not the name of a header').transform(name => name.toLowerCase()).optional(),
  logs: z.enum(['text', 'json']).default('text'),
  plugins: z.array(z.custom<Plugin>(isPlugin, 'is not a plugin. Did you write docs instead of docs()?')).default([]),
})

export type LoadedConfig = z.output<typeof schema>

export async function loadConfig(root: string): Promise<LoadedConfig> {
  const file = join(root, 'tsugo.config.ts')

  if (!existsSync(file)) throw new TsugoError(`There is no tsugo.config.ts in ${root}`)

  // The address changes with the content, so that "dev" reads a new version of the file.
  const module = await import(`${file}?v=${Bun.hash(await Bun.file(file).text())}`)

  return parseConfig(module.default)
}

/** What config/routes.ts says. An app without the file has nothing. */
export async function loadRoutes(root: string, output: LoadedConfig['output']): Promise<Drawn | undefined> {
  const file = join(root, ROUTES)

  if (!existsSync(file)) return undefined

  if (output === 'static') throw new TsugoError(`${ROUTES} needs a server, but the output is "static"`)

  const { default: drawn } = await import(`${file}?v=${Bun.hash(await Bun.file(file).text())}`)

  if (!Array.isArray(drawn?.actions)) throw new TsugoError(`${ROUTES} must have: export default routes(({ post }) => { ... })`)

  return drawn
}

export function parseConfig(value: unknown): LoadedConfig {
  const result = schema.safeParse(value)

  if (!result.success) {
    const lines = result.error.issues.map(issue => `  ${issue.path.join('.') || 'config'}: ${issue.code === 'invalid_key' ? issue.issues[0]!.message : issue.message}`)

    throw new TsugoError(`tsugo.config.ts is not valid:\n${lines.join('\n')}`)
  }

  const { csp, embed, headers, output } = result.data

  if (embed && output === 'static') throw new TsugoError('tsugo.config.ts has "embed", which needs an executable, but the output is "static"')

  const forAll = Object.entries(headers).find(([path, names]) => /^\/?\*$/.test(path) && Object.keys(names).some(name => name.toLowerCase() === 'cache-control'))

  if (forAll) throw new TsugoError(`tsugo.config.ts: the "cache-control" of "${forAll[0]}" would also be for the pages of a person with a session. Use a more exact address, such as "/pictures/*".`)

  if (csp && Object.values(headers).some(names => Object.keys(names).some(name => name.toLowerCase() === 'content-security-policy'))) {
    throw new TsugoError('tsugo.config.ts has "csp" and also a content-security-policy in "headers". Keep only one of them.')
  }

  const { url } = result.data

  return { ...result.data, url: typeof url === 'string' ? new URL(url).origin : url }
}

/** Reads the values of the settings, and stops if one is missing. An optional one without a value is not there. */
export function readSettings(config: LoadedConfig, source: Record<string, string | undefined>): Record<string, string> {
  const settings: Record<string, string> = {}
  const missing: string[] = []

  for (const [key, value] of Object.entries(config.settings)) {
    const found = typeof value === 'string' ? value : source[value.env]

    if (found) {
      settings[key] = found
    } else if (typeof value === 'string' || !value.optional) {
      missing.push(typeof value === 'string' ? `settings.${key} is empty` : `${value.env} (settings.${key})`)
    }
  }

  for (const { name, env = [] } of config.plugins) missing.push(...env.filter(variable => !source[variable]).map(variable => `${variable} (the plugin "${name}")`))

  if (missing.length) throw new TsugoError(`These settings have no value:\n  ${missing.join('\n  ')}`)

  return settings
}

function isPlugin(value: unknown) {
  return typeof value === 'object' && value !== null && 'name' in value && typeof value.name === 'string'
}
