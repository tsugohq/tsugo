import { TsugoError } from '@tsugo/core/errors'
import type { Assets } from '@tsugo/core/runtime/assets'
import { type Errors, Invalid, isForm, readInput } from '@tsugo/core/runtime/input'
import { isJsx, partToHtml } from '@tsugo/core/runtime/jsx'
import { answerWith, checkStatus, EMPTY, replyOf } from '@tsugo/core/runtime/reply'
import { redirect } from '@tsugo/core/runtime/responses'
import type { Session } from '@tsugo/core/runtime/session'
import type { ActionRoute } from '@tsugo/core/runtime/types'
import { pageOf } from '@tsugo/core/runtime/visit'

type Ctx = Record<string, unknown> & { request: Request; params: Record<string, string> }

type Options = {
  assets: Assets

  /** The content type of JSX. */
  jsxType?: string

  /** Only dev has it. */
  onHint?: (text: string) => void
}

/** With "onHint", which only dev has, the function also gets help for data that it does not read correctly. */
export async function runAction({ schema, run, file, method, path }: ActionRoute, ctx: Ctx, { assets, jsxType, onHint }: Options): Promise<Response> {
  if (schema) {
    const result = await readInput(schema, ctx.request)

    if (result instanceof Invalid) return result

    ctx.input = result.value
  }

  const missing = (name: string) => onHint?.(`${method} ${path} asks for "${name}", and no hook gave it. If the browser sends it, it is in the input: input.${name}`)
  const value = await run(onHint ? watched(ctx, missing) : ctx)

  if (onHint && hasUnreadBody(ctx.request)) onHint(`${method} ${path} received data, and did not read it. Export a "schema", and the data is in "input".`)

  if (value instanceof Response) return value

  const reply = replyOf(ctx)

  if (isJsx(value)) {
    if (!jsxType) throw new TsugoError(`${method} ${path} returns JSX. That needs a plugin that knows what to do with it in the browser, for example turbo() from @tsugo/plugins/turbo.`)

    return answerWith(await partToHtml(value, { params: ctx.params, address: pageOf(ctx.request) ?? undefined }, assets), `${jsxType}; charset=utf-8`, reply)
  }

  if (onHint) {
    const found = privateIn(value, ctx)

    if (found.length) onHint(`${method} ${path} sends the ${found.join(' and the ')} of its context to the browser. In ${file}, return only the data that the page needs, and not the context.`)
  }

  const { status = 200, headers } = reply

  return value === undefined || value === null || EMPTY.has(status) ? answerWith(null, '', reply) : Response.json(value, { status: checkStatus(status), headers })
}

/** JavaScript and React ask for these names, for example to know if a value is a Promise or JSX. */
const ASKED_BY_OTHERS = new Set(['then', 'toJSON', '$$typeof'])

/** The same context, but it tells when the function reads a name that is not there. */
function watched<T extends object>(ctx: T, onMissing: (name: string) => void): T {
  return new Proxy(ctx, {
    get(target, name) {
      if (typeof name === 'string' && !(name in target) && !ASKED_BY_OTHERS.has(name)) onMissing(name)

      return Reflect.get(target, name)
    },
  })
}

/** What the answer has of the settings and the session, at any depth. A copy of the context, { ...ctx }, has them too. */
function privateIn(value: unknown, { settings, session }: Ctx): string[] {
  const found = new Set<string>()

  // JSON visits the same values as the answer, and no others.
  JSON.stringify(value, (_, item: unknown) => {
    if (item && item === settings) found.add('settings')

    if (item && item === session) found.add('session')

    return item
  })

  return [...found]
}

const hasUnreadBody = ({ body, bodyUsed, headers }: Request) => body !== null && !bodyUsed && headers.get('content-length') !== '0'

/** A form goes back to its page with the errors. Without JavaScript, it also goes back when the answer is only for a script. */
export function backToForm(request: Request, response: Response, session: Session, jsxType?: string): Response {
  const accept = request.headers.get('accept') ?? ''

  if (!isForm(request) || !accept.includes('text/html')) return response

  if (response instanceof Invalid) {
    const page = pageOf(request)

    if (!page) return response

    session.keepErrors(response.errors satisfies Errors)

    return redirect(page, 303)
  }

  if (!jsxType || accept.includes(jsxType) || !response.headers.get('content-type')?.startsWith(jsxType)) return response

  return redirect(pageOf(request) ?? '/', 303)
}
