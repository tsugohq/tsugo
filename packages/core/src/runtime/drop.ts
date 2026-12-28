/**
 * Ends the body of an answer that nobody will read. A stream of Go, of a channel or of another server stays open without this.
 * "kept" is the answer that goes to the person, because it can have the same body.
 */
export function drop({ body }: Response, kept?: Response): void {
  if (!body || body.locked || body === kept?.body) return

  // Nobody waits for the end: the cancel of a copy ends only together with the one of the other copy.
  body.cancel().catch(() => {})
}

/** HEAD is a GET without its body. */
export function withoutBody({ method }: Request, response: Response): Response {
  if (method !== 'HEAD' || !response.body) return response

  drop(response)

  return new Response(null, response)
}
