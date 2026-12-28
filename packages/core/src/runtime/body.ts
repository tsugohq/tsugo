import { asSame } from '@tsugo/core/runtime/caller'

/** Bun has one limit for all the addresses, and it can stop the body first. Its error has this name. */
const OF_BUN = 'maxRequestBodySize'

export type Limited = { request: Request; isTooLarge: () => boolean }

/** Stops a body that is too large. Without the header content-length, its size is known only while the action reads it. */
export function limitBody(request: Request, limit: number): Limited {
  const length = request.headers.get('content-length')

  if (length !== null) return { request, isTooLarge: () => Number(length) > limit }

  if (!request.body) return { request, isTooLarge: () => false }

  const reader = request.body.getReader()
  let size = 0
  let isOver = false

  const counted = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()

        if (done) return controller.close()

        size += value.byteLength

        if (size > limit) throw new Error(OF_BUN)

        controller.enqueue(value)
      } catch (error) {
        isOver = String(error).includes(OF_BUN)

        controller.error(error)
      }
    },

    cancel: reason => reader.cancel(reason),
  })

  return { request: asSame(new Request(request, { body: counted }), request), isTooLarge: () => isOver }
}

export const tooLarge = () => Response.json({ ok: false, errors: { input: ['The request is too large'] } }, { status: 413 })
