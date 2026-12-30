import type { Names } from '@tsugo/core/runtime/http_types'

export type Match<Path extends string = string> = {
  pathname: string
  params: Record<Exclude<Names<Path>, ''>, string>
}

/** Compares an address with /orders/:id, with /files/*path, or with /docs/* for /docs and all that is below it. */
export function matchPath<Path extends string>(pattern: Path, pathname: string): Match<Path> | null {
  const parts = pattern.split('/').filter(Boolean)
  const given = pathname.split('/').filter(Boolean).map(decode)
  const params: Record<string, string> = {}

  for (const [i, part] of parts.entries()) {
    const name = part.slice(1)

    if (part.startsWith('*')) {
      const rest = given.slice(i).join('/')

      if (name && !rest) return null

      if (name) params[name] = rest

      return { pathname, params }
    }

    const value = given[i]

    if (value === undefined) return null

    if (part.startsWith(':')) params[name] = value
    else if (part !== value) return null
  }

  return given.length === parts.length ? { pathname, params } : null
}

/** A person can write any address, also one with a wrong "%". */
function decode(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}
