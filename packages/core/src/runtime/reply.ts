/** What the answer has next to the value that the function returns: response.status = 201. */
export type Reply = {
  /** Without it, the status is 200, or 204 if the function returns nothing. */
  status?: number

  /** response.headers.set('x-total', '42') */
  headers: Headers
}

/** These answers have no body, and Response refuses one. */
export const EMPTY = new Set([204, 205, 304])

/** Only runHooks can be without it, in a test. */
export const replyOf = (ctx: Record<string, unknown>): Reply => (ctx.response as Reply | undefined) ?? { headers: new Headers() }

/** Makes the answer from a value. What the function wrote in `response` wins over the type and the usual status. */
export function answerWith(body: ReadableStream | string | null, type: string, { status = body === null ? 204 : 200, headers: own }: Reply): Response {
  const headers = new Headers(own)

  if (body !== null && !headers.has('content-type')) headers.set('content-type', type)

  return new Response(EMPTY.has(checkStatus(status)) ? null : body, { status, headers })
}

export function checkStatus(status: number): number {
  if (!Number.isInteger(status) || status < 200 || status > 599) throw new Error(`response.status is ${status}. It must be a number from 200 to 599.`)

  return status
}

/**
 * Gives the function that adds the headers of `response` to an answer. A header that the answer has itself stays.
 * An "after" hook can remove a header, so the function adds each value only one time to the same answer.
 */
export function headersOf({ headers }: Reply) {
  let done = new Map<string, string>()

  const linesOf = () => [...headers].filter(([name]) => name !== 'set-cookie')

  return {
    add(response: Response, isNew = false): Response {
      if (isNew) done = new Map()

      const lines = linesOf().filter(([name, value]) => done.get(name) !== value && !response.headers.has(name))
      const cookies = headers.getSetCookie().filter(cookie => !response.headers.getSetCookie().includes(cookie))

      done = new Map(linesOf())

      if (!lines.length && !cookies.length) return response

      const result = response.constructor === Response ? new Response(response.body, response) : response

      for (const [name, value] of lines) result.headers.set(name, value)

      for (const cookie of cookies) result.headers.append('set-cookie', cookie)

      return result
    },
  }
}
