import { dirname, join } from 'node:path'

import { compress, sendFile } from '@tsugo/core/adapters/compress'
import { typeOf } from '@tsugo/core/adapters/files'
import { createLog } from '@tsugo/core/adapters/log'
import { openPort } from '@tsugo/core/adapters/port'
import { publicOf } from '@tsugo/core/adapters/public'
import { closeOnSignal } from '@tsugo/core/adapters/signals'
import { createBridge } from '@tsugo/core/bridge/process'
import type { GoRoute } from '@tsugo/core/bridge/types'
import { AT_START, readUrl } from '@tsugo/core/config/address'
import { type LoadedConfig, readSettings } from '@tsugo/core/config/load'
import { TsugoError } from '@tsugo/core/errors'
import type { Manifest } from '@tsugo/core/manifest/scan'
import { createApp, HEALTH } from '@tsugo/core/runtime/app'
import type { Assets } from '@tsugo/core/runtime/assets'
import { connect, type Modules } from '@tsugo/core/runtime/connect'
import { addPolicy, CSP_HEADER, needsPolicy, policyOf } from '@tsugo/core/runtime/csp'
import { startDeps } from '@tsugo/core/runtime/deps'
import { drop } from '@tsugo/core/runtime/drop'
import type { Embedded } from '@tsugo/core/runtime/embedded'
import { isKnown } from '@tsugo/core/runtime/etag'
import { addHeaders, headersFor, SAFE_HEADERS } from '@tsugo/core/runtime/headers'
import { createReporter } from '@tsugo/core/runtime/report'
import { readSecrets } from '@tsugo/core/runtime/seal'
import { createSessions } from '@tsugo/core/runtime/session'
import { eventsOf } from '@tsugo/core/runtime/socket'
import { startTasks } from '@tsugo/core/runtime/tasks'
import type { Initializer } from '@tsugo/core/runtime/types'

/** All that the executable contains. */
export type ServerInput = {
  modules: Modules
  manifest: Manifest
  config: Omit<LoadedConfig, 'plugins'> & Pick<LoadedConfig, 'plugins'>
  assets: Assets

  /** The actions that are in the Go program. */
  go?: GoRoute[]

  /** The files that need the address of the app, by name, with AT_START in its place. */
  texts?: Record<string, string>

  /** The files in the executable. Without it, public/ and the Go program are in the folder. */
  embedded?: Embedded
}

/** What the program does: the pages, the functions of app/workers, or the two. "only" is one part of the functions. */
export type Command = { hasPages: boolean; folders: string[]; only?: string }

const PAGES: Command = { hasPages: true, folders: [] }

/** Milliseconds. A job can need more time to finish than a page. */
const TASKS_LIMIT = 40_000

const PUBLIC_PATH = '/_tsugo/'
const REVALIDATE = 'public, max-age=0, must-revalidate'
const PRIVATE = 'private, no-cache'

/** Seconds without data. The 10 of Bun would stop an action that waits for another server. */
const IDLE = 60

const OF_SERVER = { ...SAFE_HEADERS, 'x-frame-options': 'SAMEORIGIN' }

type Environment = Record<string, string | undefined>

