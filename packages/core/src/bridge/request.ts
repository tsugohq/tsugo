import { notComplete } from '@tsugo/core/runtime/input'

/** The cookie of the session stays in this process, and Go has the others in c.Cookies. The other names are of the bridge. */
const HIDDEN = /^(cookie|host|connection|transfer-encoding|x-tsugo-.*)$/

/** For a Go function that asks for *http.Request. The bytes go as a file, because JSON cannot have them. The other half is go/request.go. */
export async function readRequest({ request, fullUrl }: { request: Request; fullUrl: string }) {
  const headers = Object.fromEntries([...request.headers].filter(([name]) => !HIDDEN.test(name)))

  try {
    const body = new File([await request.arrayBuffer()], 'body')

    return { input: undefined, files: [body], request: { method: request.method, url: fullUrl, headers } }
  } catch {
    return notComplete()
  }
}
