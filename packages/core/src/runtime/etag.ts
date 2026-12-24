/** A mark for the content of a page. The browser sends it back, and an equal page needs no second download. */
export async function withEtag(response: Response): Promise<Response> {
  if (response.status !== 200 || response.headers.has('etag') || !response.headers.get('content-type')?.startsWith('text/html')) return response

  const html = await response.text()
  const result = new Response(html, response)

  result.headers.set('etag', `W/"${Bun.hash(html).toString(36)}"`)

  return result
}

/** The browser already has this content. */
export function isKnown(request: Request, etag: string | null): boolean {
  const known = request.headers.get('if-none-match')?.split(',').map(plain)

  return etag !== null && known !== undefined && known.includes(plain(etag))
}

/** A proxy that compresses can remove or add "W/". */
const plain = (etag: string) => etag.trim().replace(/^W\//, '')
