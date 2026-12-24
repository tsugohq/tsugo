/** A script that gets a page with "fetch" sends it. Without it, the request is a normal one. */
export const VISIT = 'x-tsugo-visit'

/** "page": the person will see it. "frame": only a part of it. "prefetch": perhaps the person never sees it. */
export type Visit = 'page' | 'frame' | 'prefetch'

/** The address for a normal load. "fetch" cannot follow a redirect to another site. */
export const GO = 'x-tsugo-go'

export const visitOf = (request: Request) => request.headers.get(VISIT) as Visit | null

/** A redirect to another site becomes an address that the script opens, so the action runs only one time. */
export function forVisit(request: Request, response: Response, origin: string): Response {
  const visit = visitOf(request)
  const to = response.headers.get('location')

  if (!visit || !to || response.status < 300 || response.status > 399 || !URL.canParse(to, request.url)) return response

  // An action knows the address in the browser, also behind a proxy.
  const here = request.headers.get('origin') ?? origin
  const target = new URL(to, here)

  if (target.origin === here) return response

  const headers = new Headers(response.headers)

  headers.delete('location')
  headers.set(GO, target.href)
  headers.set(VISIT, visit)

  return new Response(null, { status: 204, headers })
}
