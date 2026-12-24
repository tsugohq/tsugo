import { type Errors, Invalid, isForm, readInput } from '@tsugo/core/runtime/input'
import type { Session } from '@tsugo/core/runtime/session'
import type { ActionRoute } from '@tsugo/core/runtime/types'

type Ctx = Record<string, unknown> & { request: Request }

/** With "onHint", which only dev has, the function also gets help for data that it does not read correctly. */
export async function runAction({ schema, run, name, method, path }: ActionRoute, ctx: Ctx, onHint?: (text: string) => void): Promise<Response> {
  if (schema) {
    const result = await readInput(schema, ctx.request)

    if (result instanceof Invalid) return result

    ctx.input = result.value
  }

  const missing = (name: string) => onHint?.(`${method} ${path} asks for "${name}", and no hook gave it. If the browser sends it, it is in the input: input.${name}`)
  const value = await run(onHint ? watched(ctx, missing) : ctx)

  if (onHint && hasUnreadBody(ctx.request)) onHint(`${method} ${path} received data, and did not read it. Export a "schema", and the data is in "input".`)

  if (value instanceof Response) return value

  if (onHint) {
    const found = privateIn(value, ctx)

    if (found.length) onHint(`${method} ${path} sends the ${found.join(' and the ')} of its context to the browser. In app/actions/${name}, return only the data that the page needs, and not the context.`)
  }

  return value === undefined || value === null ? new Response(null, { status: 204 }) : Response.json(value)
}

/** JavaScript asks for these names itself, for example to know if a value is a Promise. */
const ASKED_BY_JAVASCRIPT = new Set(['then', 'toJSON'])

/** The same context, but it tells when the function reads a name that is not there. */
function watched<T extends object>(ctx: T, onMissing: (name: string) => void): T {
  return new Proxy(ctx, {
    get(target, name) {
      if (typeof name === 'string' && !(name in target) && !ASKED_BY_JAVASCRIPT.has(name)) onMissing(name)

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

/** A form without JavaScript goes back to its page, and the page shows the errors. */
export function backToForm(request: Request, response: Response, session: Session): Response {
  if (!(response instanceof Invalid) || !isForm(request) || !request.headers.get('accept')?.includes('text/html')) return response

  const page = request.headers.get('referer')

  if (!page || !URL.canParse(page) || new URL(page).host !== request.headers.get('host')) return response

  session.keepErrors(response.errors satisfies Errors)

  const { pathname, search } = new URL(page)

  // Two slashes at the start would be the address of another site.
  return new Response(null, { status: 303, headers: { location: pathname.replace(/^\/+/, '/') + search } })
}