/** Makes the function of the server, without a port, so that a test can use it. "folder" has public/ and the Go program. */
export async function createServer({ modules, manifest, config, assets, go, texts = {}, embedded }: ServerInput, folder: string, env: Environment) {
  const settings = readSettings(config, env)
  const url = readUrl(config.url, env)
  const policy = policyOf(config, env)
  const headersOf = headersFor(config.headers)

  const log = createLog(config.logs)
  const sessions = await createSessions(readSecrets(env), url.startsWith('https:'), new URL(url).hostname)
  const bridge = go && createBridge(embedded ? embedded.go : join(folder, 'actions'), env)
  const routes = connect(modules, manifest, config.plugins, config.lang, go && { routes: go, ...bridge! })

  await bridge?.start()

  const { values, stop } = await startDeps(routes.deps, settings).catch(async error => {
    await bridge?.close()

    throw error
  })

  const context = { ...values, settings } as Initializer

  const { report, done } = await createReporter(routes.errors, context).catch(async error => {
    await bridge?.close()
    await stop()

    throw error
  })

  const onError = (error: unknown, request: Request) => {
    log.error(error, request)
    report(error, request)

    return answerError(request)
  }

  const app = createApp({ routes, settings, assets, sessions, deps: values, url, maxBody: config.maxBody, onError })

  const close = async () => {
    await bridge?.close()

    // It can use the deps.
    await done()
    await stop()
  }

  await app.ready.catch(async error => {
    await app.close()
    await close()

    throw error
  })

  const findPublic = publicOf(folder, embedded?.public)
  const made = Object.fromEntries(Object.entries(texts).map(([name, text]) => [`/${name}`, text.replaceAll(AT_START, url)]))

  /** The same headers for a file of the disk and for one of the memory. */
  const headersOfFile = (type: string, cache: string, own: Record<string, string>, etag: string) => ({ ...OF_SERVER, ...(policy && needsPolicy(type) ? { [CSP_HEADER]: policy } : {}), 'cache-control': cache, ...own, etag })

  async function fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url)
    const own = headersOf(app.pathOf(request))
    const isRead = request.method === 'GET' || request.method === 'HEAD'
    const file = isRead ? await findPublic(pathname) : null

    if (file) {
      const cache = pathname.startsWith(PUBLIC_PATH) ? 'public, max-age=31536000, immutable' : REVALIDATE
      const headers = headersOfFile(file.file.type, cache, own, file.etag)

      return isKnown(request, headers.etag) ? new Response(null, { status: 304, headers }) : sendFile(file, request, headers)
    }

    const text = isRead ? made[pathname] : undefined

    if (text !== undefined) {
      const type = typeOf(Bun.file(pathname))
      const headers = headersOfFile(type, REVALIDATE, own, `W/"${Bun.hash(text).toString(36)}"`)

      return isKnown(request, headers.etag) ? new Response(null, { status: 304, headers }) : compress(request, new Response(text, { headers: { ...headers, 'content-type': type } }))
    }

    const response = withHeaders(await app.fetch(request), own, policy)

    if (isRead && response.status === 200 && isKnown(request, response.headers.get('etag'))) {
      drop(response)

      return new Response(null, { status: 304, headers: response.headers })
    }

    return compress(request, response)
  }

  const runTasks = (folders: string[], only?: string) => startTasks(routes.tasks.filter(({ folder }) => folders.includes(folder)), { ...context, http: app.http }, only, report)

  const socketFor = async (request: Request) => {
    const events = await app.socketFor(request)

    return events instanceof Response ? withHeaders(events, headersOf(app.pathOf(request)), policy) : events
  }

  // Bun stops what is larger than all the limits, before it arrives. The app looks at the limit of each route.
  const maxBody = Math.max(config.maxBody, ...routes.actions.map(({ maxBody = 0 }) => maxBody))

  const onSocketError = (error: unknown, request?: Request) => {
    log.error(error, request)
    report(error, request)
  }

  return { fetch, socketFor, runTasks, onSocketError, log, maxBody, leave: app.close, stop: close }
}

