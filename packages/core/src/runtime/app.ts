import { Hono } from 'hono'
import { getPath } from 'hono/utils/url'

import { safeDecode } from '@tsugo/core/adapters/files'
import { TsugoError } from '@tsugo/core/errors'
import { fileFor, type Formats, METHODS } from '@tsugo/core/config/routes'
import { areaOf, comparePaths, fillPath, paramsOf, pluginPath, shapeOf } from '@tsugo/core/manifest/path'
import type { SocketEvents } from '@tsugo/core/plugin'
import { OFFLINE } from '@tsugo/core/pwa/head'
import { backToForm, runAction } from '@tsugo/core/runtime/action'
import type { Assets } from '@tsugo/core/runtime/assets'
import { limitBody, tooLarge } from '@tsugo/core/runtime/body'
import { asSame, callerOf, setCaller } from '@tsugo/core/runtime/caller'
import { createCookies } from '@tsugo/core/runtime/cookies'
import { drop, withoutBody } from '@tsugo/core/runtime/drop'
import { withEtag } from '@tsugo/core/runtime/etag'
import { type Flash, flashOf, isOpened, withMessages } from '@tsugo/core/runtime/flash'
import { NO_HOOKS, runHooks } from '@tsugo/core/runtime/hooks'
import { createHttp, type Http, TO_APP } from '@tsugo/core/runtime/http'
import { createInitializers } from '@tsugo/core/runtime/initializers'
import { isForm } from '@tsugo/core/runtime/input'
import { findPlace, keepPlace, keepView, matcherOf, routePathOf } from '@tsugo/core/runtime/layer'
import { FIELD, hiddenRequest, isHidden } from '@tsugo/core/runtime/method'
import { stoppable } from '@tsugo/core/runtime/stoppable'
import { isFromHere, isSocketFromHere } from '@tsugo/core/runtime/origin'
import { outagePage } from '@tsugo/core/runtime/outage'
import { keepPerson, withPerson } from '@tsugo/core/runtime/person'
import { createCounter, limitFor, NO_RATE_LIMIT, refuseMany } from '@tsugo/core/runtime/rate_limit'
import { render } from '@tsugo/core/runtime/render'
import { checkStatus, replyOf } from '@tsugo/core/runtime/reply'
import { withoutSlash } from '@tsugo/core/runtime/responses'
import { Session, type Sessions } from '@tsugo/core/runtime/session'
import { createSockets, isUpgrade } from '@tsugo/core/runtime/socket'
import { withTextType } from '@tsugo/core/runtime/text'
import type { ActionRoute, Initializer, PluginRoute, Routes, ViewRoute } from '@tsugo/core/runtime/types'
import { ERRORS, forVisit, GO, visitOf } from '@tsugo/core/runtime/visit'

export type AppParts = {
  routes: Routes
  settings: Record<string, string>
  assets: Assets

  /** The values of the deps, by name. */
  deps: Record<string, unknown>

  /** The public address of the app. In development it is the address in the browser. */
  url?: string

  /** Bytes. The largest body for an action whose route has no limit of its own. */
  maxBody?: number

  /** Without it, there is no session. A static site has none. */
  sessions?: Sessions

  /** Writes the error in the log, and makes a simple answer. If the app has the page _500.tsx, that one is the answer. With `isApp`, the app made the request itself, with `http`. */
  onError: (error: unknown, request: Request, by: { isApp: boolean }) => Response | Promise<Response>

  /** Dev shows this text to the developer. */
  onHint?: (text: string) => void
}

type ToApp = (path: string, init: RequestInit) => Promise<Response>

