/** Gives an answer of the app the same stop as fetch: "signal" ends the wait, and also a stream that is open. */
export async function stoppable(run: () => Response | Promise<Response>, signal: AbortSignal): Promise<Response> {
  signal.throwIfAborted()

  const { promise: stopped, reject } = Promise.withResolvers<never>()
  const stop = () => reject(signal.reason)

  signal.addEventListener('abort', stop, { once: true })

  try {
    const response = await Promise.race([run(), stopped])

    return response.body ? new Response(response.body.pipeThrough(new TransformStream(), { signal }), response) : response
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
