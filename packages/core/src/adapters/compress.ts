import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pipeline, Readable } from 'node:stream'
import type { ReadableStream as NodeStream } from 'node:stream/web'
import { brotliCompressSync, constants, createGzip, gzipSync } from 'node:zlib'

import { typeOf } from '@tsugo/core/adapters/files'
import type { PublicFile } from '@tsugo/core/adapters/public'

/** Text becomes much smaller. An image or a font is already compressed. */
const TEXT = /^(?:text\/(?!event-stream)|image\/svg\+xml|application\/(?:json|javascript|xml|wasm|[\w.-]+\+(?:json|xml))\b)/

/** Below this number of bytes, there is no gain. */
const SMALLEST = 1024

/** The compressed copies of a file, the smallest first. */
const COPIES = [
  { name: 'br', ending: '.br' },
  { name: 'gzip', ending: '.gz' },
]

/** Writes a compressed copy of each text file, so that the server does this work only one time. */
export function compressFiles(folder: string) {
  for (const name of readdirSync(folder, { recursive: true, encoding: 'utf8' })) {
    const path = join(folder, name)
    const info = statSync(path)

    if (!info.isFile() || info.size < SMALLEST || !TEXT.test(Bun.file(path).type)) continue

    const content = readFileSync(path)

    writeFileSync(`${path}.br`, brotliCompressSync(content))
    writeFileSync(`${path}.gz`, gzipSync(content, { level: 9 }))
  }
}

/** The answer for a file, with its compressed copy if the browser accepts it. */
export async function sendFile({ file, copy, isInside }: PublicFile, request: Request, headers: Record<string, string>): Promise<Response> {
  const send = (all: Record<string, string>) => (isInside && partOf(file, request, all)) || new Response(file, { headers: all })

  if (!TEXT.test(file.type)) return send(headers)

  const all = { ...headers, 'content-type': typeOf(file), 'vary': 'accept-encoding' }

  for (const { name, ending } of COPIES) {
    const small = accepts(request, name) ? await copy(ending) : null

    if (small) return new Response(small, { headers: { ...all, 'content-encoding': name } })
  }

  return send(all)
}

/** One part of a file in the executable: a video in Safari asks for it. Bun does this itself for a file of the disk. */
function partOf(file: Bun.BunFile, request: Request, headers: Record<string, string>): Response | undefined {
  const [, from = '', to = ''] = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '') ?? []

  // "if-range" asks for all the file if it changed, and an ETag with W/ cannot prove that it did not.
  if (request.method !== 'GET' || !(from || to) || request.headers.has('if-range')) return undefined

  const { size } = file
  const start = from ? Number(from) : Math.max(size - Number(to), 0)
  const end = from && to ? Math.min(Number(to) + 1, size) : size

  if (from && to && Number(to) < Number(from)) return undefined

  if (start >= size) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } })

  return new Response(file.slice(start, end), { status: 206, headers: { 'content-type': file.type, ...headers, 'content-range': `bytes ${start}-${end - 1}/${size}` } })
}

/** Compresses a page or JSON. Each part of a stream goes out at once. */
export async function compress(request: Request, response: Response): Promise<Response> {
  const { headers, body, status } = response

  if (!body || status === 206 || headers.has('content-encoding') || !TEXT.test(headers.get('content-type') ?? '')) return response

  if (headers.get('cache-control')?.includes('no-transform')) return response

  // Also for a browser without gzip, so that a proxy never keeps the wrong one.
  headers.append('vary', 'accept-encoding')

  if (!accepts(request, 'gzip')) return response

  const { stream, isSmall } = await measure(body)

  // Complete, and not as a stream, so that the browser also gets the size.
  if (isSmall) return new Response(await new Response(stream).arrayBuffer(), { status, headers })

  const zip = createGzip({ flush: constants.Z_SYNC_FLUSH })

  // When the browser leaves, the first stream stops too, so an error here has no more work to do.
  pipeline(Readable.fromWeb(stream as unknown as NodeStream), zip, () => {})

  headers.delete('content-length')
  headers.set('content-encoding', 'gzip')

  return new Response(Readable.toWeb(zip) as unknown as ReadableStream, { status, headers })
}

/** Reads the start of a body, to know if it is small. It does not wait for a stream, which can take minutes. */
async function measure(body: ReadableStream<Uint8Array>): Promise<{ stream: ReadableStream<Uint8Array>; isSmall: boolean }> {
  const reader = body.getReader()
  const { promise: moment, resolve } = Promise.withResolvers<null>()
  const parts: Uint8Array[] = []

  setImmediate(resolve, null)

  let next = reader.read()
  let size = 0
  let isSmall = false

  while (size < SMALLEST) {
    const part = await Promise.race([next, moment]).catch(() => null)

    isSmall = part?.done ?? false

    if (!part || part.done) break

    parts.push(part.value)
    size += part.value.length
    next = reader.read()
  }

  // An error of the body comes again when somebody reads the stream.
  next.catch(() => {})

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const part = parts.shift()

      if (part) return controller.enqueue(part)

      const { done, value } = await next

      if (done) return controller.close()

      next = reader.read()
      next.catch(() => {})

      controller.enqueue(value)
    },

    cancel: reason => reader.cancel(reason),
  })

  return { stream, isSmall }
}

/** "gzip;q=0" means that the browser refuses it. */
function accepts(request: Request, name: string): boolean {
  const parts = request.headers.get('accept-encoding')?.toLowerCase().split(',') ?? []

  return parts.some(part => {
    const [encoding, quality] = part.split(';').map(text => text.trim())

    return encoding === name && !/^q=0(\.0*)?$/.test(quality ?? '')
  })
}
