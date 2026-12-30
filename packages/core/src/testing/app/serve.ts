import { join } from 'node:path'

import { isListed } from '@tsugo/core/adapters/dev'
import { findFile } from '@tsugo/core/adapters/files'
import { openPort } from '@tsugo/core/adapters/port'
import { PUBLIC_PATH } from '@tsugo/core/build/bundle'
import { prepare } from '@tsugo/core/build/prepare'
import { AT_START, LOCAL, readUrl } from '@tsugo/core/config/address'
import { readSettings } from '@tsugo/core/config/load'
import { TsugoError } from '@tsugo/core/errors'
import { createApp } from '@tsugo/core/runtime/app'
import { startDeps } from '@tsugo/core/runtime/deps'
import { createSessions } from '@tsugo/core/runtime/session'
import { AS_APP } from '@tsugo/core/testing/app/visitor'

export type Served = {
  /** Where the server listens. */
  address: string

  /** The public address of the app, from the config. */
  site: string

  /** A request with this value in the header AS_APP comes from the app itself, as one of a worker. */
  key: string
  close: () => Promise<void>
}

/** Starts the app of a folder on a free port, with its deps and its Go actions. */
export async function serve(root: string, env: Record<string, string | undefined>): Promise<Served> {
  const project = await prepare(root, false, 'test')
  const { config, routes, assets, files, extras, go } = project
  const isServer = config.output === 'server'
  const settings = settingsOf(config, env)
  const url = readUrl(config.url, env, LOCAL)

  // As in dev, the app needs no SESSION_SECRET.
  const sessions = isServer ? await createSessions({ now: crypto.randomUUID() + crypto.randomUUID() }, url.startsWith('https:')) : undefined

  const { values, stop } = await startDeps(routes.deps, settings)

  const app = createApp({ routes, settings, assets, sessions, deps: values, url, maxBody: config.maxBody, onError: answerError })

  const closeApp = async () => {
    await go?.bridge.close()
    await stop()
  }

  // A Go program or a plugin that does not start must not leave the deps open.
  await Promise.all([go?.bridge.start(), app.ready]).catch(async error => {
    await app.close()
    await closeApp()

    throw error
  })

  const key = crypto.randomUUID()

  async function fetch(request: Request): Promise<Response> {
    const { pathname, search } = new URL(request.url)

    if (request.headers.get(AS_APP) === key) {
      const headers = new Headers(request.headers)

      for (const name of [AS_APP, 'host']) headers.delete(name)

      return app.toApp(pathname + search, { method: request.method, headers, body: request.body, signal: request.signal })
    }

    const made = files.find(({ name }) => PUBLIC_PATH + name === pathname)

    if (made) return new Response(made.content)

    const isRead = request.method === 'GET' || request.method === 'HEAD'
    const file = isRead ? await findFile(join(root, 'public'), pathname) : null

    if (file) return new Response(file)

    const extra = extras[pathname.slice(1)]

    if (extra !== undefined) return new Response(extra.replaceAll(AT_START, url), { headers: { 'content-type': Bun.file(pathname).type } })

    // A static site has only the pages that paths() lists.
    if (!isServer && !(await isListed(project, pathname))) return app.fetch(new Request(new URL('/_tsugo/404', request.url)))

    return app.fetch(request)
  }

  const server = openPort({ port: 0, hostname: '127.0.0.1', idleTimeout: 0, ipHeader: config.ipHeader, maxMessage: config.maxMessage, fetch, socketFor: app.socketFor })

  const close = async () => {
    await app.close()
    await server.stop(true)
    await closeApp()
  }

  return { address: server.url.origin, site: url, key, close }
}

function settingsOf(...[config, env]: Parameters<typeof readSettings>) {
  try {
    return readSettings(config, env)
  } catch (error) {
    if (error instanceof TsugoError) error.message += '\nFor the tests, write them in .env.test.'

    throw error
  }
}

/** The test shows the status, and the terminal shows the reason. */
function answerError(error: unknown, request: Request): Response {
  console.error(`${request.method} ${new URL(request.url).pathname}`, error)

  return Response.json({ ok: false, errors: {} }, { status: 500 })
}