export type App = {
  fetch: (request: Request) => Promise<Response>

  /** The address with its subdomain: / of admin.example.com is /admin. */
  pathOf: (request: Request) => string

  /** The plugin that gets the WebSocket of this request, or the refusal. Undefined if the address has none. */
  socketFor: (request: Request) => SocketEvents | Response | undefined

  /** Calls the actions of the app when there is no person, for example in a worker. */
  http: Http

  /** The simple function below "http". */
  toApp: ToApp

  /** Stops the initializers, and then the WebSockets and the connections of the plugins. The other requests can finish. */
  close: () => Promise<void>

  /** The plugins and the initializers started. Without this, the app must not answer. */
  ready: Promise<unknown>
}

type Handler = (ctx: Record<string, unknown> & { request: Request; params: Record<string, string>; session: Session; flash: Flash }) => Promise<Response>

/** A proxy or a deploy asks here if the server works. The deps started before the port opened. */
export const HEALTH = '/up'

/** In dev, an error shows its code. This address shows the page that the person will see. */
export const FAILED = '/_tsugo/500'

/** The same for the other pages of an error. */
export const REFUSED = '/_tsugo/406'
export const outagePath = (status: number) => `/_tsugo/${status}`

/** The browser left before the answer. nginx uses this number too, and nobody receives it. */
const LEFT = 499

/** The default of tsugo.config.ts, 10mb. */
const MAX_BODY = 10 * 1024 * 1024

