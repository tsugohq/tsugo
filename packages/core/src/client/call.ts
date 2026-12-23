import { createCall } from '@tsugo/core/runtime/call'

export type { Result } from '@tsugo/core/runtime/call'

/** Calls an action of the app from an island: call('/orders'), or call('POST /contact', { email }). */
export const call = createCall(async (path, init) => {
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
