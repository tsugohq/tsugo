import type { METHODS } from '@tsugo/core/config/routes'
import { fillPath } from '@tsugo/core/manifest/path'
import type { Errors } from '@tsugo/core/runtime/input'

type Actions = Tsugo.Actions

type Method = (typeof METHODS)[number]

/** The build writes a GET action as "/orders", and the others as "POST /orders". */
type PathOf<M extends Method> = M extends 'GET' ? Extract<keyof Actions, `/${string}`> : keyof Actions extends infer K ? (K extends `${M} ${infer Path}` ? Path : never) : never

type ActionOf<M extends Method, Path> = M extends 'GET' ? Actions[Path & keyof Actions] : Actions[`${M} ${Path & string}` & keyof Actions]

type InputOf<A> = A extends { input: infer I } ? I : undefined

type OutputOf<A> = A extends { output: infer O } ? O : never

type NameOf<Part> = Part extends `:${infer Name}` | `*${infer Name}` ? Name : never

type Names<Path> = Path extends `${infer Part}/${infer Rest}` ? NameOf<Part> | Names<Rest> : NameOf<Path>

type Query = Record<string, unknown> | FormData

/** The input of the action: "query" for GET, and "body" for the others. */
type Input<Name extends string, I> = undefined extends I ? { [K in Name]?: I | FormData } : { [K in Name]: I | FormData }

type Params<Path> = [Names<Path>] extends [never] ? { params?: undefined } : { params: Record<Names<Path>, string> }

type Options<M extends Method, Path> = Params<Path> & { headers?: Record<string, string> } & (M extends 'GET' ? Input<'query', InputOf<ActionOf<M, Path>>> : Input<'body', InputOf<ActionOf<M, Path>>> & { query?: Query })

type Rest<O> = object extends O ? [options?: O] : [options: O]

export type Result<T> = { ok: true; data: T } | { ok: false; status: number; errors: Errors }

type Send<M extends Method> = <Path extends PathOf<M>>(path: Path, ...rest: Rest<Options<M, Path>>) => Promise<Result<OutputOf<ActionOf<M, Path>>>>

/** Sends a request to an action of the app: await http.post('/orders/:id', { params: { id }, body: { status } }). */
export type Http = { get: Send<'GET'>; post: Send<'POST'>; put: Send<'PUT'>; patch: Send<'PATCH'>; del: Send<'DELETE'> }

type AnyOptions = { params?: Record<string, string>; query?: Query; body?: unknown; headers?: Record<string, string> }

export function createHttp(send: (path: string, init: RequestInit) => Promise<Response>): Http {
  const by = (method: Method) => async (path: string, { params = {}, query, body, headers }: AnyOptions = {}) => {
    const response = await send(fillPath(path, params) + queryOf(query), { method, ...bodyOf(body, headers) })

    const isJson = response.headers.get('content-type')?.includes('json')
    const data = isJson ? await response.json() : undefined

    return response.ok ? { ok: true, data } : { ok: false, status: response.status, errors: data?.errors ?? {} }
  }

  return { get: by('GET'), post: by('POST'), put: by('PUT'), patch: by('PATCH'), del: by('DELETE') } as Http
}

function queryOf(values?: Query): string {
  if (!values) return ''

  const query = new URLSearchParams()

  for (const [name, value] of values instanceof FormData ? values.entries() : Object.entries(values)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined && item !== null) query.append(name, String(item))
    }
  }

  return query.size ? `?${query}` : ''
}

function bodyOf(body: unknown, others?: Record<string, string>): RequestInit {
  const headers = { ...others, accept: 'application/json' }

  if (body === undefined) return { headers }

  if (body instanceof FormData) return { headers, body }

  return { headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }
}

/** Version 0.7 has "http" in place of "call". */
export const NO_CALL = `"call" is now "http", with one function for each method:\n\n  call('/orders', { page: 2 })                 http.get('/orders', { query: { page: 2 } })\n  call('POST /orders/:id', { size }, { id })   http.post('/orders/:id', { params: { id }, body: { size } })\n\nIn an island: import { http } from '@tsugo/core/http'`
