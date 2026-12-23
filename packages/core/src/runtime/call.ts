import { fillPath } from '@tsugo/core/manifest/path'
import type { Errors } from '@tsugo/core/runtime/input'

type Actions = Tsugo.Actions

type InputOf<K extends keyof Actions> = Actions[K] extends { input: infer I } ? I : undefined

type OutputOf<K extends keyof Actions> = Actions[K] extends { output: infer O } ? O : never

type NameOf<Part> = Part extends `:${infer Name}` | `*${infer Name}` ? Name : never

type Names<Path> = Path extends `${infer Part}/${infer Rest}` ? NameOf<Part> | Names<Rest> : NameOf<Path>

type Data<K extends keyof Actions> = InputOf<K> | FormData

type Rest<K extends keyof Actions> = [Names<K>] extends [never]
  ? undefined extends InputOf<K> ? [input?: Data<K>] : [input: Data<K>]
  : [input: Data<K>, params: Record<Names<K>, string>]

export type Result<T> = { ok: true; data: T } | { ok: false; status: number; errors: Errors }

/** Calls an action by its address. The name of an action that is not GET starts with its method. */
export type Call = <K extends keyof Actions>(route: K, ...rest: Rest<K>) => Promise<Result<OutputOf<K>>>

type Send = (path: string, init: RequestInit) => Promise<Response>

export function createCall(send: Send): Call {
  return async (route, ...[input, params]) => {
    const [method, pattern] = splitName(String(route))
    const path = fillPath(pattern, (params ?? {}) as Record<string, string>)
    const response = await send(path + queryOf(method, input), { method, ...bodyOf(method, input) })

    const isJson = response.headers.get('content-type')?.includes('json')
    const data = isJson ? await response.json() : undefined

    return response.ok ? { ok: true, data } : { ok: false, status: response.status, errors: data?.errors ?? {} }
  }
}

function splitName(route: string): [method: string, path: string] {
  const [first, second] = route.split(' ')

  return second ? [first!, second] : ['GET', first!]
}

function queryOf(method: string, input: unknown): string {
  if (method !== 'GET' || !input) return ''

  const query = new URLSearchParams()

  for (const [name, value] of input instanceof FormData ? input.entries() : Object.entries(input)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined && item !== null) query.append(name, String(item))
    }
  }

  return query.size ? `?${query}` : ''
}

function bodyOf(method: string, input: unknown): RequestInit {
  const headers = { accept: 'application/json' }

  if (method === 'GET' || input === undefined) return { headers }

  if (input instanceof FormData) return { headers, body: input }

  return { headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(input) }
}
