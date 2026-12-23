import { TsugoError } from '@tsugo/core/errors'

const PARAM = /^\[([A-Za-z]\w*)\]$/
const NAMED = /^:[A-Za-z]\w*$/
const PLAIN = /^[\w.~-]+$/

/** Changes a file below app/views to its URL path: blog/[slug]/index.tsx is /blog/:slug. */
export function pathOf(file: string, folder = 'app/views'): string {
  const parts = file.replace(/\.(tsx?|mdx?|go)$/, '').split('/')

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

/** An address that a developer writes, for example /orders/:id. The names with "_" are for tsugo. */
export function isAddress(path: string): boolean {
  const [first, ...parts] = path.split('/')
  const names = paramsOf(path)

  if (path === '/') return true

  return first === '' && parts.length > 0 && new Set(names).size === names.length && parts.every(part => NAMED.test(part) || (PLAIN.test(part) && !part.startsWith('_')))
}

export function paramsOf(path: string): string[] {
  return path.split('/').filter(isParam).map(part => part.slice(1))
}

/** The path without the names of its parameters. Two routes with the same shape are in conflict. */
export function shapeOf(path: string): string {
  return path.split('/').map(part => (isParam(part) ? ':' : part)).join('/')
}

/** Puts fixed names before parameters, so that /blog/new comes before /blog/:slug. */
export function comparePaths(a: string, b: string): number {
  const left = a.split('/')
  const right = b.split('/')

  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const x = left[i]!
    const y = right[i]!

    if (isParam(x) !== isParam(y)) return isParam(x) ? 1 : -1

    if (x !== y) return x < y ? -1 : 1
  }

  return left.length - right.length
}

function isParam(part: string) {
  return part.startsWith(':')
}