/** Connects the routes to a function that changes a Request into a Response. */
export function createApp({ routes, settings, assets, deps, url, maxBody = MAX_BODY, sessions, onError, onHint }: AppParts): App {
  const { initializers, views, actions, ofPlugins, plugins, redirects, subdomains, notFound, failed, refused, outages, offline, content, jsxType, layers, prefixes } = routes
  const base = url && new URL(url)
  const cookiesOf = sessions?.cookies ?? createCookies(undefined, { secure: false })
  const hosts = ['localhost', ...(base ? [base.hostname.replace(/^www\./, '')] : [])]

  const sockets = createSockets(keepPerson)

  /** The subdomain of a request, or an empty text for the main site. */
  const hostArea = (request: Request) => {
    const address = `http://${request.headers.get('host') ?? new URL(request.url).host}`
    const { hostname } = new URL(URL.canParse(address) ? address : request.url)

    return subdomains.find(name => hosts.some(host => hostname === `${name}.${host}`)) ?? ''
  }

  const urlOf = (request: Request) => {
    const area = hostArea(request)

    if (!base) return new URL(request.url).origin

    return area ? `${base.protocol}//${area}.${base.host.replace(/^www\./, '')}` : base.origin
  }

  const count = createCounter()

  /** The requests of the app to its own actions. They have no limit, because the app made them. */
  const own = new WeakSet<Request>()

  /** A copy of a request belongs to the app too. */
  const asOwn = <T extends Request | null>(copy: T, first: Request): T => {
    if (copy && own.has(first)) own.add(copy)

    return copy
  }

  /** The action receives the cookie and the token of the user, and nothing more of the first request. */
  const toAppAs = (request: Request) => async (path: string, init: RequestInit) => {
    const headers = new Headers(init.headers)

    for (const name of ['cookie', 'authorization', 'host']) {
      const value = request.headers.get(name)

      if (value && !headers.has(name)) headers.set(name, value)
    }

    // An action on the server can call each action, so the address decides, and not the host.
    const next = asSame(new Request(new URL(path, request.url), { ...init, headers }), request)

    own.add(next)

    return stoppable(() => ownApps[areaOf(path, subdomains)]!.fetch(next), next.signal)
  }

  /** No person made this request, so it has no cookie and no "ip". Its name in the log is new. */
  const toAppAlone: ToApp = (path, init) => toAppAs(setCaller(new Request(url ?? 'http://localhost'), { ip: '', id: crypto.randomUUID() }))(path, init)

  /** Makes the context, and saves the session after the answer. */
  const answer = async (request: Request, route: string, params: Record<string, string>, handler: Handler) => {
    const session = sessions ? await sessions.open(request) : new Session()
    const cookies = cookiesOf(request)
    const { pathname, search, searchParams } = new URL(request.url)
    const url = urlOf(request)
    const { ip, id: requestId } = callerOf(request)
    const toApp = toAppAs(request)
    const response = await withPerson(request, () => handler({ ...deps, request, ip, requestId, route, params, query: searchParams, settings, session, cookies, response: { headers: new Headers() }, flash: flashOf(session), url, fullUrl: url + pathname + search, http: createHttp(toApp), rate_limit: NO_RATE_LIMIT, [TO_APP]: toApp })).then(withTextType)

    return sessions ? sessions.save(session, cookies.save(response)) : response
  }

  const missing = (request: Request) => answer(request, '', {}, ctx => page({ ...notFound, hooks: NO_HOOKS }, ctx, 404))

  /** The log has the error, and the person sees the page of the app. */
  const fail = async (error: unknown, request: Request) => {
    const { signal, headers } = request

    if (signal.aborted && (error === signal.reason || (error as Error | null)?.name === 'AbortError')) return new Response(null, { status: LEFT })

    const by = { isApp: own.has(request) }
    const simple = await onError(error, request, by)

    if (!failed || !headers.get('accept')?.includes('text/html')) return simple

    // The same problem can also stop this page, for example in the `load` of a layout.
    return failedPage(request).catch(async cause => {
      await onError(cause, request, by)

      return simple
    })
  }

  const failedPage = (request: Request) => answer(request, '', {}, ctx => page({ ...failed!, hooks: NO_HOOKS }, ctx, 500))

  const refusedPage = (request: Request) => answer(request, '', {}, ctx => page({ ...refused!, hooks: NO_HOOKS }, ctx, 406))

  /** A hook or an action refused a person with 406. A program, and an answer that is already a page, stay as they are. */
  const withPage = async (request: Request, response: Response) => {
    const wantsPage = refused && response.status === 406 && request.headers.get('accept')?.includes('text/html') && !response.headers.get('content-type')?.startsWith('text/html')

    if (!wantsPage) return response

    const shown = await refusedPage(request).catch(async cause => {
      await onError(cause, request, { isApp: own.has(request) })

      return undefined
    })

    if (!shown) return response

    // The last cookie with a name wins, and the first answer knows more.
    for (const cookie of response.headers.getSetCookie()) shown.headers.append('set-cookie', cookie)

    drop(response)

    return withoutBody(request, shown)
  }

  const page = async (route: Omit<ViewRoute, 'path'>, ctx: Parameters<Handler>[0], status = 200) => {
    const errors = ctx.session.takeErrors()

    Object.assign(ctx, { content, page: route.page ?? null, errors })

    const response = await runHooks(route.hooks, ctx, async () => {
      const isForPerson = isOpened(ctx.request)
      let isRead = false

      const loadCtx = withMessages(ctx, isForPerson ? ctx.session.messages() : {}, () => {
        isRead = true
      })

      const first = await render(route, loadCtx, { assets, status })

      // `load` stopped with notFound(): show the page of the app, with the session of this request.
      const response = first.status === 404 && status !== 404 ? await render(notFound, loadCtx, { assets, status: 404 }) : first
      const reply = replyOf(ctx)

      if (!sessions && (reply.status !== undefined || [...reply.headers].length)) throw new TsugoError('"response" needs a server, and the output is "static"')

      const isRedirect = response.status >= 300 && response.status < 400

      // After a redirect, the next page shows the messages.
      if (isRead && isForPerson && !isRedirect) ctx.session.dropMessages()

      if (visitOf(ctx.request) && Object.keys(errors).length) response.headers.set(ERRORS, 'true')

      // The 404 of notFound() and the 500 keep their status.
      return reply.status !== undefined && response.status === 200 ? new Response(response.body, { status: checkStatus(reply.status), headers: response.headers }) : response
    })

    // The browser must not keep a page with the errors of one request.
    return response.headers.has(ERRORS) ? response : withEtag(response)
  }

  const act = async (route: ActionRoute, raw: Request, params: Record<string, string>) => {
    // A browser lets each site open a WebSocket with the cookies of the person, so this check is also for an open route.
    const isAccepted = isUpgrade(raw) ? isSocketFromHere(raw, urlOf(raw)) : route.isOpen || isFromHere(raw, urlOf(raw))

    if (!isAccepted) {
      if (route.isDefault && !isUpgrade(raw)) onHint?.(`Another site has a link to ${route.path}, and tsugo refused it, because no line in config/routes.ts names the action. To open it, write:\n\n${fileFor('GET', route.path, route.name)}\n`)

      return Response.json({ ok: false, errors: { input: ['The request came from another site'] } }, { status: 403 })
    }

    const { request, isTooLarge } = limitBody(raw, own.has(raw) ? Infinity : limitOf(route))

    if (isTooLarge()) return refuseSize(route)

    const response = answer(request, route.path, params, async ctx => {
      // The name is there before the hooks run, so that no hook can use it.
      ctx.input = undefined

      const { chosen, rateLimit } = limitFor(route.rateLimit)
      let wait = own.has(raw) ? 0 : undefined

      ctx.rate_limit = rateLimit

      const response = await runHooks(route.hooks, ctx, async () => {
        // All the "before" hooks ran, so the limit is the last one. An "around" hook can come here two times, and it is one request.
        wait ??= waitFor(route, chosen, ctx.ip as string)

        if (wait) return refuseMany(wait)

        const result = await runAction(route, ctx, { assets, jsxType, onHint })

        sockets.remember(result, raw)

        return result
      })

      return backToForm(request, response, ctx.session, jsxType)
    })

    // Without content-length, the action read a part of the body, and then got an error or data that is not valid.
    return response.then(
      result => {
        if (!isTooLarge()) return result

        drop(result)

        return refuseSize(route)
      },
      error => {
        if (isTooLarge()) return refuseSize(route)

        throw error
      },
    )
  }

  /** Milliseconds, or 0 for a request that can continue. */
  const waitFor = ({ method, path }: ActionRoute, { to, within, by }: ReturnType<typeof limitFor>['chosen'], ip: string): number => {
    if (to === undefined || to === Infinity) return 0

    if (within === undefined) {
      onHint?.(`A hook gave a limit to ${method} ${path}, but no time, so the action has no limit. Put "rate_limit" in its line of config/routes.ts, for example { to: 10, within: '3m' }, or give "within" in the hook.`)

      return 0
    }

    return count(`${method} ${path} ${by === undefined ? `ip ${ip}` : `by ${by}`}`, { to, within })
  }

  const limitOf = (route: ActionRoute) => route.maxBody ?? maxBody

  const refuseSize = (route: ActionRoute) => {
    onHint?.(`${route.method} ${route.path} refused a body of more than ${Math.floor(limitOf(route) / 1024)} KB. To accept more, put "maxBody" in its line of config/routes.ts, for example { maxBody: '200mb' }. For all the actions, put it in tsugo.config.ts.`)

    return tooLarge()
  }

  const ofPlugin = ({ path, run, hooks, answer: answerOf, file }: PluginRoute, request: Request, params: Record<string, string>) => {
    if (!isFromHere(request, urlOf(request))) return new Response(null, { status: 403 })

    return answer(request, path, params, ctx =>
      runHooks(hooks, ctx, async () => {
        const value = await run(ctx)

        return value instanceof Response ? value : answerOf(value, ctx, file)
      }),
    )
  }

  type Run = (request: Request, params: Record<string, string>) => Response | Promise<Response>

  /** The address of a plugin does not start with the name of its subdomain, so "area" has it. */
  type Item = { area?: string; path: string; method: string; formats?: Formats; run: Run; action?: ActionRoute; page?: 'view' | 'content' }

  const items: Item[] = [
    ...views.map((route): Item => ({ path: route.path, method: 'GET', page: route.page ? 'content' : 'view', run: (request: Request, params: Record<string, string>) => answer(request, route.path, params, ctx => page(route, ctx)) })),
    ...actions.map(route => ({ path: route.path, method: route.method, formats: route.formats, action: route, run: (request: Request, params: Record<string, string>) => act(route, request, params) })),
    ...ofPlugins.map(route => ({ area: areaOf(route.path, subdomains), path: pluginPath(route.folder, route.path), method: 'GET', run: (request: Request, params: Record<string, string>) => ofPlugin(route, request, params) })),
    ...redirects.map(({ path, to, status, formats }) => ({ path, method: 'GET', formats, run: (request: Request, params: Record<string, string>) => moved(fillPath(to, params), status, request) })),
  ]

  // A static site has no server. An app can have its own page or action with this address.
  if (sessions && !items.some(({ path }) => path === HEALTH)) items.push({ path: HEALTH, method: 'GET', run: () => new Response('ok', { headers: { 'content-type': 'text/plain; charset=utf-8' } }) })

  /** The addresses of the main site and of each subdomain, for the plugins that look at them before the routes. */
  const reads = new Map<string, Parameters<typeof findPlace>[1]>()
  const routersOf = (isOwn: boolean) => Object.fromEntries(['', ...subdomains].map(area => [area, routerOf(area, isOwn)]))
  const apps = routersOf(false)

  /** For the requests of the app to itself. Only these routes have the actions with the origin "app". */
  const ownApps = actions.some(({ isInternal }) => isInternal) ? routersOf(true) : apps

  /** The main site and each subdomain have their own routes, so that /:page of one never answers for the other. */
  function routerOf(area: string, isOwn: boolean): Hono {
    const app = new Hono({ getPath: request => routePathOf(request) ?? getPath(request) })

    // The worker of the browser asks for it one time, and keeps it.
    if (assets.pwa) app.get(OFFLINE, c => answer(c.req.raw, OFFLINE, {}, ctx => page({ ...offline, hooks: NO_HOOKS }, ctx)))

    if (onHint) {
      if (failed) app.get(FAILED, c => failedPage(c.req.raw))

      if (refused) app.get(REFUSED, c => refusedPage(c.req.raw))

      for (const outage of outages) {
        const head = assets.css.map(href => `<link rel="stylesheet" href="${href}">`).join('')

        app.get(outagePath(outage.status), async () => new Response(await outagePage(outage, head), { status: outage.status, headers: { 'content-type': 'text/html; charset=utf-8' } }))
      }
    }

    const ofArea = items.filter(item => (item.area ?? areaOf(item.path, subdomains)) === area)
    const complete = (area ? ofArea.flatMap(item => (item.area ? item : inArea(item, area))) : ofArea).sort((a, b) => comparePaths(a.path, b.path))

    // Without its route, an internal action is as one that does not exist, for each method and with a "/" at the end.
    const all = isOwn ? complete : complete.filter(({ action }) => !action?.isInternal)

    if (layers.length && !isOwn) reads.set(area, all.filter(({ method }) => method === 'GET').map(({ path, page, formats }) => ({ path, kind: page, fits: fitterOf(path, formats) })))

    // A form with the hidden field "_method" has the method POST. This is first, because a POST action can have the same address.
    for (const path of new Set(all.filter(({ method }) => isHidden(method)).map(({ path }) => path))) {
      app.post(patternOf(path), async (c, next) => {
        const first = c.req.raw
        const largest = Math.max(...all.filter(item => item.path === path && item.action).map(({ action }) => limitOf(action!)))
        const { request: raw, isTooLarge } = limitBody(first, own.has(first) ? Infinity : largest)

        if (isTooLarge()) return tooLarge()

        // Another route can still read it.
        c.req.raw = asOwn(raw, first)

        const request = asOwn(await hiddenRequest(raw), first)

        if (isTooLarge()) return tooLarge()

        const item = all.find(item => item.path === path && item.method === request?.method)

        return request && item && fits(item.formats, c.req.param()) ? item.run(request, c.req.param()) : next()
      })
    }

    for (const { path, method, formats, run } of all) {
      app.on(method, patternOf(path), async (c, next) => (fits(formats, c.req.param()) ? withoutBody(c.req.raw, await run(c.req.raw, c.req.param())) : next()))
    }

    // The address exists, but not with this method.
    for (const shape of new Set(all.map(({ path }) => shapeOf(path)))) {
      const same = all.filter(({ path }) => shapeOf(path) === shape)
      const [{ path }] = same as [Item]

      app.all(patternOf(path), ({ req }, next) => {
        const values = paramsOf(path).map(name => req.param(name)!)

        // Two routes can have a different name for the same parameter.
        const correct = same.filter(item => fits(item.formats, Object.fromEntries(paramsOf(item.path).map((name, i) => [name, values[i]!]))))

        if (!correct.length) return next()

        const action = correct.find(({ action }) => action?.isDefault)?.action

        if (action && METHODS.includes(req.method)) onHint?.(`${req.method} ${action.path} does not exist. The action is GET, because no line in config/routes.ts names it. For ${req.method}, write:\n\n${fileFor(req.method, action.path, action.name)}\n`)

        const hidden = req.method === 'POST' && isForm(req.raw) ? correct.find(({ method }) => isHidden(method)) : undefined

        if (hidden) onHint?.(`POST ${hidden.path} does not exist, but ${hidden.method} does. HTML has only "get" and "post", so put this in the form:\n\n  <input type="hidden" name="${FIELD}" value="${hidden.method.toLowerCase()}" />\n`)

        const allow = [...new Set(correct.map(({ method }) => method))].join(', ')

        return Promise.resolve(Response.json({ ok: false, errors: {} }, { status: 405, headers: { allow } }))
      })
    }

    app.notFound(async c => {
      const internal = isOwn ? undefined : complete.find(({ method, path, action }) => action?.isInternal && method === c.req.method && matcherOf(path)(c.req.path))

      if (internal) onHint?.(`${internal.method} ${internal.path} has the origin "app" in config/routes.ts, so only the app can call it, with "http" in an action, a page or a worker. For all the others, the answer is 404.`)

      const isPage = c.req.method === 'GET' || c.req.method === 'HEAD'
      const correct = isPage ? withoutSlash(c.req.url) : null

      if (correct && app.router.match('GET', withoutSlash(new URL(c.req.path, c.req.url).href) ?? new URL(correct, c.req.url).pathname)[0].length) return c.redirect(correct, 307)

      // A program that did not ask for HTML, such as a client of an API, gets JSON. A static site asks for the page to write it.
      const wantsPage = isPage && (!sessions || c.req.header('accept')?.includes('text/html'))

      return wantsPage ? withoutBody(c.req.raw, await missing(c.req.raw)) : Response.json({ ok: false, errors: {} }, { status: 404 })
    })

    app.onError(async (error, c) => withoutBody(c.req.raw, await fail(error, c.req.raw)))

    return app
  }

  const pathOf = (request: Request) => {
    const area = hostArea(request)
    const { pathname } = new URL(request.url)

    // Without the real text, the address still belongs to its folder.
    const complete = safeDecode(pathname) ?? pathname
    const path = layers.length ? findPlace(complete, reads.get(area)!, prefixes).path : complete

    return area && areaOf(path, subdomains) !== area ? `/${area}${path === '/' ? '' : path}` : path
  }

  /** The plugins run around the routes, and also around the page of an error. */
  const answerInside = (request: Request): Promise<Response> => {
    const area = hostArea(request)
    const inside = async () => withPage(request, await apps[area]!.fetch(request))

    if (!layers.length) return inside()

    const find = (address: string) => findPlace(address, reads.get(area)!, prefixes)

    const ctx = {
      request,
      url: urlOf(request),
      find,
      ...(sessions && { cookies: cookiesOf(request), session: () => sessions.open(request) as Promise<{ get: (name: string) => unknown }> }),
    }

    keepPlace(request, find(getPath(request)).path)

    const run = layers.reduceRight<() => Promise<Response>>((next, { module, options }) => async () => {
      return module.around({ ...ctx, options }, view => {
        if (view) keepView(request, view)

        return next()
      })
    }, inside)

    return run().then(response => (ctx.cookies ? ctx.cookies.save(response) : response), async error => withoutBody(request, await fail(error, request)))
  }

  const socketFor = (request: Request) => {
    const { pathname } = new URL(request.url)
    const { socket } = plugins.find(({ folder }) => pluginPath(folder, '/') === pathname)?.server ?? {}

    // A static site has no server.
    if (!sessions || !socket) return undefined

    return isSocketFromHere(request, urlOf(request)) ? socket : new Response(null, { status: 403 })
  }

  const boot = { ...deps, settings } as Initializer
  const running = createInitializers(initializers, boot)

  async function start() {
    await Promise.all(plugins.map(async ({ server, config }) => server.start?.({ assets, config: config && (() => valueOf(config, boot)), sealer: sessions?.sealer })))

    // They come last, so they can already use the plugins.
    await running.start()
  }

  const close = async () => {
    await running.stop()

    for (const { server } of plugins) server.stop?.()

    await sockets.close()
  }

  return {
    async fetch(request) {
      // Only a server knows the caller.
      setCaller(request, callerOf(request))

      const response = await answerInside(request)

      sockets.decide(request, response)

      // Only forVisit() writes this address. An action can give the answer of another server.
      if (response.headers.has(GO)) response.headers.delete(GO)

      return forVisit(request, response, urlOf(request))
    },

    pathOf,
    socketFor,
    http: createHttp(toAppAlone),
    toApp: toAppAlone,
    close,
    ready: start(),
  }
}

