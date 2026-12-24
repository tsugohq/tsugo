import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pipeline, Readable } from 'node:stream'
import type { ReadableStream as NodeStream } from 'node:stream/web'
import { brotliCompressSync, constants, createGzip, gzipSync } from 'node:zlib'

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
export async function sendFile(file: Bun.BunFile, request: Request, headers: Record<string, string>): Promise<Response> {
  if (!TEXT.test(file.type)) return new Response(file, { headers })

  const all = { ...headers, 'content-type': file.type, 'vary': 'accept-encoding' }

  for (const { name, ending } of COPIES) {
    const copy = Bun.file(file.name + ending)

    if (accepts(request, name) && (await copy.exists())) return new Response(copy, { headers: { ...all, 'content-encoding': name } })
  }

  return new Response(file, { headers: all })
}

/** Compresses a page or JSON. Each part of a stream goes out at once. */
export function compress(request: Request, response: Response): Response {
  const { headers, body, status } = response

  if (!body || status === 206 || headers.has('content-encoding') || !TEXT.test(headers.get('content-type') ?? '')) return response

  if (headers.get('cache-control')?.includes('no-transform') || Number(headers.get('content-length') ?? SMALLEST) < SMALLEST) return response

  // Also for a browser without gzip, so that a proxy never keeps the wrong one.
  headers.append('vary', 'accept-encoding')

  if (!accepts(request, 'gzip')) return response

  const zip = createGzip({ flush: constants.Z_SYNC_FLUSH })

  // When the browser leaves, the first stream stops too, so an error here has no more work to do.
  pipeline(Readable.fromWeb(body as unknown as NodeStream), zip, () => {})

  headers.delete('content-length')
  headers.set('content-encoding', 'gzip')

  return new Response(Readable.toWeb(zip) as unknown as ReadableStream, { status, headers })
}

/** "gzip;q=0" means that the browser refuses it. */
function accepts(request: Request, name: string): boolean {
  const parts = request.headers.get('accept-encoding')?.toLowerCase().split(',') ?? []

  return parts.some(part => {
    const [encoding, quality] = part.split(';').map(text => text.trim())

    return encoding === name && !/^q=0(\.0*)?$/.test(quality ?? '')
  })
}
