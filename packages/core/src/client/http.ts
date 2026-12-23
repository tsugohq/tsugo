import { createHttp } from '@tsugo/core/runtime/http'

export type { Result } from '@tsugo/core/runtime/http'

/** Sends a request to an action of the app from an island: http.post('/contact', { body: { email } }). */
export const http = createHttp(async (path, init) => {
  try {
    const response = await fetch(path, init)

    if (!response.redirected) return response

    location.assign(response.url)

    return new Response(null, { status: 204 })
  } catch {
    // There is no connection. A Response cannot have the status 0, but this one can.
    return Response.error()
  }
})
