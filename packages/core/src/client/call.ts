import type { Errors } from '@tsugo/core/runtime/input'

type Actions = Tsugo.Actions

type InputOf<K extends keyof Actions> = Actions[K] extends { input: infer I } ? I : undefined

type OutputOf<K extends keyof Actions> = Actions[K] extends { output: infer O } ? O : never

type Names<Path> = Path extends `${string}:${infer Name}/${infer Rest}` ? Name | Names<`/${Rest}`> : Path extends `${string}:${infer Name}` ? Name : never

type Data<K extends keyof Actions> = InputOf<K> | FormData

type Rest<K extends keyof Actions> = [Names<K>] extends [never]
  ? undefined extends InputOf<K> ? [input?: Data<K>] : [input: Data<K>]
  : [input: Data<K>, params: Record<Names<K>, string>]

export type Result<T> = { ok: true; data: T } | { ok: false; status: number; errors: Errors }

/**
 * Calls an action of the app from an island: call('/contact', { email }).
 * The name of an action that is not POST starts with its method: call('GET /orders').
 */
export async function call<K extends keyof Actions>(route: K, ...[input, params]: Rest<K>): Promise<Result<OutputOf<K>>> {
  const [method, pattern] = splitName(String(route))
  const path = pattern.replaceAll(/:(\w+)/g, (_, name: string) => encodeURIComponent((params as Record<string, string>)[name]!))

  let response: Response

  try {
    response = await fetch(path + queryOf(method, input), { method, headers: { accept: 'application/json' }, ...bodyOf(method, input) })
  } catch {
    // Status 0: there is no connection.
    return { ok: false, status: 0, errors: {} }
  }

  if (response.redirected) {
    location.assign(response.url)

    return { ok: true, data: undefined as OutputOf<K> }
  }

  const isJson = response.headers.get('content-type')?.includes('json')
  const data = isJson ? await response.json() : undefined

  return response.ok ? { ok: true, data } : { ok: false, status: response.status, errors: data?.errors ?? {} }
}

function splitName(route: string): [method: string, path: string] {
  const [first, second] = route.split(' ')

  return second ? [first!, second] : ['POST', first!]
}

function queryOf(method: string, input: unknown): string {
  if (method !== 'GET' || !input) return ''

  const entries = input instanceof FormData ? [...input.entries()].map(([name, value]) => [name, String(value)]) : Object.entries(input).flatMap(([name, value]) => (Array.isArray(value) ? value : [value]).filter(item => item !== undefined && item !== null).map(item => [name, String(item)]))

  return entries.length ? `?${new URLSearchParams(entries)}` : ''
}

function bodyOf(method: string, input: unknown): RequestInit {
  if (method === 'GET' || input === undefined) return {}

  if (input instanceof FormData) return { body: input }

  return { body: JSON.stringify(input), headers: { 'accept': 'application/json', 'content-type': 'application/json' } }
}
