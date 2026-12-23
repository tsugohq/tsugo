import type { ReactNode } from 'react'
import { renderToReadableStream } from 'react-dom/server'

/** Waits for the complete HTML, also of async components. An error in any component stops it. */
export async function toHtml(content: ReactNode, identifierPrefix?: string): Promise<string> {
  const errors: unknown[] = []
  const stream = await renderToReadableStream(content, { identifierPrefix, onError: error => void errors.push(error) })

  await stream.allReady

  const html = await new Response(stream).text()

  if (errors.length) throw errors[0]

  return html
}
