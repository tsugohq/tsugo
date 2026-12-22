import { type Errors, Invalid, isForm, readInput } from '@tsugo/core/runtime/input'
import type { Session } from '@tsugo/core/runtime/session'
import type { ActionRoute } from '@tsugo/core/runtime/types'

export async function runAction({ schema, run }: ActionRoute, ctx: Record<string, unknown> & { request: Request }): Promise<Response> {
  if (schema) {
    const result = await readInput(schema, ctx.request)

    if (result instanceof Invalid) return result

    ctx.input = result.value
  }

  const value = await run(ctx)

  if (value instanceof Response) return value

  return value === undefined || value === null ? new Response(null, { status: 204 }) : Response.json(value)
}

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
