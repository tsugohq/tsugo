import type { GoRoute, GoSend, GoShape } from '@tsugo/core/bridge/types'
import { type Errors, Invalid, readBody } from '@tsugo/core/runtime/input'
import { notFound, redirect } from '@tsugo/core/runtime/responses'

type Ctx = Record<string, unknown> & { request: Request }

/** The Go function as an action. The hooks run before it, in TypeScript. */
export function goAction({ name, context }: GoRoute, send: GoSend) {
  return async (ctx: Ctx): Promise<Response> => {
    const body = await readBody(ctx.request)

    if (body instanceof Invalid) return body

    const file = Object.entries(body.value as object).find(([, value]) => [value].flat().some(item => item instanceof Blob))

    if (file) return new Invalid({ [file[0]]: ['A Go action cannot receive a file'] })

    const call = JSON.stringify({ context: pick(context, ctx), input: body.value, text: body.isText })
    const response = await send(name, call, ctx.request.signal)

    switch (response.status) {
      case 200:
        return new Response(response.body, { headers: { 'content-type': 'application/json' } })

      case 204:
        return new Response(null, { status: 204 })

      case 303:
        return redirect(response.headers.get('location')!, 303)

      case 404:
        return notFound()

      case 422:
        return new Invalid(((await response.json()) as { errors: Errors }).errors)

      default:
        throw new Error(`${name} (Go): ${((await response.json()) as { error: string }).error}`)
    }
  }
}

/** Only what the Go struct declares leaves this process. A user can have a password hash, for example. */
export function pick({ kind, items, fields = [] }: GoShape, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || 'toJSON' in value) return value

  if (kind === 'array' && Array.isArray(value)) return value.map(item => pick(items!, item))

  if (kind === 'record') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, pick(items!, item)]))

  if (kind === 'object') return Object.fromEntries(fields.map(({ name, type }) => [name, pick(type, (value as Record<string, unknown>)[name])]))

  return value
}
