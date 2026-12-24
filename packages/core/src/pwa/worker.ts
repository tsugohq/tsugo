import type { Plugin } from '@tsugo/core/plugin'
import { OFFLINE, WORKER } from '@tsugo/core/pwa/head'

/** Each page loads this small file. */
export const START_WORKER = `navigator.serviceWorker?.register('/${WORKER}').catch(console.error)\n`

/**
 * It never saves a page of the app, because a page can have the data of a user. It saves only the
 * offline page, and the files whose name changes with their content.
 */
export function workerFile(version: string, publicPath: string, files: string[]): string {
  return `const CACHE = 'tsugo-${version}'
const OFFLINE = '${OFFLINE}'
const FILES = ${JSON.stringify(files)}

self.addEventListener('install', event => {
  event.waitUntil(save().then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil(removeOld().then(() => self.clients.claim()))
})

self.addEventListener('fetch', event => {
  const { request } = event
  const { origin, pathname } = new URL(request.url)

  if (request.method !== 'GET' || origin !== location.origin) return

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => (await caches.match(OFFLINE)) ?? Response.error()))
  } else if (request.destination && pathname.startsWith('${publicPath}')) {
    event.respondWith(savedFile(request))
  }
})

async function save() {
  const cache = await caches.open(CACHE)

  // Without cookies, so that this page never has the data of a user.
  const page = await fetch(OFFLINE, { credentials: 'omit', cache: 'reload' })

  if (!page.ok || page.redirected) throw new Error('The offline page is not available')

  await Promise.all([cache.put(OFFLINE, page), cache.addAll(FILES)])
}

async function removeOld() {
  const names = await caches.keys()

  await Promise.all(names.filter(name => name.startsWith('tsugo-') && name !== CACHE).map(name => caches.delete(name)))
}

async function savedFile(request) {
  const saved = await caches.match(request)

  if (saved) return saved

  const response = await fetch(request)

  if (response.ok) {
    const cache = await caches.open(CACHE)

    await cache.put(request, response.clone())
  }

  return response
}
`
}

/** The code of the plugins. Each one has its own names. */
export const codeOf = (plugins: Plugin[]) => plugins.map(({ worker }) => (worker ? `\n{\n${worker}\n}\n` : '')).join('')

/** The worker of dev has only the code of the plugins, and saves no file. */
export function devWorker(plugins: Plugin[]): string {
  const code = codeOf(plugins)

  return code ? `self.addEventListener('install', () => self.skipWaiting())\n\nself.addEventListener('activate', event => event.waitUntil(self.clients.claim()))\n${code}` : REMOVE_WORKER
}

/** A browser keeps a worker when its file is gone. This one removes itself and the saved files. */
export const REMOVE_WORKER = `self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', event => {
  event.waitUntil(remove())
})

async function remove() {
  const names = await caches.keys()

  await Promise.all(names.filter(name => name.startsWith('tsugo-')).map(name => caches.delete(name)))
  await self.registration.unregister()
}
`
