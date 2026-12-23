import { Hono } from 'hono'

import { fileFor, METHODS } from '@tsugo/core/config/routes'
import { comparePaths, shapeOf } from '@tsugo/core/manifest/path'
import { OFFLINE } from '@tsugo/core/pwa/head'
import { backToForm, runAction } from '@tsugo/core/runtime/action'
import type { Assets } from '@tsugo/core/runtime/assets'
import { createCall } from '@tsugo/core/runtime/call'
import { NO_HOOKS, runHooks } from '@tsugo/core/runtime/hooks'
import { isFromHere } from '@tsugo/core/runtime/origin'
import { render } from '@tsugo/core/runtime/render'
import { withoutSlash } from '@tsugo/core/runtime/responses'
import { Session, type Sessions } from '@tsugo/core/runtime/session'
import type { ActionRoute, Routes, ViewRoute } from '@tsugo/core/runtime/types'

export type AppParts = {
  routes: Routes
  settings: Record<string, string>
  assets: Assets

  /** The values of the deps, by name. */
  deps: Record<string, unknown>

  /** The public address of the app. In development it is the address in the browser. */
  url?: string

  /** Without it, there is no session. A static site has none. */
  sessions?: Sessions

  /** Makes the answer for an error that nobody expected. */
  onError: (error: unknown, request: Request) => Response | Promise<Response>

  /** Dev shows this text to the developer. */
  onHint?: (text: string) => void
}

export type App = { fetch: (request: Request) => Promise<Response> }

type Handler = (ctx: Record<string, unknown> & { request: Request; params: Record<string, string>; session: Session }) => Promise<Response>

/** Connects the routes to a function that changes a Request into a Response. */
export function createApp({ routes, settings, assets, deps, url, sessions, onError, onHint }: AppParts): App {
  const { views, actions, notFound, offline, content } = routes
  const app = new Hono()
  const urlOf = (request: Request) => url ?? new URL(request.url).origin

  /** The action receives the cookie and the token of the user, and nothing more of the first request. */
  const callFor = (request: Request) =>
    createCall(async (path, init) => {
      const headers = new Headers(init.headers)

      for (const name of ['cookie', 'authorization', 'host']) {
        const value = request.headers.get(name)

        if (value) headers.set(name, value)
      }

      return app.fetch(new Request(new URL(path, request.url), { ...init, headers }))
    })

  /** Makes the context, and saves the session after the answer. */
  const answer = async (request: Request, params: Record<string, string>, handler: Handler) => {
    const session = sessions ? await sessions.open(request) : new Session()
    const response = await handler({ ...deps, request, params, query: new URL(request.url).searchParams, settings, session, url: urlOf(request), call: callFor(request) })

    return sessions ? sessions.save(session, response) : response
  }

  const missing = (request: Request) => answer(request, {}, ctx => page({ ...notFound, hooks: NO_HOOKS }, ctx, 404))

  const page = (route: Omit<ViewRoute, 'path'>, ctx: Parameters<Handler>[0], status = 200) => {
    Object.assign(ctx, { content, page: route.page ?? null, errors: ctx.session.takeErrors() })

    return runHooks(route.hooks, ctx, async () => {
      const response = await render(route, ctx, { assets, status })

      // `load` stopped with notFound(): show the page of the app, with the session of this request.
      return response.status === 404 && status !== 404 ? render(notFound, ctx, { assets, status: 404 }) : response
    })
  }

  const act = (route: ActionRoute, request: Request, params: Record<string, string>) => {
    if (!route.isOpen && !isFromHere(request, urlOf(request))) {
      if (route.isDefault) onHint?.(`Another site has a link to ${route.path}, and tsugo refused it, because no line in config/routes.ts names the action. To open it, write:\n\n${fileFor('GET', route.path, route.name)}\n`)

      return Response.json({ ok: false, errors: { input: ['The request came from another site'] } }, { status: 403 })
    }

    return answer(request, params, async ctx => {
      // The name is there before the hooks run, so that no hook can use it.
      ctx.input = undefined

      const response = await runHooks(route.hooks, ctx, () => runAction(route, ctx, onHint))

      return backToForm(request, response, ctx.session)
    })
  }

  // The worker of the browser asks for it one time, and keeps it.
  if (assets.pwa) app.get(OFFLINE, c => answer(c.req.raw, {}, ctx => page({ ...offline, hooks: NO_HOOKS }, ctx)))

  const all = [
    ...views.map(route => ({ path: route.path, method: 'GET', run: (request: Request, params: Record<string, string>) => answer(request, params, ctx => page(route, ctx)) })),
    ...actions.map(route => ({ path: route.path, method: route.method, run: (request: Request, params: Record<string, string>) => act(route, request, params) })),
  ].sort((a, b) => comparePaths(a.path, b.path))

  for (const { path, method, run } of all) app.on(method, path, c => run(c.req.raw, c.req.param()))

  // The address exists, but not with this method.
  for (const shape of new Set(all.map(({ path }) => shapeOf(path)))) {
    const same = all.filter(({ path }) => shapeOf(path) === shape)
    const allow = [...new Set(same.map(({ method }) => method))].join(', ')

    const action = actions.find(({ path, isDefault }) => isDefault && shapeOf(path) === shape)

    app.all(same[0]!.path, ({ req }) => {
      if (action && METHODS.includes(req.method)) onHint?.(`${req.method} ${action.path} does not exist. The action is GET, because no line in config/routes.ts names it. For ${req.method}, write:\n\n${fileFor(req.method, action.path, action.name)}\n`)

      return Response.json({ ok: false, errors: {} }, { status: 405, headers: { allow } })
    })
  }

  app.notFound(c => {
    const isPage = c.req.method === 'GET' || c.req.method === 'HEAD'
    const correct = isPage ? withoutSlash(c.req.url) : null

    if (correct && app.router.match('GET', new URL(correct, c.req.url).pathname)[0].length) return c.redirect(correct, 307)

    return isPage ? missing(c.req.raw) : Response.json({ ok: false, errors: {} }, { status: 404 })
  })

  app.onError((error, c) => onError(error, c.req.raw))

  return { fetch: async request => app.fetch(request) }
}
