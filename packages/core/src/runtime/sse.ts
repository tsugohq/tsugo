export type SseEvent = {
  /** "message" when the server gives no name. */
  event: string
  data: string

  /** The last id that the server gave. */
  id: string
}

/** The events of an answer. The end of a "for await" also closes the connection. */
export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder()

  let text = ''
  let id = ''
  let event = ''
  let data: string[] = []

  try {
    for (;;) {
      const { done, value } = await reader.read()

      // The standard ignores an event without an empty line at its end.
      if (done) return

      text += decoder.decode(value, { stream: true })

      // A "\r" at the end can be the first half of "\r\n".
      const lines = text.split(/\r\n|\n|\r(?!$)/)

      text = lines.pop()!

      for (const line of lines) {
        if (!line) {
          if (data.length) yield { event: event || 'message', data: data.join('\n'), id }

          event = ''
          data = []

          continue
        }

        const [, name, content = ''] = /^([^:]*)(?:: ?([^]*))?$/.exec(line)!

        if (name === 'data') data.push(content)

        if (name === 'event') event = content

        if (name === 'id' && !content.includes('\0')) id = content
      }
    }
  } finally {
    // The connection is already closed after an error.
    await reader.cancel().catch(() => {})
  }
}
