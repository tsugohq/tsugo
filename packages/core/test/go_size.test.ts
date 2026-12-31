import { afterAll, expect, test } from 'bun:test'
import { join } from 'node:path'

import { openServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'

import { makeGoApp, page, removeApps, SECRET, TSCONFIG } from '@test/app'

afterAll(removeApps)

const answer = (name: string, type: string, body: string) => `package actions

import (
	"bytes"
	"io"
	"net/http"

	"go.tsugo.dev/sdk"
)

func ${name}(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (*http.Response, error) {
	all := bytes.NewReader(bytes.Repeat([]byte{'a'}, ${body}))

	return &http.Response{Header: http.Header{"Content-Type": {"${type}"}}, Body: ${name === 'Parts' ? 'io.NopCloser(io.MultiReader(all))' : 'io.NopCloser(all)'}}, nil
}
`

test('an answer that Go has in the memory goes out with its size, and the others in parts', async () => {
  const root = await makeGoApp({
    'tsconfig.json': TSCONFIG,
    'tsugo.config.ts': "import { defineConfig } from '@tsugo/core'\n\nexport default defineConfig({ name: 'Test', url: 'http://localhost', output: 'server' })",
    'app/views/index.tsx': page('home'),
    'app/actions/reply.go': answer('Reply', 'application/timestamp-reply', '5000'),
    'app/actions/word.go': answer('Word', 'text/plain', '5'),
    'app/actions/text.go': answer('Text', 'text/plain', '5000'),
    'app/actions/large.go': answer('Large', 'image/png', '3 << 20'),
    'app/actions/parts.go': answer('Parts', 'image/png', '5000'),
    'app/actions/nothing.go': 'package actions\n\nimport (\n\t"net/http"\n\n\t"go.tsugo.dev/sdk"\n)\n\nfunc Nothing(c *tsugo.Ctx[tsugo.None], _ tsugo.None) (*http.Response, error) {\n\treturn &http.Response{StatusCode: 202}, nil\n}\n',
    'app/actions/json.ts': 'export default () => ({ ok: true })',
  })

  const { config, manifest, assets, entry, go } = await prepare(root)
  const { modules } = await import(entry)
  const { url, close } = await openServer({ modules, manifest, config, assets, go: go?.routes }, join(root, '.tsugo/go'), { ...process.env, SESSION_SECRET: SECRET, PORT: '0', HOST: '127.0.0.1' })

  const of = async (path: string, method = 'GET', encoding = 'identity') => {
    const response = await fetch(new URL(path, url), { method, headers: { 'accept-encoding': encoding } })
    const { headers } = response

    return [headers.get('content-length'), headers.get('transfer-encoding'), (await response.arrayBuffer()).byteLength]
  }

  try {
    expect(await of('/reply')).toEqual(['5000', null, 5000])
    expect(await of('/reply', 'HEAD')).toEqual(['5000', null, 0])
    expect(await of('/nothing')).toEqual(['0', null, 0])

    // What tsugo compresses has another size, and nobody knows it at the start.
    expect(await of('/word', 'GET', 'gzip')).toEqual(['5', null, 5])
    expect(await of('/json', 'GET', 'gzip')).toEqual(['11', null, 11])
    expect(await of('/text', 'GET', 'gzip')).toEqual([null, 'chunked', 5000])

    expect(await of('/large')).toEqual([null, 'chunked', 3 << 20])
    expect(await of('/parts')).toEqual([null, 'chunked', 5000])
  } finally {
    await close()
  }
}, 180000)
