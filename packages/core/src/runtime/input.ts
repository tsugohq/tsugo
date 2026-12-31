/** https://standardschema.dev: Zod, Valibot, ArkType and others have it. */
export type Schema<In = unknown, Out = unknown> = {
  '~standard': {
    version: 1
    vendor: string
    validate: (value: unknown) => Result<Out> | Promise<Result<Out>>
    types?: { input: In; output: Out } | undefined
  }
}

type Issue = { message: string; path?: ReadonlyArray<PropertyKey | { key: PropertyKey }> | undefined }

type Result<Out> = { value: Out; issues?: undefined } | { issues: ReadonlyArray<Issue> }

/** The value after the check. */
export type Input<S> = S extends Schema ? NonNullable<S['~standard']['types']>['output'] : undefined

/** The messages for each field. */
export type Errors = Record<string, string[]>

/** The answer for data that is not valid. An action can also return it, after a check in the database. */
export class Invalid extends Response {
  readonly errors: Errors

  constructor(errors: Errors, status = 422) {
    super(JSON.stringify({ ok: false, errors }), { status, headers: { 'content-type': 'application/json' } })

    this.errors = errors
  }
}

/** Example: return invalid({ email: ['is already in use'] }) */
export function invalid(errors: Errors): Invalid {
  return new Invalid(errors)
}

export async function readInput(schema: Schema, request: Request): Promise<{ value: unknown } | Invalid> {
  const body = await readBody(request)

  if (body instanceof Invalid) return body

  const result = await schema['~standard'].validate(body.value)

  if (!result.issues) return { value: result.value }

  return new Invalid(errorsOf(result.issues))
}

/** The messages of a schema, by field. */
export function errorsOf(issues: ReadonlyArray<Issue>): Errors {
  const errors = new Map<string, string[]>()

  for (const { message, path = [] } of issues) {
    const field = path.map(part => String(typeof part === 'object' ? part.key : part)).join('.') || 'input'

    errors.set(field, [...(errors.get(field) ?? []), message])
  }

  return Object.fromEntries(errors)
}

/** "isText" is true for a form or a query, where a number is text. */
export async function readBody(request: Request): Promise<{ value: unknown; isText: boolean } | Invalid> {
  try {
    return { value: await readRaw(request), isText: !isJson(request) }
  } catch {
    return notComplete()
  }
}

/** The body stopped before its end, or nobody can read it. */
export const notComplete = () => new Invalid({ input: ['The data is not complete or not valid'] }, 400)

const typeOf = (request: Request) => request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''

const isJson = (request: Request) => request.method !== 'GET' && /^application\/([\w.-]+\+)?json$/.test(typeOf(request))

async function readRaw(request: Request): Promise<unknown> {
  if (isJson(request)) return request.json()

  if (request.method === 'GET' || !typeOf(request)) return toObject(new URL(request.url).searchParams)

  if (isForm(request)) return toObject(await request.formData())

  throw new Error(`The content type ${typeOf(request)} is not supported`)
}

export function isForm(request: Request): boolean {
  return /^(application\/x-www-form-urlencoded|multipart\/form-data)\b/i.test(request.headers.get('content-type') ?? '')
}

/** A name that is there two times becomes a list. */
function toObject(data: URLSearchParams | FormData): Record<string, unknown> {
  const lists = new Map<string, unknown[]>()

  // getAll() reads all the names again, so with many names a small form would stop the server.
  for (const [name, value] of data.entries()) {
    const list = lists.get(name)

    if (list) list.push(value)
    else lists.set(name, [value])
  }

  return Object.fromEntries([...lists].map(([name, list]) => [name, list.length === 1 ? list[0] : list]))
}
