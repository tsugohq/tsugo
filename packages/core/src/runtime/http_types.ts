import type { METHODS } from '@tsugo/core/config/routes'
import type { Errors, Input as Checked, Schema } from '@tsugo/core/runtime/input'
import type { SseEvent } from '@tsugo/core/runtime/sse'

type Actions = Tsugo.Actions

type Method = (typeof METHODS)[number]

/** The build writes a GET action as "/orders", and the others as "POST /orders". */
type PathOf<M extends Method, Hidden> = M extends 'GET' ? Exclude<Extract<keyof Actions, `/${string}`>, Hidden> : Exclude<keyof Actions, Hidden> extends infer K ? (K extends `${M} ${infer Path}` ? Path : never) : never

type ActionOf<M extends Method, Path> = M extends 'GET' ? Actions[Path & keyof Actions] : Actions[`${M} ${Path & string}` & keyof Actions]

type InputOf<A> = A extends { input: infer I } ? I : undefined

type OutputOf<A> = A extends { output: infer O } ? O : never

type NameOf<Part> = Part extends `:${infer Name}` | `*${infer Name}` ? Name : never

/** The names of the parameters in an address: /orders/:id has "id". */
export type Names<Path> = Path extends `${infer Part}/${infer Rest}` ? NameOf<Part> | Names<Rest> : NameOf<Path>

/** How to read the answer. "sse" gives its events, and "streaming" gives its bytes while they arrive. */
export type As = 'json' | 'text' | 'blob' | 'response' | 'streaming' | 'sse'

type DataOf<A extends As, Json> = { json: Json; text: string; blob: Blob; response: Response; streaming: ReadableStream<Uint8Array>; sse: AsyncIterable<SseEvent> }[A]

export type Query = Record<string, unknown> | URLSearchParams | FormData

/** What both kinds of request accept. */
type Common = {
  headers?: HeadersInit

  /** Milliseconds until the answer is complete. For "sse", "streaming" and "response", only until it starts. 0 has no limit. */
  timeout?: number

  /** Stops the request: AbortController, or request.signal when the person closes the page. */
  signal?: AbortSignal

  /** How many more times, after a lost connection, a timeout, or the status 408, 429, 500, 502, 503 or 504. */
  retry?: number

  /** Other options of fetch, for example { redirect: 'manual' }, or { proxy } on the server. */
  init?: Omit<RequestInit, 'method' | 'headers' | 'body' | 'signal'>
}

/** The input of the action: "query" for GET, and "body" for the others. */
type Input<Name extends string, I> = undefined extends I ? { [K in Name]?: I | FormData } : { [K in Name]: I | FormData }

type Params<Path> = [Names<Path>] extends [never] ? { params?: undefined } : { params: Record<Names<Path>, string> }

type Own<M extends Method, Path> = Params<Path> & Common & (M extends 'GET' ? Input<'query', InputOf<ActionOf<M, Path>>> : Input<'body', InputOf<ActionOf<M, Path>>> & { query?: Query })

type Rest<O, A> = object extends O ? [options?: O & { as?: A }] : [options: O & { as?: A }]

type Outside<S, A> = Common & {
  as?: A
  query?: Query

  /** An object goes as JSON, or as a form if it has a file. Text, a form, a file and a stream go as they are. */
  body?: unknown

  /** Sends the body in a compressed form. The other server must accept it. */
  compress?: 'gzip' | 'deflate'

  /** Checks the JSON of the answer, and gives it a type. */
  schema?: S
}

/** Why there is no data: the server said no, the answer is not what "schema" asks for, or no answer came. */
export type Reason = 'status' | 'schema' | 'network' | 'timeout' | 'aborted'

export type Failure = {
  ok: false

  /** 0 when no answer came. */
  status: number
  reason: Reason
  headers: Headers

  /** The messages for each field, from the action or from "schema". */
  errors: Errors

  /** What the server answered. */
  data: unknown
}

export type Result<T> = { ok: true; status: number; headers: Headers; data: T } | Failure

/** "/orders" is an action of the app, so it must be one of its addresses. */
type Address<U extends string> = U extends `/${string}` ? never : U

type Send<M extends Method, Hidden> = {
  <U extends string, S extends Schema | undefined = undefined, A extends As = 'json'>(url: Address<U> | URL, options?: Outside<S, A>): Promise<Result<DataOf<A, S extends Schema ? Checked<S> : unknown>>>

  <Path extends PathOf<M, Hidden>, A extends As = 'json'>(path: Path, ...rest: Rest<Own<M, Path>, A>): Promise<Result<DataOf<A, OutputOf<ActionOf<M, Path>>>>>
}

/**
 * Sends a request to an action of the app, or to another server.
 *
 * @example
 * await http.post('/orders/:id', { params: { id }, body: { status } })
 * await http.get('https://api.example.com/prices', { schema: z.object({ total: z.number() }) })
 */
export type Http<Hidden = never> = {
  get: Send<'GET', Hidden>
  post: Send<'POST', Hidden>
  put: Send<'PUT', Hidden>
  patch: Send<'PATCH', Hidden>
  delete: Send<'DELETE', Hidden>

  /** The same as delete, for const { destroy } = http: JavaScript does not accept "delete" as a name there. */
  destroy: Send<'DELETE', Hidden>

  /** Only the status and the headers of an address on another server. */
  head: (url: string | URL, options?: Common & { query?: Query }) => Promise<Result<undefined>>
}

/** The options after the types did their work. */
export type AnyOptions = Common & { params?: Record<string, string>; query?: Query; body?: unknown; as?: As; compress?: 'gzip' | 'deflate'; schema?: Schema }