/** Starts what the command asks for. Gives the address, and the function that closes the server and the deps. */
export async function openServer(input: ServerInput, folder: string, env: Environment, { hasPages, folders, only }: Command = PAGES) {
  const { fetch, socketFor, runTasks, onSocketError, log, maxBody, leave, stop } = await createServer(input, folder, env)
  let isClosing = false

  const tasks = await runTasks(folders, only).catch(async error => {
    await leave()
    await stop()

    throw error
  })

  const open = () => openPort({
    port: Number(env.PORT ?? 3000),
    hostname: env.HOST ?? '0.0.0.0',
    maxRequestBodySize: maxBody,
    idleTimeout: IDLE,
    ipHeader: input.config.ipHeader,
    maxMessage: input.config.maxMessage,

    async fetch(request, server) {
      const start = performance.now()
      const response = await fetch(request)

      // The events of an SSE can come hours apart.
      if (response.headers.get('content-type')?.startsWith('text/event-stream')) server.timeout(request, 0)

      if (new URL(request.url).pathname === HEALTH && response.ok) return response

      // The port changes the answer of an action with a WebSocket into this status.
      log.answer(request, eventsOf(request) ? 101 : response.status, Math.round(performance.now() - start))

      return response
    },

    onError: onSocketError,

    // A page that comes back during the stop goes to the next server.
    socketFor: request => (isClosing ? new Response(null, { status: 503 }) : socketFor(request)),
  })

  const server = hasPages ? open() : undefined

  const close = async () => {
    isClosing = true

    const ended = tasks.stop()

    // A job can use the plugins until its end, and an open page would not let the server stop.
    if (!server) await ended

    const left = leave()

    await server?.stop()
    await Promise.all([left, ended])
    await stop()
  }

  return { url: server ? String(server.url) : '', tasks, close }
}

/** The start of the executable: ./server, ./server all, or ./server workers. */
export async function runServer(input: ServerInput, args: string[] = []) {
  try {
    const command = commandOf(args, input)
    const { url, tasks, close } = await openServer(input, dirname(process.execPath), process.env, command)

    if (url) console.log(`✓ ${url}`)

    if (tasks.about) console.log(tasks.about)

    const others = foldersIn(input).filter(folder => !command.folders.includes(folder))

    if (others.length) console.log(`! app/${others.join(' and app/')} does not run here. The command "all" runs it together with the pages, and "${others[0]}" runs it alone.`)

    closeOnSignal(close, command.folders.length ? TASKS_LIMIT : undefined)

    tasks.done.then(async () => {
      if (command.hasPages) return

      await close()

      process.exit(0)
    }, stopWith)
  } catch (error) {
    stopWith(error)
  }
}

function stopWith(error: unknown) {
  console.error(error instanceof TsugoError ? `✗ ${error.message}` : error)

  process.exit(1)
}

const foldersIn = ({ manifest }: ServerInput) => [...new Set(manifest?.tasks.map(({ folder }) => folder))]

function commandOf([name, only, ...rest]: string[], input: ServerInput): Command {
  const folders = foldersIn(input)

  if (name === undefined) return PAGES

  if (name === 'all' && only === undefined) return { hasPages: true, folders }

  if (folders.includes(name) && !rest.length) return { hasPages: false, folders: [name], only }

  throw new TsugoError(`There is no command "${[name, only, ...rest].filter(Boolean).join(' ')}". Without a command, the program has the pages. The others are: ${['all', ...folders].join(', ')}`)
}

/** The log has the error, and the user sees only that there was one. */
function answerError(request: Request): Response {
  if (request.headers.get('accept')?.includes('text/html')) {
    return new Response('<!doctype html><title>Error</title><h1>Something went wrong</h1><p>Try again in a moment.</p>', {
      status: 500,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  }

  return Response.json({ ok: false, errors: {} }, { status: 500 })
}

function withHeaders(response: Response, own: Record<string, string>, policy?: string): Response {
  const result = new Response(response.body, response)

  // The app can permit a cache for a year, but not for an error of this moment.
  if (response.status >= 400) addHeaders(result.headers, { 'cache-control': PRIVATE })

  addHeaders(result.headers, { ...OF_SERVER, 'cache-control': PRIVATE, ...own })

  // A cache between the server and the people would give the session of one person to the others.
  if (result.headers.has('set-cookie') && !/\b(private|no-store)\b/i.test(result.headers.get('cache-control')!)) result.headers.set('cache-control', PRIVATE)

  addPolicy(result.headers, policy)

  return result
}
