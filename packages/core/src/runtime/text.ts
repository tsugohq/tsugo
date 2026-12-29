const TYPE = 'content-type'

/** Bytes that no text has: https://mimesniff.spec.whatwg.org/#binary-data-byte */
const BINARY = /[\x00-\x08\x0b\x0e-\x1a\x1c-\x1f]/

/**
 * The standard gives new Response('text') the type text/plain. Bun adds it only at the end, and loses it when the app adds a
 * header or a cookie. After that, a text and a file look the same, and a browser saves both, so this reads the first part of the body.
 */
export async function withTextType(response: Response): Promise<Response> {
  if (!response.body || response.body.locked || response.headers.has(TYPE)) return response

  const [body, copy] = response.body.tee()
  const start = await startOf(copy)
  const result = new Response(body, response)

  if (start && isText(start)) result.headers.set(TYPE, 'text/plain; charset=utf-8')

  return result
}

/** A text is there at once. A stream that starts later goes out as it is, because the person does not wait for this. */
async function startOf(copy: ReadableStream<Uint8Array>): Promise<Uint8Array | undefined> {
  const reader = copy.getReader()
  const { promise: moment, resolve } = Promise.withResolvers<undefined>()

  setImmediate(resolve, undefined)

  try {
    return (await Promise.race([reader.read(), moment]))?.value
  } catch {
    // The person who reads the body gets the same error.
    return undefined
  } finally {
    // This ends only together with the body, so nobody waits for it.
    reader.cancel().catch(() => {})
  }
}

function isText(start: Uint8Array): boolean {
  try {
    // With "stream", a letter that continues in the next part is not an error.
    return !BINARY.test(new TextDecoder('utf-8', { fatal: true }).decode(start, { stream: true }))
  } catch {
    return false
  }
}
