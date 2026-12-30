import { createHttp, type Http } from '@tsugo/core/runtime/http'

export type { Result } from '@tsugo/core/runtime/http'
export type { SseEvent } from '@tsugo/core/runtime/sse'

/** Sends a request from an island, to an action of the app or to another server: http.post('/contact', { body: { email } }). */
export const http: Http<keyof Tsugo.InternalActions> = createHttp(async (path, init) => {
  const response = await fetch(path, init)

  if (!response.redirected || init.redirect) return response

  location.assign(response.url)

  return new Response(null, { status: 204 })
})
