import { REPLY_HEADER, replyFrom } from '@tsugo/core/bridge/reply'
import { readRequest } from '@tsugo/core/bridge/request'
import { splitFiles, withFiles } from '@tsugo/core/bridge/files'
import type { GoRoute, GoSend, GoShape, ToApp } from '@tsugo/core/bridge/types'
import { COOKIES_HEADER, cookiesFrom } from '@tsugo/core/bridge/cookies'
import { GoSocket } from '@tsugo/core/bridge/socket'
import type { CookieJar } from '@tsugo/core/runtime/cookies'
import { type Flash, FLASH_HEADER, flashFrom } from '@tsugo/core/runtime/flash'
import { TO_APP } from '@tsugo/core/runtime/http'
import { type Errors, Invalid, readBody } from '@tsugo/core/runtime/input'
import { answerWith, EMPTY, type Reply } from '@tsugo/core/runtime/reply'
import { notFound, redirect } from '@tsugo/core/runtime/responses'
import { isUpgrade, socket } from '@tsugo/core/runtime/socket'

type Ctx = Record<string, unknown> & { request: Request; fullUrl: string; ip?: string; requestId?: string; flash: Flash; [TO_APP]?: ToApp; cookies: CookieJar; response: Reply }

/** JSON can have a half of a character, and Go refuses the complete call. A person can also write these letters themselves. */
const BROKEN = /\\ud[89a-f][\da-f]{2}/

/** Between the two processes. The browser never receives them. */
const OWN_HEADERS = [FLASH_HEADER, COOKIES_HEADER, REPLY_HEADER]

const isBroken = (value: unknown): boolean => (typeof value === 'string' ? !value.isWellFormed() : typeof value === 'object' && value !== null && Object.entries(value).some(([name, item]) => !name.isWellFormed() || isBroken(item)))

/** The Go function as an action. The hooks run before it, in TypeScript. */
export function goAction({ name, context, input: shape }: GoRoute, send: GoSend) {
  const read = shape.kind === 'request' ? readRequest : readFields

  return async (ctx: Ctx): Promise<Response> => {
    const data = await read(ctx)

    if (data instanceof Invalid) return data

    const { files, input, ...others } = data
    const call = JSON.stringify({ ip: ctx.ip, requestId: ctx.requestId, context: pick(context, ctx), input, ...others, cookies: ctx.cookies.all() })

    if (BROKEN.test(call) && isBroken(input)) return new Invalid({ input: ['The text is not valid'] }, 400)

    const response = await send(name, files.length ? await withFiles(call, files) : call, ctx.request.signal, { toApp: ctx[TO_APP], cookies: ctx.cookies, isSocket: isUpgrade(ctx.request) })

    flashFrom(response.headers, ctx.flash)
    cookiesFrom(response.headers, ctx.cookies)
    replyFrom(response.headers, ctx.response)

    if (response instanceof GoSocket) {
      for (const name of OWN_HEADERS) response.headers.delete(name)

      return response
    }

    if (response.headers.has('x-tsugo-response')) return ownResponse(response)

    switch (response.status) {
      case 200:
        // Go writes the size of a small answer. Complete in the memory, the server sees that it needs no compression.
        return answerWith(response.headers.has('content-length') ? await response.text() : response.body, 'application/json', ctx.response)

      case 204:
        return answerWith(null, '', ctx.response)

      case 303:
        return redirect(response.headers.get('location')!, 303)

      case 404:
        return notFound()

      case 422:
        return new Invalid(((await response.json()) as { errors: Errors }).errors)

      // The function returned a WebSocket, and the request did not ask for one.
      case 426:
        return socket(() => {})

      default:
        throw new Error(`${name} (Go): ${((await response.json()) as { error: string }).error}`)
    }
  }
}

/** The input of a struct: a query, JSON or a form. "text" is true when all the values are text. */
async function readFields({ request }: Ctx) {
  const body = await readBody(request)

  return body instanceof Invalid ? body : { ...splitFiles(body.value), text: body.isText }
}

/** The function made the complete answer itself: *http.Response. */
async function ownResponse(response: Response): Promise<Response> {
  const { status } = response
  const headers = new Headers(response.headers)

  // Go writes the size only of a body that it has in the memory. Bun sends a stream always in parts, also when the size is known.
  const body = headers.has('content-length') ? await response.arrayBuffer() : response.body

  for (const name of [...OWN_HEADERS, 'x-tsugo-response', 'transfer-encoding']) headers.delete(name)

  return new Response(EMPTY.has(status) ? null : body, { status, headers })
}

/** Only what the Go struct declares leaves this process. A user can have a password hash, for example. */
export function pick({ kind, items, fields = [] }: GoShape, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || 'toJSON' in value) return value

  if (kind === 'array' && Array.isArray(value)) return value.map(item => pick(items!, item))

  if (kind === 'record') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, pick(items!, item)]))

  if (kind === 'object') return Object.fromEntries(fields.map(({ name, type }) => [name, pick(type, (value as Record<string, unknown>)[name])]))

  return value
}
