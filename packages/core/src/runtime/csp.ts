import type { LoadedConfig } from '@tsugo/core/config/load'
import { TsugoError } from '@tsugo/core/errors'

type Secret = { env: string }

export const CSP_HEADER = 'content-security-policy'

/** A field of the config, its rule in the header, and what tsugo itself needs there. */
const RULES = {
  scripts: ['script-src', ''],
  styles: ['style-src', ''],
  images: ['img-src', ' data: blob:'],
  fonts: ['font-src', ' data:'],
  connect: ['connect-src', ''],
  frames: ['frame-src', ''],
  media: ['media-src', ' blob:'],
} as const

type Field = keyof typeof RULES

/** There is no form-action, because Chrome then also stops a form whose answer goes to another site, such as a checkout. */
const FIXED = ["object-src 'none'", "base-uri 'self'", "frame-ancestors 'self'", "worker-src 'self'", "style-src-attr 'unsafe-inline'"]

const SOURCES = [
  /^(https?|wss?):\/\/(\*\.)?[\w.-]+(:(\d+|\*))?(\/[^\s;,'"]*)?$/,
  /^(\*\.)?[\w-]+(\.[\w-]+)+(:(\d+|\*))?(\/[^\s;,'"]*)?$/,
  /^localhost(:(\d+|\*))?$/,
  /^[a-z][a-z\d+.-]*:$/,
  /^'(self|unsafe-inline|unsafe-eval|wasm-unsafe-eval|sha(256|384|512)-[\w+/-]+={0,2})'$/,
  /^\*$/,
]

/** Makes the value of the header, or undefined when the app has no "csp". */
export function policyOf({ csp, plugins }: Pick<LoadedConfig, 'csp' | 'plugins'>, env: Record<string, string | undefined>): string | undefined {
  if (!csp) return undefined

  const fields = csp === true ? {} : csp

  const added: Partial<Record<Field, string[]>> = {
    scripts: plugins.flatMap(({ scripts = [] }) => scripts).map(hashOf),
    styles: plugins.flatMap(({ styles = [] }) => styles).map(hashOf),
    connect: plugins.flatMap(({ connect = [] }) => connect),
  }

  const rules = Object.entries(RULES).map(([field, [rule, own]]) => {
    const sources = sourcesOf(field as Field, fields[field as Field], env)

    // With a hash, a browser does not use 'unsafe-inline'.
    if (!sources.includes("'unsafe-inline'")) sources.push(...(added[field as Field] ?? []))

    return `${rule} ${[...new Set([`'self'${own}`, ...sources])].join(' ')}`
  })

  return ["default-src 'self'", ...rules, ...FIXED].join('; ')
}

const hashOf = (text: string) => `'sha256-${new Bun.CryptoHasher('sha256').update(text).digest('base64')}'`

/** An empty value adds nothing. The policy is then more strict, and that is safe. */
function sourcesOf(field: Field, value: string | Secret | Array<string | Secret> | undefined, env: Record<string, string | undefined>): string[] {
  return [value ?? []].flat().flatMap(item => {
    const text = typeof item === 'string' ? item : (env[item.env] ?? '')
    const place = typeof item === 'string' ? `csp.${field}` : `${item.env} (csp.${field})`

    const sources = text
      .split(',')
      .map(source => source.trim())
      .filter(source => source !== '' && source !== "'self'")

    const wrong = sources.find(source => !SOURCES.some(pattern => pattern.test(source)))

    if (wrong !== undefined) throw new TsugoError(`${place} has the value "${wrong}", which is not valid. Write addresses such as https://cdn.example.com, with a comma between them.`)

    return sources
  })
}

/** A page, or an SVG, which can also run scripts. */
export const needsPolicy = (type: string | null) => /^(text\/html|image\/svg\+xml|application\/xhtml\+xml)/.test(type ?? '')

/** Adds the policy to a page. An action or a hook can give its own policy, and that one stays. */
export function addPolicy(headers: Headers, policy: string | undefined): void {
  if (!policy || !needsPolicy(headers.get('content-type')) || headers.has(CSP_HEADER)) return

  headers.set(CSP_HEADER, policy)

  const etag = headers.get('etag')

  // A new policy makes a new page, or the browser could keep the old policy.
  if (etag) headers.set('etag', etag.replace(/"$/, `-${Bun.hash(policy).toString(36)}"`))
}
