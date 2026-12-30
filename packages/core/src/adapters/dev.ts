import { existsSync, type FSWatcher, watch } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { findFile, safeDecode, typeOf } from '@tsugo/core/adapters/files'
import { PUBLIC_PATH } from '@tsugo/core/build/bundle'
import { buildHotClient } from '@tsugo/core/build/hot'
import { pathsOf } from '@tsugo/core/build/paths'
import { prepare, type Project } from '@tsugo/core/build/prepare'
import { EVENTS, HOT_SCRIPT } from '@tsugo/core/client/hot/address'
import { loadConfig, readSettings } from '@tsugo/core/config/load'
import { TsugoError } from '@tsugo/core/errors'
import { OFFLINE, WORKER } from '@tsugo/core/pwa/head'
import { devWorker } from '@tsugo/core/pwa/worker'
import { type App, createApp, FAILED, outagePath, REFUSED } from '@tsugo/core/runtime/app'
import { addPolicy, policyOf } from '@tsugo/core/runtime/csp'
import { startDeps } from '@tsugo/core/runtime/deps'
import { addHeaders, headersFor } from '@tsugo/core/runtime/headers'
import { withPrefixes } from '@tsugo/core/runtime/layer'
import { withoutSlash } from '@tsugo/core/runtime/responses'
import { createSessions } from '@tsugo/core/runtime/session'
import { startTasks } from '@tsugo/core/runtime/tasks'
import type { TaskContext } from '@tsugo/core/runtime/types'

/** Milliseconds. After a change, a long job does not stop the new version. It finishes or fails later. */
const PATIENCE = 1000

const FOLDERS = ['app', 'config', 'content', 'public']
const ROOT_FILES = new Set(['tsugo.config.ts', 'tsconfig.json', 'go.mod', 'go.sum', ...FOLDERS])
const LOCAL = /^(localhost|.+\.localhost|127\.0\.0\.1|\[::1\])$/

type State = { project: Project; app: App; policy?: string; stop: () => Promise<void> } | { error: unknown }

export type DevEvent = { file?: string; ms: number; error?: unknown; hint?: string }

/** A file of public/ keeps its address, so only a new page gets it. The config can change everything. */
const isHot = (file: string) => /^(app|content)\b/.test(file)

/** Builds in memory, watches the files and tells the browser about each change. */
export async function createDev(root: string, report: (event: DevEvent) => void) {
  const browsers = new Set<ReadableStreamDefaultController<string>>()
  const hotClient = buildHotClient()

  // The files that the plugins read, for example openapi.yml.
  const ofPlugins = followFiles(root, file => onChange(file, true))

  /** Each version of the app shows a hint one time. */
  const open = () => {
    const shown = new Set<string>()

    const onHint = (hint: string) => {
      if (!shown.has(hint)) report({ ms: 0, hint })

      shown.add(hint)
    }

    return load(root, ofPlugins.follow, onHint, error => report({ ms: 0, error }))
  }

  let current = open()
  let changed: string | undefined
  let needsReload = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let working = false
  let closed = false

  async function rebuild() {
    // A change during a build waits, so that two builds never write the same files.
    if (closed || working || changed === undefined) return

    const file = changed
    const message = needsReload ? 'reload' : 'change'
    const start = performance.now()

    changed = undefined
    needsReload = false
    working = true
    current = replace(current)

    const state = await current

    working = false

    report({ file, ms: performance.now() - start, ...('error' in state ? { error: state.error } : {}) })

    for (const browser of browsers) browser.enqueue(`data: ${message}\n\n`)

    await rebuild()
  }

  /** Stops the deps of the old version first, because two versions can want the same port or file. */
  async function replace(old: Promise<State>): Promise<State> {
    const state = await old

    if ('stop' in state) await state.stop().catch(error => report({ ms: 0, error }))

    return open()
  }

  function onChange(file: string, isSmall = isHot(file)) {
    changed = file
    needsReload ||= !isSmall

    clearTimeout(timer)

    timer = setTimeout(rebuild, 20)
  }

  const stopWatching = watchFiles(root, file => onChange(file))

  const start = performance.now()

  working = true

  const first = await current

  working = false

  report({ ms: performance.now() - start, ...('error' in first ? { error: first.error } : {}) })

  void rebuild()

  async function fetch(request: Request): Promise<Response> {
    const { hostname, pathname } = new URL(request.url)

    // Another site cannot read this server through a domain that points to this computer.
    if (!LOCAL.test(hostname)) return new Response('Only localhost', { status: 403 })

    if (pathname === EVENTS) return listen(browsers)

    if (pathname === HOT_SCRIPT) return new Response(await hotClient, { headers: { 'content-type': 'text/javascript; charset=utf-8' } })

    const state = await current

    if ('error' in state) return errorPage(state.error)

    try {
      return await answer(state, request, pathname)
    } catch (error) {
      report({ ms: 0, error })

      return errorPage(error)
    }
  }

  async function socketFor(request: Request) {
    if (!LOCAL.test(new URL(request.url).hostname)) return new Response('Only localhost', { status: 403 })

    const state = await current

    return 'error' in state ? undefined : state.app.socketFor(request)
  }

  async function close() {
    closed = true

    clearTimeout(timer)
    stopWatching()
    ofPlugins.close()

    for (const browser of browsers) browser.close()

    browsers.clear()

    const state = await current

    if ('stop' in state) await state.stop()
  }

  return { fetch, socketFor, maxMessage: 'project' in first ? first.project.config.maxMessage : undefined, close }
}