/** The file of a plugin gives its value, or a function that makes it from the deps. */
export async function valueOf(load: () => Promise<unknown>, boot: Initializer): Promise<unknown> {
  const value = await load()

  return typeof value === 'function' ? value(boot) : value
}

/** The address without the name of the subdomain. The complete one works too: http uses it, and a page goes to the short one. */
function inArea<T extends { path: string; action?: ActionRoute; run: (request: Request, params: Record<string, string>) => unknown }>(item: T, area: string): T[] {
  const short = item.path.slice(area.length + 1) || '/'
  const goShort = (request: Request, params: Record<string, string>) => moved(fillPath(short, params), 307, request)

  return [{ ...item, path: short }, item.action ? item : { ...item, run: goShort }]
}

/** Keeps the query, for example the source of a visit. */
function moved(to: string, status: number, request: Request): Response {
  const { search } = new URL(request.url)

  // With two slashes at the start, the browser would go to another site.
  const address = to.replace(/^\/{2,}/, '/')

  return new Response(null, { status, headers: { location: address.includes('?') ? address : address + search } })
}

/** In Hono, a parameter for the rest of the address has a pattern. */
const patternOf = (path: string) => path.replace(/\*(\w+)$/, ':$1{.+}')

/** Compares a complete address with a route and its formats. */
function fitterOf(path: string, formats?: Formats): (address: string) => boolean {
  const matches = matcherOf(path)
  const parts = path.split('/')

  return address => {
    if (!matches(address)) return false

    const values = address.split('/')

    return fits(formats, Object.fromEntries(parts.flatMap((part, i) => (/^[:*]/.test(part) ? [[part.slice(1), safeDecode(part[0] === '*' ? values.slice(i).join('/') : values[i]!) ?? '']] : []))))
  }
}

const fits = (formats: Formats = {}, params: Record<string, string>) => Object.entries(formats).every(([name, [source, flags]]) => new RegExp(`^(?:${source})$`, flags).test(params[name]!))
