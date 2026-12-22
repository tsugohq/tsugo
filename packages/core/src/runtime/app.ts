import { type Context, Hono } from 'hono'

import { render } from '@tsugo/core/runtime/render'
import type { AppParts, Load } from '@tsugo/core/runtime/types'

/** Connects the routes to a function that changes a Request into a Response. */
export function createApp({ views, notFound, content, settings, assets }: AppParts) {
  const app = new Hono()

  const contextOf = (c: Context, page: Load['page'] = null): Load => ({
    request: c.req.raw,
    params: c.req.param(),
    settings,
    content,
    page,
  })

  const missing = (c: Context) => render(notFound, contextOf(c), { assets, status: 404 })

  for (const route of views) {
    app.get(route.path, async c => {
      const response = await render(route, contextOf(c, route.page), { assets })

      return response.status === 404 ? missing(c) : response
    })
  }

  app.notFound(missing)

  app.onError(error => {
    throw error
  })

  return { fetch: async (request: Request): Promise<Response> => app.fetch(request) }
}
