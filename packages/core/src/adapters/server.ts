import { dirname, join } from 'node:path'

import { compress, sendFile } from '@tsugo/core/adapters/compress'
import { findFile } from '@tsugo/core/adapters/files'
import { openPort } from '@tsugo/core/adapters/port'
import { closeOnSignal } from '@tsugo/core/adapters/signals'
import { createBridge } from '@tsugo/core/bridge/process'
import type { GoRoute } from '@tsugo/core/bridge/types'
import { type LoadedConfig, readSettings } from '@tsugo/core/config/load'
import { TsugoError } from '@tsugo/core/errors'
import type { Manifest } from '@tsugo/core/manifest/scan'
import { createApp, HEALTH } from '@tsugo/core/runtime/app'
import type { Assets } from '@tsugo/core/runtime/assets'
import { connect, type Modules } from '@tsugo/core/runtime/connect'
import { addPolicy, CSP_HEADER, needsPolicy, policyOf } from '@tsugo/core/runtime/csp'
import { startDeps } from '@tsugo/core/runtime/deps'
import { isKnown } from '@tsugo/core/runtime/etag'
import { createSessions } from '@tsugo/core/runtime/session'

/** All that the executable contains. */
export type ServerInput = {
  modules: Modules
  manifest: Manifest
  config: Omit<LoadedConfig, 'plugins'> & Pick<LoadedConfig, 'plugins'>
  assets: Assets

  /** The actions that are in the Go program. */
  go?: GoRoute[]
}

const MAX_BODY = 10 * 1024 * 1024
const PUBLIC_PATH = '/_tsugo/'

/** Seconds without data. The 10 of Bun would stop an action that waits for another server. */
const IDLE = 60

const SAFE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'SAMEORIGIN',
}

type Environment = Record<string, string | undefined>

/** Makes the function of the server, without a port, so that a test can use it. "folder" has public/ and the Go program. */
export async function createServer({ modules, manifest, config, assets, go }: ServerInput, folder: string, env: Environment) {
  const settings = readSettings(config, env)
  const policy = policyOf(config, env)

  if (!env.SESSION_SECRET) throw new TsugoError('SESSION_SECRET has no value. Make one with: openssl rand -hex 32')

  const sessions = await createSessions(env.SESSION_SECRET, config.url.startsWith('https:'))
  const bridge = go && createBridge(join(folder, 'actions'), env)
  const routes = connect(modules, manifest, config.plugins, config.lang, go && { routes: go, ...bridge! })

  await bridge?.start()

  const { values, stop } = await startDeps(routes.deps, settings).catch(async error => {
    await bridge?.close()

    throw error
  })

  const app = createApp({ routes, settings, assets, sessions, deps: values, url: config.url, onError: answerError })

  const close = async () => {
    await bridge?.close()
    await stop()
  }

  await app.ready.catch(async error => {
    await app.close()
    await close()

    throw error
  })

  async function fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url)
    const isRead = request.method === 'GET' || request.method === 'HEAD'
    const file = isRead ? await findFile(join(folder, 'public'), pathname) : null

    if (file) {
      const cache = pathname.startsWith(PUBLIC_PATH) ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate'

      const headers = { ...SAFE_HEADERS, ...(policy && needsPolicy(file.type) ? { [CSP_HEADER]: policy } : {}), 'cache-control': cache, 'etag': `W/"${file.size.toString(36)}-${file.lastModified.toString(36)}"` }

      return isKnown(request, headers.etag) ? new Response(null, { status: 304, headers }) : sendFile(file, request, headers)
    }

    const response = withHeaders(await app.fetch(request), policy)

    if (isRead && response.status === 200 && isKnown(request, response.headers.get('etag'))) return new Response(null, { status: 304, headers: response.headers })

    return compress(request, response)
  }

  return { fetch, socketFor: app.socketFor, leave: app.close, stop: close }
}

/** Opens the port. Gives the address, and the function that closes the server and the deps. */
export async function openServer(input: ServerInput, folder: string, env: Environment) {
  const { fetch, socketFor, leave, stop } = await createServer(input, folder, env)
  let isClosing = false

  const server = openPort({
    port: Number(env.PORT ?? 3000),
    hostname: env.HOST ?? '0.0.0.0',
    maxRequestBodySize: MAX_BODY,
    idleTimeout: IDLE,

    async fetch(request, server) {
      const start = performance.now()
      const response = await fetch(request)

      // The events of an SSE can come hours apart.
      if (response.headers.get('content-type')?.startsWith('text/event-stream')) server.timeout(request, 0)

      if (new URL(request.url).pathname === HEALTH && response.ok) return response

      // Only the path: the rest of an address can have a token.
      console.log(`${request.method} ${new URL(request.url).pathname} ${response.status} ${Math.round(performance.now() - start)}ms`)

      return response
    },

    // A page that comes back during the stop goes to the next server.
    socketFor: request => (isClosing ? new Response(null, { status: 503 }) : socketFor(request)),
  })

  const close = async () => {
    isClosing = true

    const left = leave()

    await server.stop()
    await left
    await stop()
  }

  return { url: String(server.url), close }
}

/** The start of the executable. */
export async function runServer(input: ServerInput) {
  try {
    const { url, close } = await openServer(input, dirname(process.execPath), process.env)

    console.log(`✓ ${url}`)

    closeOnSignal(close)
  } catch (error) {
    console.error(error instanceof TsugoError ? `✗ ${error.message}` : error)

    process.exit(1)
  }
}

/** The log has the error, and the user sees only that there was one. */
function answerError(error: unknown, request: Request): Response {
  console.error(`${request.method} ${new URL(request.url).pathname}`, error)

  if (request.headers.get('accept')?.includes('text/html')) {
    return new Response('<!doctype html><title>Error</title><h1>Something went wrong</h1><p>Try again in a moment.</p>', {
      status: 500,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  }

  return Response.json({ ok: false, errors: {} }, { status: 500 })
}

function withHeaders(response: Response, policy?: string): Response {
  const result = new Response(response.body, response)

  for (const [name, value] of Object.entries(SAFE_HEADERS)) {
    if (!result.headers.has(name)) result.headers.set(name, value)
  }

  addPolicy(result.headers, policy)

  if (!result.headers.has('cache-control')) result.headers.set('cache-control', 'private, no-cache')

  return result
}