/** The normal worker would stay in the browser, and then answer for another app on the same port. */
function withoutWorker({ assets, extras, ...project }: Project): Project {
  const { pwa } = assets

  return {
    ...project,
    assets: { ...assets, pwa: pwa && { ...pwa, script: undefined } },
    extras: { ...extras, [WORKER]: devWorker(project.config.plugins) },
  }
}

async function load(root: string, follow: (files: string[]) => void, onHint: (text: string) => void, onError: (error: unknown) => void): Promise<State> {
  try {
    const { plugins } = await loadConfig(root)

    // Before the build, so that a person can correct a file with an error.
    follow(plugins.flatMap(({ pages }) => pages?.files ?? []))

    const project = withoutWorker(await prepare(root, true))

    const { config, routes, assets, go } = project
    const settings = readSettings(config, process.env)
    const policy = policyOf(config, process.env)
    const sessions = config.output === 'server' ? await createSessions({ now: await devSecret(root) }, false) : undefined
    const { values, stop } = await startDeps(routes.deps, settings)

    // The page of dev shows an error. But a request of the app itself has no page, and its "http" would only say "network".
    const answerError = (error: unknown, _: Request, { isApp }: { isApp: boolean }) => {
      if (!isApp) throw error

      onError(error)

      return Response.json({ ok: false, errors: {} }, { status: 500 })
    }

    const app = createApp({ routes, settings, assets, sessions, deps: values, maxBody: config.maxBody, onError: answerError, onHint })

    const close = async () => {
      await app.close()

      await go?.bridge.close()
      await stop()
    }

    // A Go program or a plugin that does not start must not leave the deps open.
    await Promise.all([go?.bridge.start(), app.ready]).catch(async error => {
      await close()

      throw error
    })

    const tasks = await startTasks(routes.tasks, { ...values, settings, http: app.http } as TaskContext).catch(async error => {
      await close()

      throw error
    })

    tasks.done.catch(onError)

    const stopAll = async () => {
      await Promise.race([tasks.stop(), Bun.sleep(PATIENCE)])
      await close()
    }

    return { project, app, policy, stop: stopAll }
  } catch (error) {
    return { error }
  }
}

/** The same secret after each start, so that a session continues. */
async function devSecret(root: string): Promise<string> {
  const file = Bun.file(join(root, '.tsugo/dev_secret'))

  if (await file.exists()) return file.text()

  const secret = crypto.randomUUID() + crypto.randomUUID()

  await Bun.write(file, secret)

  return secret
}

/** The headers of the config are the same as in production. */
async function answer(state: Exclude<State, { error: unknown }>, request: Request, pathname: string) {
  const response = await answerOf(state, request, pathname)
  const result = new Response(response.body, response)

  addHeaders(result.headers, headersFor(state.project.config.headers)(state.app.pathOf(request)))

  return result
}

