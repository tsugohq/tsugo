import type { HeadersConfig } from '@tsugo/core/config/define'

/** The headers of some addresses. "*" is for all of them. */
type Rule = { path: string; headers: Record<string, string> }

/** What a browser gets if the app says nothing. */
export const SAFE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
}

/** "/admin/*" is also for /admin, as a hook file is. */
export const isFor = (rule: string, path: string) => rule === '*' || rule === path || (rule.endsWith('/*') && `${path}/`.startsWith(rule.slice(0, -1)))

/** From general to exact, so that the last one wins. */
const byPlace = (a: Rule, b: Rule) => rank(a.path) - rank(b.path) || a.path.length - b.path.length

const rank = (path: string) => (path === '*' ? 0 : path.endsWith('/*') ? 1 : 2)

/** Gives the headers for an address: those of "*", and over them those of the more exact lines. */
export function headersFor(config: HeadersConfig): (path: string) => Record<string, string> {
  const rules = rulesOf(config)

  return path => Object.assign({}, ...rules.filter(rule => isFor(rule.path, path)).map(({ headers }) => headers))
}

const rulesOf = (config: HeadersConfig): Rule[] =>
  Object.entries(config)
    .map(([path, headers]) => ({ path: path === '/*' ? '*' : path, headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])) }))
    .sort(byPlace)

/** An action or a hook can give its own value, and that one stays. */
export function addHeaders(headers: Headers, values: Record<string, string>): void {
  for (const [name, value] of Object.entries(values)) {
    if (!headers.has(name)) headers.set(name, value)
  }
}

/** The file _headers of Cloudflare. It joins the values of two rules, so an exact rule first removes the general one with "!". */
export function headersFile(all: Record<string, string>, config: HeadersConfig, files: string): string {
  const [first, ...others] = rulesOf({ '*': {}, ...config })
  const general = { ...all, ...first!.headers }
  const rules: Rule[] = [{ path: '/*', headers: general }, { path: `${files}*`, headers: { 'cache-control': 'public, max-age=31536000, immutable' } }, ...others.flatMap(withFolder)]

  const blocks = rules.map(({ path, headers }, i) => {
    const before = new Set(rules.slice(0, i).filter(rule => rule.path.endsWith('*') && path.startsWith(rule.path.slice(0, -1))).flatMap(rule => Object.keys(rule.headers)))
    const lines = Object.entries(headers).flatMap(([name, value]) => [...(before.has(name) ? [`  ! ${name}`] : []), `  ${name}: ${value}`])

    return [path, ...lines].join('\n')
  })

  return `${blocks.join('\n\n')}\n`
}

/** For Cloudflare, "/admin/*" is not for /admin. */
const withFolder = ({ path, headers }: Rule): Rule[] => (path.endsWith('/*') ? [{ path: path.slice(0, -2), headers }, { path, headers }] : [{ path, headers }])
