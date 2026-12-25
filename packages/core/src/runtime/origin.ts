/** Stops a form or a script of another site that uses the cookies of the user (CSRF). */
export function isFromHere(request: Request, url: string): boolean {
  const site = request.headers.get('sec-fetch-site')

  if (site === 'same-origin' || site === 'none') return true

  const origin = request.headers.get('origin')

  // A browser always sends one of the two, so this is a server or a command such as curl.
  if (!site && !origin) return true

  if (!origin || !URL.canParse(origin)) return false

  if (origin === url) return true

  // "same-site" and "cross-site" stop here. Only an old browser, without this header, arrives below.
  return !site && new URL(origin).host === request.headers.get('host')
}

/** The same for a WebSocket. A browser lets each site open one, and always sends the origin, but not always sec-fetch-site. */
export function isSocketFromHere(request: Request, url: string): boolean {
  const origin = request.headers.get('origin')

  if (!origin || origin === url) return true

  return URL.canParse(origin) && new URL(origin).host === request.headers.get('host')
}
