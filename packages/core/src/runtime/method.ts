import { asSame } from '@tsugo/core/runtime/caller'
import { isForm } from '@tsugo/core/runtime/input'

/** HTML has only "get" and "post", so a form with method="post" says the real method in this hidden field. */
export const FIELD = '_method'

const METHODS = ['PUT', 'PATCH', 'DELETE']

export const isHidden = (method: string) => METHODS.includes(method)

/** The request that the form wants to make, without the hidden field. The body of the first request can still be read. */
export async function hiddenRequest(request: Request): Promise<Request | null> {
  if (!isForm(request)) return null

  const data = await request.clone().formData().catch(() => null)
  const method = String(data?.get(FIELD) ?? '').toUpperCase()

  if (!data || !isHidden(method)) return null

  data.delete(FIELD)

  const headers = new Headers(request.headers)
  const isPlain = headers.get('content-type')!.startsWith('application/')

  // The new body writes its own.
  headers.delete('content-type')
  headers.delete('content-length')

  // Often a form that deletes has only the hidden field.
  if (![...data.keys()].length) return asSame(new Request(request.url, { method, headers, signal: request.signal }), request)

  const body = isPlain ? new URLSearchParams([...data].map(([name, value]) => [name, String(value)])) : data

  return asSame(new Request(request.url, { method, headers, body, signal: request.signal }), request)
}
