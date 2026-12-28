import { TsugoError } from '@tsugo/core/errors'
import { withoutSuffix } from '@tsugo/core/manifest/suffix'

const PARAM = /^\[([A-Za-z]\w*)\]$/
const NAMED = /^:[A-Za-z]\w*$/
const REST = /^\*[A-Za-z]\w*$/
const PLAIN = /^[\w.~-]+$/

/** Changes a file below app/views to its URL path: blog/[slug]/index.tsx is /blog/:slug, and so are index.server.tsx and index.web.tsx. */
export function pathOf(file: string, folder = 'app/views'): string {
  const parts = withoutSuffix(file).replace(/\.(tsx?|mdx?|go)$/, '').split('/')

  if (parts.at(-1) === 'index') parts.pop()

  const params = new Set<string>()

  const segments = parts.map(part => {
    const param = PARAM.exec(part)?.[1]

    if (!param) {
      if (PLAIN.test(part)) return part

      throw new TsugoError(`${folder}/${file}: "${part}" is not a valid name for a route`)
    }

    if (params.has(param)) throw new TsugoError(`${folder}/${file}: the parameter "${param}" is there two times`)

    params.add(param)

    return `:${param}`
  })

  return `/${segments.join('/')}`
}

/** The address of a function that belongs to a plugin: app/channels/orders.ts is /_channels/orders. No page can start with "_". */
export const pluginPath = (folder: string, path: string) => `/_${folder}${path === '/' ? '' : path}`

/** An address that a developer writes, for example /orders/:id, or /files/*path for all that comes after /files/. The names with "_" are for tsugo. */
export function isAddress(path: string): boolean {
  const [first, ...parts] = path.split('/')
  const names = paramsOf(path)

  if (path === '/') return true

  return first === '' && parts.length > 0 && new Set(names).size === names.length && parts.every((part, i) => NAMED.test(part) || (REST.test(part) && i === parts.length - 1) || (PLAIN.test(part) && !part.startsWith('_')))
}

export function paramsOf(path: string): string[] {
  return path.split('/').filter(isParam).map(part => part.slice(1))
}

/** The path without the names of its parameters. Two routes with the same shape are in conflict. */
export function shapeOf(path: string): string {
  return path.split('/').map(part => (isParam(part) ? part[0] : part)).join('/')
}

/** Puts fixed names before parameters, so that /blog/new comes before /blog/:slug, and /blog/*path is the last. */
export function comparePaths(a: string, b: string): number {
  const left = a.split('/')
  const right = b.split('/')

  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const x = left[i]!
    const y = right[i]!

    if (rankOf(x) !== rankOf(y)) return rankOf(x) - rankOf(y)

    if (x !== y) return x < y ? -1 : 1
  }

  return left.length - right.length
}

function isParam(part: string) {
  return rankOf(part) > 0
}

const rankOf = (part: string) => [':', '*'].indexOf(part[0] ?? '') + 1

/** Puts the values in the address. A value never adds a "/", but the rest of an address keeps its own. */
export function fillPath(path: string, params: Record<string, string>): string {
  return path.replaceAll(/([:*])([A-Za-z]\w*)/g, (_, kind: string, name: string) => {
    const parts = kind === '*' ? params[name]!.split('/') : [String(params[name])]

    // Without it, /:team/remove would be the address /remove.
    if (!parts.join('')) throw new TsugoError(`"${name}" is empty, and the address ${path} needs it`)

    // These two would change the address to another action.
    if (parts.some(part => part === '.' || part === '..')) throw new TsugoError(`"${name}" cannot have "." or ".." as a part of an address`)

    return parts.map(encodeURIComponent).join('/')
  })
}

/** The subdomain that has this address: /admin/users is of "admin". */
export function areaOf(path: string, subdomains: string[]): string {
  return subdomains.find(name => path === `/${name}` || path.startsWith(`/${name}/`)) ?? ''
}