async function answerOf({ project, app, policy }: Exclude<State, { error: unknown }>, request: Request, pathname: string) {
  const errors = [FAILED, REFUSED, ...project.manifest.outages.map(({ status }) => outagePath(status))]

  if (pathname.startsWith(PUBLIC_PATH) && !errors.includes(pathname)) {
    const file = project.files.find(({ name }) => PUBLIC_PATH + name === pathname)

    return file ? new Response(file.content) : new Response(null, { status: 404 })
  }

  const isRead = request.method === 'GET' || request.method === 'HEAD'
  const file = isRead ? await findFile(join(project.root, 'public'), pathname) : null

  if (file) {
    const headers = new Headers({ 'content-type': file.type, 'cache-control': 'no-cache' })

    addPolicy(headers, policy)

    return new Response(file, { headers })
  }

  const extra = project.extras[pathname.slice(1)]

  if (extra !== undefined) return new Response(extra, { headers: { 'content-type': typeOf(Bun.file(pathname)) } })

  const isServer = project.config.output === 'server'
  const correct = isServer ? null : withoutSlash(request.url)

  if (correct && (await isListed(project, pathname.slice(0, -1)))) return new Response(null, { status: 307, headers: { location: correct } })

  // A static build makes only the pages that paths() lists, so dev shows only those too.
  const target = isServer || (await isListed(project, pathname)) ? request : new Request(new URL('/_tsugo/404', request.url))
  const response = await app.fetch(target)

  if (!response.headers.get('content-type')?.startsWith('text/html')) return response

  // The copy keeps the other headers, such as the cookie of the session.
  const result = html(await response.text(), response.status)

  response.headers.delete('etag')

  addHeaders(result.headers, Object.fromEntries([...response.headers].filter(([name]) => name !== 'set-cookie')))
  addPolicy(result.headers, policy)

  for (const cookie of response.headers.getSetCookie()) result.headers.append('set-cookie', cookie)

  return result
}

/** A static build makes only these pages. */
export async function isListed({ manifest, routes }: Project, pathname: string): Promise<boolean> {
  if (pathname === OFFLINE) return true

  const name = safeDecode(pathname)

  for (const [i, entry] of manifest.views.entries()) {
    const own = await pathsOf(entry, routes.views[i]!, routes.content)
    const paths = own.flatMap(path => withPrefixes(path, Boolean(entry.content), manifest.views.map(view => view.path), routes.prefixes.all))

    if (paths.some(path => decodeURIComponent(path) === name)) return true
  }

  return false
}

function listen(browsers: Set<ReadableStreamDefaultController<string>>) {
  let browser: ReadableStreamDefaultController<string>

  const stream = new ReadableStream<string>({
    start(controller) {
      browser = controller

      browsers.add(browser)
      browser.enqueue(': connected\n\n')
    },

    cancel() {
      browsers.delete(browser)
    },
  })

  return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
}

function errorPage(error: unknown) {
  const text = error instanceof TsugoError ? error.message : error instanceof Error ? (error.stack ?? error.message) : String(error)
  const style = 'margin: 0; padding: 2rem; font: 14px/1.6 ui-monospace, monospace; color: #fecaca; background: #1c1917'

  return html(`<!doctype html><title>Error</title><body style="${style}"><pre data-tsugo-error style="white-space: pre-wrap">${Bun.escapeHTML(text)}</pre></body>`, 500)
}

function html(text: string, status: number) {
  // The script must run before the islands, which are later in the page.
  const page = text.replace(/<head(\s[^>]*)?>|^<!doctype html>(?![^]*<head[\s>])/i, start => `${start}<script src="${HOT_SCRIPT}"></script>`)

  return new Response(page, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
}

/** Watches files in any folder. An editor can replace a file, so this looks at the folder and not at the file. */
function followFiles(root: string, onChange: (file: string) => void) {
  const watchers = new Map<string, FSWatcher>()

  const follow = (files: string[]) => {
    const wanted = new Set(files.filter(file => !FOLDERS.some(folder => file.startsWith(`${folder}/`))))

    for (const [file, watcher] of watchers) {
      if (wanted.has(file)) continue

      watcher.close()
      watchers.delete(file)
    }

    for (const file of wanted) {
      const folder = dirname(join(root, file))

      if (watchers.has(file) || !existsSync(folder)) continue

      watchers.set(file, watch(folder, (_, name) => {
        if (name === basename(file)) onChange(file)
      }))
    }
  }

  return { follow, close: () => watchers.forEach(watcher => watcher.close()) }
}

function watchFiles(root: string, onChange: (file: string) => void) {
  const watchers = new Map<string, FSWatcher>()

  const watchFolders = () => {
    for (const folder of FOLDERS) {
      const path = join(root, folder)

      if (!existsSync(path)) {
        watchers.get(folder)?.close()
        watchers.delete(folder)
      } else if (!watchers.has(folder)) {
        watchers.set(folder, watch(path, { recursive: true }, (_, name) => onChange(join(folder, String(name ?? '')))))
      }
    }
  }

  watchFolders()

  const top = watch(root, (_, name) => {
    if (!name || !ROOT_FILES.has(String(name))) return

    watchFolders()
    onChange(String(name))
  })

  return () => [top, ...watchers.values()].forEach(watcher => watcher.close())
}
